#!/usr/bin/env python3
"""
PreToolUse security & encoding integrity hook for Claude Code.

Inspects ONLY newly written text fields (`content`, `new_string`, and
`edits[].new_string` — never `old_string`) on Edit/Write/MultiEdit calls so
existing broken files can always be repaired cleanly, while blocking:
  - MG001: Literal non-ASCII \\uXXXX CJK/Hangul/Kana/U+FFFD escape leaks that
           would be written verbatim to disk (without false-positiving on valid
           JSON transport escapes that decode to intact UTF-8)
  - MG002: Unicode replacement characters (U+FFFD)
  - MG003: Double-encoded UTF-8/CP1252 mojibake sequences
  - MG005: Trojan Source BiDi override control characters (CVE-2021-42574)

Zero external dependencies (Python 3 stdlib only).
Companion repository-wide diff/SARIF CLI: https://github.com/zhaizhoux/mojiguard
"""

from __future__ import annotations

import json
import re
import sys

# 匹配将直接落盘的字面量非 ASCII \uXXXX 转义（覆盖日文假名、CJK 汉字、韩文音节与 U+FFFD）
LITERAL_UNICODE_ESCAPE_RE = re.compile(
    r"(?<!\\)\\u(?:"
    r"30[4-9a-fA-F][0-9a-fA-F]|"      # Hiragana / Katakana
    r"[4-9][0-9a-fA-F]{3}|"           # CJK Unified Ideographs
    r"[aA][cC-fF][0-9a-fA-F]{2}|"     # Hangul Syllables (AC00-D7AF)
    r"[bB-cC][0-9a-fA-F]{3}|"
    r"[dD][0-7][0-9a-fA-F]{2}|"
    r"[fF][fF][fF][dD]"               # Literal \uFFFD
    r")"
)

# Trojan Source (CVE-2021-42574) 双向控制字符集合
BIDI_CONTROLS = {
    "\u202a", "\u202b", "\u202c", "\u202d", "\u202e",
    "\u2066", "\u2067", "\u2068", "\u2069",
    "\u200e", "\u200f", "\u061c",
}

# 常见 UTF-8 被误按 CP1252/Latin-1 解码产生的双重编码乱码特征
MOJIBAKE_RE = re.compile(
    r"(?:Ã[\x80-\xbf]|â€[™œ “”–—¦•]|ï»¿|Ã©|Ã¨|Ã¼|Ã¶|Ã¤|Ã±|Ã§)"
)


def extract_written_fields(payload: dict) -> list[tuple[str, str]]:
    """仅提取将被写入磁盘的新内容字段，跳过 old_string 以允许修复已损坏文件。"""
    tool_input = payload.get("tool_input")
    if not isinstance(tool_input, dict):
        return []

    fields: list[tuple[str, str]] = []
    for key in ("content", "new_string"):
        val = tool_input.get(key)
        if isinstance(val, str):
            fields.append((f"tool_input.{key}", val))

    edits = tool_input.get("edits")
    if isinstance(edits, list):
        for idx, edit in enumerate(edits):
            if isinstance(edit, dict) and isinstance(edit.get("new_string"), str):
                fields.append((f"tool_input.edits[{idx}].new_string", edit["new_string"]))

    return fields


def inspect_payload(raw_text: str) -> list[tuple[str, str]]:
    """解析 PreToolUse JSON 载荷并仅检查待写入的新文本字段，返回 (rule_id, detail) 列表。"""
    try:
        parsed = json.loads(raw_text)
    except json.JSONDecodeError:
        return []

    if not isinstance(parsed, dict):
        return []

    findings: list[tuple[str, str]] = []
    for field_path, val in extract_written_fields(parsed):
        esc_matches = LITERAL_UNICODE_ESCAPE_RE.findall(val)
        if esc_matches:
            sample = ", ".join(esc_matches[:4])
            findings.append((
                "MG001",
                f"Literal non-ASCII \\uXXXX escape text ({sample}) in {field_path}; write literal UTF-8 characters instead.",
            ))

        if "\ufffd" in val:
            findings.append((
                "MG002",
                f"Unicode replacement character (U+FFFD) detected in {field_path}.",
            ))

        bidi_hit = [f"U+{ord(ch):04X}" for ch in val if ch in BIDI_CONTROLS]
        if bidi_hit:
            sample = ", ".join(sorted(set(bidi_hit))[:4])
            findings.append((
                "MG005",
                f"Trojan Source BiDi override control ({sample}) detected in {field_path}.",
            ))

        moji_hit = MOJIBAKE_RE.findall(val)
        if moji_hit:
            sample = ", ".join(moji_hit[:3])
            findings.append((
                "MG003",
                f"Likely UTF-8/CP1252 mojibake sequence ({sample}) detected in {field_path}.",
            ))

    return findings


def main() -> int:
    raw_text = sys.stdin.read()
    if not raw_text.strip():
        return 0

    findings = inspect_payload(raw_text)
    if not findings:
        return 0

    print("BLOCKED: Unicode / encoding integrity guard triggered!", file=sys.stderr)
    print("", file=sys.stderr)
    for rule_id, detail in findings:
        print(f"  [{rule_id}] {detail}", file=sys.stderr)
    print("", file=sys.stderr)
    print("Rewrite the new content using intact UTF-8 characters without literal \\uXXXX leaks or BiDi controls.", file=sys.stderr)
    print("For repo-wide git diff & SARIF CI checks, see https://github.com/zhaizhoux/mojiguard", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main())
