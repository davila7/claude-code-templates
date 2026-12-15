#!/usr/bin/env python3
"""
Subagent Report Verify (SubagentStop)

Compares the "Changed files" list in a subagent's final report with what git
says actually changed while the subagent ran, and shows a warning to the user
when they disagree:

  - files the report claims to have changed that git shows unchanged
  - files git shows changed that the report does not mention

Warn-only: it never blocks or resumes the subagent. The warning goes out as
`systemMessage` (shown to the user). Any error exits 0 silently. No network;
it only runs read-only git commands (rev-parse, log, status), and only in the
session's own repo (cwd): absolute paths in the report outside it are ignored,
UNC paths (//host/share) are never touched, and the report is cut to its last
20000 characters before parsing.

The report section is found by a heading at the start of a line such as
"Changed files:", "Files changed", "Modified files" or "Files modified"
(case-insensitive, markdown bold/heading allowed). Override with the
SUBAGENT_REPORT_HEADING environment variable (a Python regex; an invalid one
falls back to the default). Reports without that section, or with "none" / "-"
under it, are skipped. Only list items ("-", "*", "1.") in the section are
read, one claim per item: an item that starts with a backticked path claims
it (a comma- or space-separated run of backticked paths counts as one);
otherwise the first backticked run, or else of the first two words, that has
a "." or "/" is taken ("Modified: src/a.py", "Refactored `X` in `src/a.py`"),
falling back to the first. Prose like "see docs/README.md" is not a claim.
A ":line" suffix is dropped. Paths that resolve outside the repo are ignored.
No extension is needed (Dockerfile, .gitignore). Path case follows
os.path.normcase (ignored on Windows only).
"""

import json
import os
import re
import subprocess
import sys
from datetime import datetime

DEFAULT_HEADING = r"\b(?:(?:changed|modified|edited)\s+files|files\s+(?:changed|modified|edited))\b"


def heading(pattern):
    """The heading regex, anchored to a line start (markdown #, *, _, >, - allowed before it)."""
    try:
        return re.compile(rf"^[ \t#*_>-]*(?:{pattern})", re.I | re.M)
    except re.error:  # a bad override must not crash the hook (fail-open)
        return re.compile(rf"^[ \t#*_>-]*(?:{DEFAULT_HEADING})", re.I | re.M)


HEADING = heading(os.environ.get("SUBAGENT_REPORT_HEADING") or DEFAULT_HEADING)
# The section ends at the next markdown heading, bold label or "Label:" line.
NEXT_SECTION = re.compile(r"\n[ \t]*(?:#|\*\*|[A-Z][A-Za-z /-]{1,40}:)")
# A path-like token, extension optional (Dockerfile, .gitignore, bin/run).
# shortcut: it needs a capital, dot or slash so `none` / `-` stay words; lowercase root names (`gradlew`) are missed.
PATH_TOKEN = re.compile(r"(?:[A-Za-z]:)?[\w\-./\\]*[A-Z./\\][\w\-./\\]*")
LIST_ITEM = re.compile(r"^[ \t]*(?:[-*+]|\d+[.)])\s+(.*)$", re.M)
TICKS = re.compile(r"`[^`\n]+`(?:[\s,]*`[^`\n]+`)*")  # first backticked path(s) in an item
LINE_SUFFIX = re.compile(r":\d+(?:[-:]\d+)*$")  # src/a.py:12, src/a.py:12-20
PLACEHOLDERS = ("none", "n/a")
MAX_LISTED = 5
MAX_REPORT = 20000  # the regexes are not linear on hostile input; the list is at the end of a report


def read_transcript(path):
    """(text of the last assistant message, timestamp of the first entry)."""
    report, start = "", None
    with open(path, encoding="utf-8") as f:
        for line in f:
            entry = json.loads(line)
            start = start or entry.get("timestamp")
            if entry.get("type") != "assistant":
                continue
            for c in (entry.get("message") or {}).get("content") or []:
                if c.get("type") == "text" and c.get("text", "").strip():
                    report = c["text"]
    return report, datetime.fromisoformat(start.replace("Z", "+00:00"))


def clean(t):
    return LINE_SUFFIX.sub("", t.strip("*_()[]<>\"';:,"))


