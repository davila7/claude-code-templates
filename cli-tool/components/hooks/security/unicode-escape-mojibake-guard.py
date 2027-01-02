#!/usr/bin/env python3
"""
PreToolUse security & encoding integrity hook for Claude Code.

Inspects raw stdin JSON bytes BEFORE json.loads() unescapes them so that
corrupted non-ASCII \\uXXXX escape sequences (e.g. Hangul/CJK hex typos),
U+FFFD replacement characters, Trojan Source BiDi overrides (CVE-2021-42574),
and UTF-8/CP1252 mojibake are blocked before modifying files on disk.

Zero external dependencies (Python 3 stdlib only).
Companion repository-wide diff/SARIF CLI: https://github.com/zhaizhoux/mojiguard
"""

import json
import re
import sys

# 匹配原始 JSON 中的非 ASCII \uXXXX 转义（重点捕获 CJK/韩文/日文假名等高频损坏区间）
NON_ASCII_ESCAPE_RE = re.compile(
    r"(?<!\\)\\u(?:"
    r"30[4-9a-fA-F][0-9a-fA-F]|"      # Hiragana / Katakana
    r"[4-9][0-9a-fA-F]{3}|"           # CJK Unified Ideographs (4E00-9FFF subset)
    r"[aA][cC-fF][0-9a-fA-F]{2}|"     # Hangul Syllables (AC00-D7AF)
    r"[bB-cC][0-9a-fA-F]{3}|"
    r"[dD][0-7][0-9a-fA-F]{2}|"
    r"[fF][fF][fF][dD]"               # Escaped U+FFFD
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
    r"(?:Ã[\x80-\xbf]|â€[™œ“”–—¦•]|ï»¿|Ã©|Ã¨|Ã¼|Ã¶|Ã¤|Ã±|Ã§)"
)


def walk_strings(obj, path=""):
    """递归遍历 JSON 对象中的所有字符串字段，便于在解码后复核隐蔽字符。"""
    if isinstance(obj, str):
        yield path, obj
    elif isinstance(obj, dict):
        for k, v in obj.items():
            sub = f"{path}.{k}" if path else str(k)
            yield from walk_strings(v, sub)
    elif isinstance(obj, list):
        for idx, item in enumerate(obj):
            yield from walk_strings(item, f"{path}[{idx}]")


def inspect_payload(raw_text: str) -> list[tuple[str, str]]:
    """检查原始与解码后的 PreToolUse 载荷，返回 (rule_id, detail) 列表。"""
    findings: list[tuple[str, str]] = []

    # 1) 在 json.loads 之前扫描原始 JSON 文本，防止合法转义掩盖 \uXXXX 泄露
    esc_matches = NON_ASCII_ESCAPE_RE.findall(raw_text)
    if esc_matches:
        sample = ", ".join(esc_matches[:4])
        findings.append((
            "MG001",
            f"Raw non-ASCII \\uXXXX escape leak in tool_input ({sample}); write literal UTF-8 characters instead.",
        ))

    # 2) 解析 JSON 后核查所有字符串值中的 U+FFFD、BiDi 覆盖符与常见乱码
    try:
        parsed = json.loads(raw_text)
    except json.JSONDecodeError:
        parsed = None

    target_strings = list(walk_strings(parsed)) if parsed is not None else [("stdin", raw_text)]
    for field_path, val in target_strings:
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
    print("Rewrite the edit payload using literal UTF-8 characters without \\uXXXX escapes or BiDi controls.", file=sys.stderr)
    print("For repo-wide git diff & SARIF CI checks, see https://github.com/zhaizhoux/mojiguard", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main())
