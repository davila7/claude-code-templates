#!/usr/bin/env python3
"""Render findings.json (from analyze.py) as a Markdown report.

Makes no API calls. The report holds ids, names and dates: no system prompts,
no API key, no organization id.

Usage:
    python3 report.py FINDINGS [--out FILE] [--max-rows 50]

Default output: report.md next to the findings file.
"""
import argparse
import json
import re
import sys
from decimal import Decimal, InvalidOperation
from pathlib import Path

PROPOSAL_TITLES = {
    "archive_sessions": ("Archive sessions", "sessions.archive"),
    "archive_agents": ("Archive agents", "agents.archive"),
    "archive_environments": ("Archive environments", "environments.archive"),
    "delete_files": ("Delete files (irreversible)", "files.delete"),
}

UNUSED_TITLES = [
    ("agents", "Agents with no sessions"),
    ("agents_in_use_as_subagent", "Agents with no sessions of their own, in use as subagents or by a deployment (not a finding)"),
    ("environments", "Environments with no sessions and no deployment"),
    ("environments_all_sessions_closed", "Environments whose sessions are all archived or terminated"),
    ("vaults", "Vaults no session or deployment references"),
    ("skills", "Custom skills no active agent references"),
    ("files", "Files no session or deployment references"),
]


def cell(value) -> str:
    if value is None or value == "":
        return "—"
    # names and titles come from the API: keep them from being read as Markdown or HTML
    text = " ".join(str(value).split())
    text = text if len(text) <= 70 else text[:67] + "…"
    text = text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("`", "'")
    return re.sub(r"([\\|*_\[\]~])", r"\\\1", text)


def day(value) -> str:
    return str(value)[:10] if value else "—"


def size(num) -> str:
    num = float(num or 0)
    for unit in ("B", "KB", "MB", "GB"):
        if num < 1024 or unit == "GB":
            return f"{num:.0f} {unit}" if unit == "B" else f"{num:.1f} {unit}"
        num /= 1024
    return f"{num:.1f} GB"


def table(headers, rows) -> list:
    lines = ["| " + " | ".join(headers) + " |", "|" + "|".join("---" for _ in headers) + "|"]
    lines += ["| " + " | ".join(r) + " |" for r in rows]
    return lines


def resource_table(rows, max_rows, name_header="Name") -> list:
    shown = rows[:max_rows]
    lines = table(
        ["Id", name_header, "Created", "Last activity", "Why"],
        [
            [f"`{r.get('id')}`", cell(r.get("name")), day(r.get("created_at")), day(r.get("last_activity")), cell(r.get("why"))]
            for r in shown
        ],
    )
    if len(rows) > len(shown):
        lines.append("")
        lines.append(f"…and {len(rows) - len(shown)} more. The full list is in findings.json.")
    return lines


def section(title, check, body) -> list:
    """Heading + count, or the reason the check was skipped."""
    lines = [f"### {title}", ""]
    if check.get("status") == "skipped":
        return lines + [f"Skipped: {check.get('reason')}.", ""]
    lines.append(f"Count: **{check.get('count', 0)}**" + (f" ({check['note']})" if check.get("note") else ""))
    lines.append("")
    if check.get("count"):
        lines += body() + [""]
    return lines


def duplicate_groups(check, max_rows, noun) -> list:
    groups = check["groups"]
    lines = [f"{check['resources']} {noun} share {check['count']} name(s).", ""]
    lines += table(
        ["Name × copies", "Distinct configs", "Created (oldest → newest)", "Last activity", "Why"],
        [
            [
                f"{cell(g['name'])} × {g['count']}",
                str(g["distinct_configs"]),
                f"{day(g['oldest_created_at'])} → {day(g['newest_created_at'])}",
                day(g["last_activity"]),
                g["why"],
            ]
            for g in groups[:max_rows]
        ],
    )
    lines.append("")
    for g in groups[:max_rows]:
        for i, v in enumerate(g["variants"], 1):
            ids = ", ".join(f"`{x}`" for x in v["ids"])
            lines.append(f"- **{cell(g['name'])}**, config {i} of {g['distinct_configs']} (× {len(v['ids'])}): {ids}")
    if len(groups) > max_rows:
        lines += ["", f"…and {len(groups) - max_rows} more groups. The full list is in findings.json."]
    return lines