def claimed(report):
    """File names listed under the changed-files heading; empty set if there is none."""
    report = report[-MAX_REPORT:]
    m = HEADING.search(report)
    if not m:
        return set()
    section = report[m.end():].lstrip(":*# \t")  # rest of the heading line only; a "* " bullet below stays
    end = NEXT_SECTION.search(section)
    section = section[:end.start()] if end else section
    names = set()
    # Only list items are claims; prose in the section ("see docs/README.md") is not.
    for item in LIST_ITEM.findall(section):
        runs = [m.group() for m in TICKS.finditer(item)]
        # shortcut: tokens split on spaces too, so a path containing spaces is missed (no warning, not a false one).
        cands = [[clean(t) for t in re.split(r"[\s,`]+", r)] for r in runs] or [[clean(w)] for w in item.split()[:2]]
        cands = cands[:1] if item.startswith("`") else cands
        pick = next((c for c in cands if any("." in t or "/" in t for t in c)), cands[0] if cands else [])
        for t in pick:
            if "://" not in t and t.lower() not in PLACEHOLDERS and PATH_TOKEN.fullmatch(t):
                names.add(t)
    names = (n.replace("\\", "/").rstrip("/.") for n in names)
    return {n for n in names if n and not n.startswith("//")}  # UNC: a stat would reach out over SMB


def git(cwd, *args):
    p = subprocess.run(["git", "-C", cwd, "-c", "core.quotepath=false", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=", *args], capture_output=True, timeout=4)
    return p.stdout.decode("utf-8", "replace") if p.returncode == 0 else None


def changed_since(root, start):
    """Absolute paths (with /) changed in the repo since the subagent started."""
    # shortcut: commits are matched by time (--since), so a parallel agent's commits in the same repo count too.
    paths = set(filter(None, (git(root, "log", f"--since={start.isoformat()}", "--name-only", "--format=", "-z") or "").split("\0")))
    status = (git(root, "status", "--porcelain=v1", "-z", "--untracked-files=all") or "").split("\0")
    i = 0
    while i < len(status):
        e = status[i]
        if len(e) > 3:
            full = os.path.join(root, e[3:])
            # shortcut: an uncommitted change counts when its mtime is after the start; deleted files are skipped.
            if os.path.exists(full) and os.path.getmtime(full) >= start.timestamp():
                paths.add(e[3:])
        i += 2 if e[:1] in ("R", "C") else 1  # with -z a rename's old path is a separate field
    return {os.path.join(root, p).replace("\\", "/") for p in paths}


def matches(full, name):
    # normcase lowercases on Windows only (and turns / into \\, so it is undone).
    full, name = (os.path.normcase(x).replace("\\", "/") for x in (full, name))
    name = name[2:] if name.startswith("./") else name
    return full == name or full.endswith("/" + name)


def inside(root, cwd, name):
    """True when name (relative to cwd) stays in the repo, first lexically, then with symlinks resolved."""
    root = os.path.normcase(os.path.realpath(root))

    def under(p):
        try:
            return os.path.commonpath((root, os.path.normcase(p))) == root
        except ValueError:  # another drive
            return False
    p = os.path.normpath(os.path.join(os.path.realpath(cwd), name))
    return under(p) and under(os.path.realpath(p))  # realpath only after the lexical check, so it never opens outside paths


def compare(report, start, cwd):
    """(claimed but unchanged, changed but not claimed), or None when there is nothing to check."""
    names = claimed(report)
    if not names:
        return None
    root = os.path.isdir(cwd) and git(cwd, "rev-parse", "--show-toplevel")
    if not root:
        return None
    root = root.strip()
    # Git runs only in the session repo; names outside it (root/../x, symlinks) are dropped before any stat.
    names = {n for n in names if inside(root, cwd, n)}
    if not names:
        return None
    changed = changed_since(root, start)
    missing = []
    for n in sorted(names):
        if any(matches(c, n) for c in changed):
            continue
        # shortcut: only names that exist on disk are reported, so words like "Next.js" stay quiet; gitignored files can false-alarm.
        if os.path.isfile(n if os.path.isabs(n) else os.path.join(cwd, n)):
            missing.append(n)
    extra = sorted(c for c in changed if not any(matches(c, n) for n in names))
    extra = [c[len(root.rstrip("/")) + 1:] for c in extra]  # repo-relative
    return missing, extra


def message(agent, missing, extra):
    def short(xs):
        return ", ".join(xs[:MAX_LISTED]) + (f" (+{len(xs) - MAX_LISTED} more)" if len(xs) > MAX_LISTED else "")
    parts = []
    if missing:
        parts.append("reported as changed but unchanged in git: " + short(missing))
    if extra:
        parts.append("changed in git but missing from the report: " + short(extra))
    return f"Subagent report check ({agent}): " + "; ".join(parts) if parts else None


def main():
    try:
        data = json.loads(sys.stdin.buffer.read().decode("utf-8"))
        report, start = read_transcript(data["agent_transcript_path"])
        report = data.get("last_assistant_message") or report
        result = compare(report, start, data.get("cwd") or os.getcwd())
        msg = result and message((data.get("agent_type") or "subagent").split(":")[-1], *result)
        if msg:
            sys.stdout.write(json.dumps({"systemMessage": msg}))
    except Exception:
        pass  # fail-open: never break the session
    sys.exit(0)


if __name__ == "__main__":
    main()
