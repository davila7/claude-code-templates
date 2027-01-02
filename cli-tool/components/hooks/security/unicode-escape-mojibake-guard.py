#!/usr/bin/env python3
"""
PreToolUse security & encoding integrity hook for Claude Code.

Inspects ONLY newly written text fields (`content`, `new_string`, and
`edits[].new_string` — never `old_string`) on Edit/Write/MultiEdit calls so
existing broken files can always be repaired cleanly, while blocking:
  - MG001: Literal non-ASCII \\uXXXX escape leaks (>= U+0080, including CJK,
           Hangul, Kana, Latin, Greek, Cyrillic, Euro, U+FFFD, and UTF-16
           surrogate pairs) that would be written verbatim to disk (without
           false-positiving on valid JSON transport escapes that decode to
           intact UTF-8 or on ASCII escapes such as \\u001b)
  - MG002: Unicode replacement characters (U+FFFD)
  - MG003: Double-encoded UTF-8/CP1252 or UTF-8/Latin-1 mojibake sequences
           (detected via round-trip single-byte -> UTF-8 validation across
           2-, 3-, and 4-byte UTF-8 sequences: Latin, Greek, Cyrillic, CJK,
           Hangul, Kana, Euro, punctuation, BOM, and emoji)
  - MG005: Trojan Source BiDi override control characters (CVE-2021-42574)

Zero external dependencies (Python 3 stdlib only, compatible with Python 3.8+).
Companion repository-wide diff/SARIF CLI: https://github.com/zhaizhoux/mojiguard
"""

from __future__ import annotations

import json
import re
import sys
import unicodedata

# 匹配将直接落盘的任意非 ASCII \uXXXX 字面量转义（>= U+0080，含代理对与 U+FFFD）
# 跳过 ASCII 范围 \u0000-\u007F（如常见 ANSI 转义 \u001b），并正确忽略成对反斜杠后的非转义写法（如 \\u4e2d）
LITERAL_UNICODE_ESCAPE_RE = re.compile(
    r"(?<!\\)(?:\\\\)*(\\u(?!(?:00[0-7][0-9a-fA-F]))[0-9a-fA-F]{4})"
)

# Trojan Source (CVE-2021-42574) 双向控制字符集合
BIDI_CONTROLS = {
    "\u202a", "\u202b", "\u202c", "\u202d", "\u202e",
    "\u2066", "\u2067", "\u2068", "\u2069",
    "\u200e", "\u200f", "\u061c",
}


def _build_single_byte_map() -> dict[str, int]:
    """构建 CP1252 + Latin-1 兼容的 0x80..0xFF 单字节反查表，用于 UTF-8 双重编码往返检测。"""
    mapping: dict[str, int] = {chr(b): b for b in range(0x80, 0x100)}
    for b in range(0x80, 0xA0):
        try:
            ch = bytes([b]).decode("cp1252")
            mapping[ch] = b
        except UnicodeDecodeError:
            pass
    return mapping


SINGLE_BYTE_MAP = _build_single_byte_map()

# 工程/数学文本中可能合法紧贴上标或正负号出现的单字符（Å=0xC5, ×=0xD7, Ø=0xD8）
MATH_SYMBOL_LEAD_BYTES = {0xC5, 0xD7, 0xD8}
MATH_FOLLOW_BYTES = {0xA0, 0xA9, 0xAE, 0xB0, 0xB1, 0xB2, 0xB3, 0xB9, 0xBC, 0xBD, 0xBE}


def _decode_utf8_window(text: str, pos: int, length: int) -> str | None:
    """尝试将从 pos 开始的 length 个字符按 CP1252/Latin-1 反编为字节并严格按 UTF-8 解码为单字符。"""
    if pos + length > len(text):
        return None
    buf = bytearray()
    for idx in range(pos, pos + length):
        b = SINGLE_BYTE_MAP.get(text[idx])
        if b is None:
            return None
        if idx > pos and not (0x80 <= b <= 0xBF):
            return None
        buf.append(b)
    try:
        decoded = bytes(buf).decode("utf-8", errors="strict")
    except UnicodeDecodeError:
        return None
    if len(decoded) != 1:
        return None
    return decoded


def detect_mojibake(text: str) -> list[str]:
    """通过 CP1252/Latin-1 -> UTF-8 往返验证检测双重编码乱码，返回命中片段列表。"""
    hits: list[str] = []
    n = len(text)
    i = 0
    while i < n:
        b0 = SINGLE_BYTE_MAP.get(text[i])
        if b0 is None:
            i += 1
            continue

        # 4 字节 UTF-8 乱码（Emoji 与增补平面，如 ðŸ˜€ -> 😀）
        if 0xF0 <= b0 <= 0xF4:
            decoded = _decode_utf8_window(text, i, 4)
            if decoded is not None and not unicodedata.category(decoded).startswith("C"):
                hits.append(text[i : i + 4])
                i += 4
                continue

        # 3 字节 UTF-8 乱码（CJK、韩文、日文假名、欧元、智能标点与 UTF-8 BOM ï»¿）
        if 0xE0 <= b0 <= 0xEF:
            decoded = _decode_utf8_window(text, i, 3)
            if decoded is not None and (
                decoded == "\ufeff" or not unicodedata.category(decoded).startswith("C")
            ):
                hits.append(text[i : i + 3])
                i += 3
                continue

        # 2 字节 UTF-8 乱码（拉丁重音、希腊文、西里尔文、希伯来文、阿拉伯文等）
        if 0xC2 <= b0 <= 0xDF:
            decoded = _decode_utf8_window(text, i, 2)
            if decoded is not None:
                b1 = SINGLE_BYTE_MAP[text[i + 1]]
                cat = unicodedata.category(decoded)
                is_valid_target = False
                if b0 in (0xC2, 0xC3):
                    # Latin-1 Supplement（含 NBSP Â\xa0 及全部常见西欧重音 Ã©/Ã¼/Ã± 等）
                    is_valid_target = decoded == "\u00a0" or not cat.startswith("C")
                elif b0 in MATH_SYMBOL_LEAD_BYTES:
                    # 防止 2×±1、3×²、Ø±0.1、1.5Å² 误报：仅在紧邻后续双字节乱码连续出现时判定
                    next_b0 = SINGLE_BYTE_MAP.get(text[i + 2]) if i + 2 < n else None
                    if next_b0 is not None and 0xC2 <= next_b0 <= 0xDF:
                        next_dec = _decode_utf8_window(text, i + 2, 2)
                        is_valid_target = (
                            cat.startswith("L")
                            and next_dec is not None
                            and unicodedata.category(next_dec).startswith("L")
                        )
                    elif b1 not in MATH_FOLLOW_BYTES and cat.startswith("L"):
                        # 非数学符号配对但依然谨慎要求紧邻同区块字母乱码
                        is_valid_target = False
                elif b0 in (0xC4, 0xC6, 0xC7, 0xC8, 0xC9, 0xCE, 0xCF, 0xD0, 0xD1, 0xD9):
                    # 拉丁扩展、希腊文（Î±）、西里尔文（ÐŸ）、阿拉伯文（Ù…）
                    is_valid_target = cat.startswith("L")

                if is_valid_target:
                    hits.append(text[i : i + 2])
                    i += 2
                    continue

        i += 1
    return hits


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

        moji_hit = detect_mojibake(val)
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