def render(findings, max_rows=50) -> str:
    checks = findings["checks"]
    thresholds = findings.get("thresholds", {})
    out = ["# Claude Managed Agents: orphaned and unused resources", ""]

    prefixes = thresholds.get("prefixes") or []
    if thresholds.get("propose_all"):
        scope = "every flagged resource (`--propose-all`)"
    elif prefixes:
        scope = "names starting with " + ", ".join(f"`{p}`" for p in prefixes)
    else:
        scope = "none (no name prefix given, so nothing is proposed)"
    out += [
        f"- Report date: {day(findings.get('generated_at'))}",
        f"- Inventory collected: {day(findings.get('collected_at'))}",
        f"- `anthropic` SDK: {findings.get('sdk_version') or 'unknown'}",
        f"- Stale threshold: idle for more than {thresholds.get('stale_days')} days",
        f"- Cleanup proposal scope: {scope}",
        "- This audit is read-only: it used only `list` calls and changed nothing.",
    ]
    if findings.get("inventory_path"):
        out.append(
            f"- Raw inventory: `{findings['inventory_path']}`. It contains every agent's system prompt in "
            "plain text. Keep it outside any git repository, never copy it into a project, and delete it "
            "when you are done."
        )
    out.append("")

    errors = findings.get("collection_errors") or {}
    if errors:
        out += ["> **Incomplete inventory.** These resource types could not be listed, and the checks that need them were skipped:", ">"]
        out += [f"> - {kind}: {msg}" for kind, msg in errors.items()]
        out.append("")

    # summary
    out += ["## Summary", ""]
    rows = []
    for s in findings["summary"]:
        if "total" not in s:
            rows.append([s["type"], "not listed", "—", "—", "—"])
            continue
        rows.append(
            [
                s["type"] + (" (partial)" if s.get("error") else ""),
                str(s["total"]),
                str(s["active"]),
                "n/a" if s["archived"] is None else str(s["archived"]),
                str(s["findings"]),
            ]
        )
    out += table(["Resource type", "Total", "Active", "Archived", "With findings"], rows)
    out += ["", "\"With findings\" counts each resource once, even when several checks flag it.", ""]

    spend = findings.get("spend", {})
    out += ["## List-price spend across sessions", ""]
    costs = spend.get("list_cost_cents") or {}
    if costs:
        for currency, cents in costs.items():
            try:
                major = f"{Decimal(cents) / 100:,.2f}"
            except InvalidOperation:
                major = "?"
            out.append(f"- {cents} cents ({major} {currency}), summed from `usage.list_cost` over {spend.get('sessions_counted', 0)} surviving session(s) that report a cost")
    else:
        out.append("- No `usage.list_cost` found on any session.")
    out += [f"- Active time: {spend.get('active_seconds', 0)} seconds", "", "Deleted sessions are not included.", ""]

    out += ["## Findings", ""]

    c = checks["duplicate_agents"]
    out += section("1. Duplicate agents", c, lambda: duplicate_groups(c, max_rows, "active agents"))
    c2 = checks["duplicate_environments"]
    out += section("2. Duplicate environments", c2, lambda: duplicate_groups(c2, max_rows, "active environments"))

    c3 = checks["duplicate_files"]

    def files_body():
        lines = [f"{c3['resources']} files in {c3['count']} group(s); {size(c3['redundant_bytes'])} is redundant copies.", ""]
        lines += table(
            ["Filename × copies", "Type", "Size each", "Total", "Still referenced", "Why"],
            [
                [f"{cell(g['name'])} × {g['count']}", cell(g["mime_type"]), size(g["size_bytes"]), size(g["total_bytes"]), f"{len(g['referenced_ids'])} of {g['count']}", g["why"]]
                for g in c3["groups"][:max_rows]
            ],
        )
        lines.append("")
        for g in c3["groups"][:max_rows]:
            lines.append(f"- **{cell(g['name'])}**: " + ", ".join(f"`{x}`" for x in g["ids"]))
        if len(c3["groups"]) > max_rows:
            lines += ["", f"…and {len(c3['groups']) - max_rows} more groups. The full list is in findings.json."]
        return lines

    out += section("3. Duplicate files", c3, files_body)

    c4 = checks["orphaned_sessions"]
    out += section("4. Orphaned sessions", c4, lambda: resource_table(c4["rows"], max_rows, "Title"))
    c5 = checks["stale_sessions"]
    out += section("5. Stale sessions", c5, lambda: resource_table(c5["rows"], max_rows, "Title"))

    c6 = checks["archived_agents"]

    def archived_body():
        return [f"{c6.get('with_live_sessions', 0)} of them still have non-archived sessions.", ""] + resource_table(c6["rows"], max_rows)

    out += section("6. Archived agents", c6, archived_body)

    out += ["### 7. Unused resources", ""]
    for key, title in UNUSED_TITLES:
        sub = checks["unused"].get(key)
        if sub is None:
            continue
        out += [x.replace("### ", "#### ", 1) if x.startswith("### ") else x for x in section(title, sub, lambda sub=sub: resource_table(sub["rows"], max_rows))]

    out += ["### 8. Unlabelled and expired resources", ""]
    for kind, sub in checks["unlabelled"].items():
        out += [x.replace("### ", "#### ", 1) if x.startswith("### ") else x for x in section(f"{kind} with empty metadata", sub, lambda sub=sub: resource_table(sub["rows"], max_rows))]
    c8 = checks["expired"]
    out += [x.replace("### ", "#### ", 1) if x.startswith("### ") else x for x in section("Past `metadata.expires`", c8, lambda: resource_table(c8["rows"], max_rows))]

    # proposals
    out += ["## Proposed actions", ""]
    out += [
        "**These are proposals only. Nothing has been archived or deleted.** Each action needs the "
        "user's explicit confirmation of the exact ids. Archive is preferred where the API offers both; "
        "deleting is irreversible.",
        "",
    ]
    proposals = findings.get("proposals", {})
    if not any(proposals.values()):
        if prefixes or thresholds.get("propose_all"):
            out += ["No flagged resource is in the proposal scope.", ""]
        else:
            out += [
                "None. No name prefix was given, so every flagged resource is reported above and none is "
                "proposed for cleanup. Re-run `analyze.py` with `--prefix NAME` for the resources that are yours to clean up.",
                "",
            ]
    for action, (title, call) in PROPOSAL_TITLES.items():
        items = proposals.get(action) or []
        if not items:
            continue
        out += [f"### {title}: {len(items)}", "", f"API call: `{call}`", ""]
        out += table(
            ["Id", "Name", "Reason"],
            [[f"`{i['id']}`", cell(i.get("name")), cell("; ".join(i.get("reasons", [])))] for i in items[:max_rows]],
        )
        if len(items) > max_rows:
            out += ["", f"…and {len(items) - max_rows} more. The full list is in findings.json."]
        out.append("")
    out += [
        "Not proposed automatically: unused vaults (they hold credentials), unused custom skills, duplicate "
        "resources that still have sessions, environments whose sessions are all closed, and orphaned sessions "
        "that are still running or rescheduling. Review them by hand. "
        "Archiving sessions changes what the other checks see, so run the audit again after any cleanup.",
        "",
    ]

    out += ["## Limits of this audit", ""]
    out += [f"- {limit}" for limit in findings.get("limits", [])]
    out.append("")
    return "\n".join(out)


def main() -> int:
    parser = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    parser.add_argument("findings", help="path to findings.json written by analyze.py")
    parser.add_argument("--out", help="report file (default: report.md next to the findings; '-' for stdout)")
    parser.add_argument("--max-rows", type=int, default=50, help="rows shown per table (default 50)")
    args = parser.parse_args()
    if args.max_rows < 1:
        parser.error("--max-rows must be at least 1")

    findings_path = Path(args.findings).expanduser()
    with open(findings_path, encoding="utf-8") as fh:
        findings = json.load(fh)
    text = render(findings, args.max_rows)

    if args.out == "-":
        sys.stdout.write(text)
        return 0
    out_path = Path(args.out).expanduser() if args.out else findings_path.with_name("report.md")
    out_path.write_text(text, encoding="utf-8")
    print(f"Report written to {out_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
