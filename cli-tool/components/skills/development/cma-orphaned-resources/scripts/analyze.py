#!/usr/bin/env python3
"""Run the orphaned-and-unused-resource checks over an inventory.

Reads inventory.json (from collect.py), writes findings.json next to it.
Makes no API calls. findings.json holds ids, names and dates only: no system
prompts.

Usage:
    python3 analyze.py INVENTORY [--stale-days 30] [--prefix NAME ...]
                       [--propose-all] [--out FILE]

Cleanup proposals are limited to resources whose name starts with one of the
--prefix values. Without --prefix (or --propose-all) nothing is proposed.
"""
import argparse
import hashlib
import json
import re
import sys
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path

LIMITS = [
    "A deleted session leaves no trace, so \"no sessions\" means \"no surviving sessions\".",
    "The API has no last-used field for agents or environments; last activity is the most recent "
    "surviving session's `updated_at`.",
    "File contents cannot be compared (uploaded files are returned with `downloadable: false`), so "
    "duplicate files are detected by name, size and type only.",
    "A file counts as referenced only through a session's or a deployment's `resources`, or as a "
    "surviving session's output. Files used some other way (for example through the Messages API) "
    "show up as unreferenced.",
    "The audit sees only what the API key can reach (its workspace/organization).",
    "Webhooks are not listed: the SDK has no list method for them.",
    "Deployments and memory stores are counted but have no checks of their own. A non-archived "
    "deployment's agent, environment, files and vaults count as in use.",
    "Not verified: whether idle sessions or unused environments incur any cost; the behavior of the "
    "`workspace_id` list filter; what happens to sessions when their environment is deleted.",
]


# ---------- helpers ----------

def parse_ts(value):
    if not value or not isinstance(value, str):
        return None
    text = value.strip().replace("Z", "+00:00")
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        try:  # older Pythons reject fractional seconds that are not 3 or 6 digits
            parsed = datetime.fromisoformat(re.sub(r"\.\d+", "", text))
        except ValueError:
            return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def parse_date(value):
    """A whole ISO date or ISO timestamp, or None. A value that only starts like a date is rejected."""
    text = str(value).strip()
    try:
        return date.fromisoformat(text)
    except ValueError:
        parsed = parse_ts(text) if "T" in text else None
        return parsed.date() if parsed else None


def archived(res) -> bool:
    return bool(res.get("archived_at")) or res.get("state") == "archived"


def label(res) -> str:
    for key in ("name", "display_name", "title", "filename"):
        if res.get(key):
            return str(res[key])
    return ""


def config_hash(res, fields) -> str:
    blob = json.dumps([res.get(f) for f in fields], sort_keys=True, default=str)
    return hashlib.sha256(blob.encode()).hexdigest()[:12]


def latest(timestamps):
    best = None
    for ts in timestamps:
        parsed = parse_ts(ts)
        if parsed and (best is None or parsed > best[0]):
            best = (parsed, ts)
    return best[1] if best else None


def find_subagents(node):
    """Yield every agent reference under an agent's `multiagent` value.

    Two shapes exist: `subagents.predefined_agents[]`, and the coordinator's
    `agents[]`, whose items are agent references (`type: "agent"`) or advisors
    (`type: "advisor"`, a model, not an agent).
    """
    if isinstance(node, dict):
        for key, value in node.items():
            if key in ("predefined_agents", "agents") and isinstance(value, list):
                yield from (
                    v for v in value if isinstance(v, dict) and v.get("id") and v.get("type", "agent") == "agent"
                )
            else:
                yield from find_subagents(value)
    elif isinstance(node, list):
        for value in node:
            yield from find_subagents(value)


def row(res, why, last_activity=None, **extra):
    out = {
        "id": res.get("id"),
        "name": label(res),
        "created_at": res.get("created_at"),
        "last_activity": last_activity,
        "why": why,
    }
    out.update(extra)
    return out


def session_row(session, why, **extra):
    return row(session, why, session.get("updated_at"), **extra)


def skipped(missing):
    return {"status": "skipped", "reason": "could not list: " + ", ".join(sorted(missing)), "count": 0}


# ---------- analysis ----------

def analyze(inventory, stale_days=30, prefixes=(), propose_all=False, now=None, inventory_path=None):
    now = now or datetime.now(timezone.utc)
    res = inventory.get("resources", {})
    errors = inventory.get("errors", {})
    failed = set(errors)

    agents = res.get("agents", [])
    envs = res.get("environments", [])
    sessions = res.get("sessions", [])
    vaults = res.get("vaults", [])
    files = res.get("files", [])
    skills = res.get("skills", [])

    flagged = defaultdict(set)  # resource type -> ids with at least one finding

    def flag(kind, rid):
        if rid:
            flagged[kind].add(rid)

    def in_scope(*names):
        if propose_all:
            return True
        return any(n and p and n.startswith(p) for n in names for p in prefixes)

    # indexes
    agent_by_id = {a.get("id"): a for a in agents}
    env_by_id = {e.get("id"): e for e in envs}
    sess_by_agent = defaultdict(list)
    sess_by_env = defaultdict(list)
    referenced_files = set()
    vault_refs = defaultdict(int)
    for s in sessions:
        agent_id = (s.get("agent") or {}).get("id")
        if agent_id:
            sess_by_agent[agent_id].append(s)
        if s.get("environment_id"):
            sess_by_env[s["environment_id"]].append(s)
        for r in s.get("resources") or []:
            if isinstance(r, dict) and r.get("file_id"):
                referenced_files.add(r["file_id"])
        for vid in s.get("vault_ids") or []:
            vault_refs[vid] += 1

    # A non-archived deployment keeps its agent, environment, files and vaults in use.
    deployments = [d for d in res.get("deployments", []) if not archived(d)]
    deploy_by_agent = defaultdict(list)
    deploy_envs = set()
    for d in deployments:
        agent_id = (d.get("agent") or {}).get("id")
        if agent_id:
            deploy_by_agent[agent_id].append(label(d) or d.get("id"))
        if d.get("environment_id"):
            deploy_envs.add(d["environment_id"])
        for r in d.get("resources") or []:
            if isinstance(r, dict) and r.get("file_id"):
                referenced_files.add(r["file_id"])
        for vid in d.get("vault_ids") or []:
            vault_refs[vid] += 1
    session_ids = {s.get("id") for s in sessions}

    skill_refs = defaultdict(int)
    parents_of = defaultdict(list)  # agent id -> non-archived agents that use it as a subagent
    for a in agents:
        if archived(a):
            continue
        for sk in a.get("skills") or []:
            if isinstance(sk, dict) and sk.get("skill_id"):
                skill_refs[sk["skill_id"]] += 1
        for sub in find_subagents(a.get("multiagent")):
            if sub.get("id") and sub["id"] != a.get("id"):
                parents_of[sub["id"]].append({"id": a.get("id"), "name": label(a)})
    # A session runs the agent as it was when the session started. That snapshot can still
    # name a subagent or a skill that the agent's current definition has dropped.
    for s in sessions:
        if archived(s):
            continue
        snap = s.get("agent") or {}
        for sk in snap.get("skills") or []:
            if isinstance(sk, dict) and sk.get("skill_id"):
                skill_refs[sk["skill_id"]] += 1
        for sub in find_subagents(snap.get("multiagent")):
            if sub["id"] != snap.get("id") and not any(p["id"] == snap.get("id") for p in parents_of[sub["id"]]):
                parents_of[sub["id"]].append({"id": snap.get("id"), "name": snap.get("name") or ""})

    def last_session_activity(sess_list):
        return latest(s.get("updated_at") for s in sess_list)

    checks = {}
    proposals = {"archive_sessions": {}, "archive_agents": {}, "archive_environments": {}, "delete_files": {}}

    def propose(action, rid, name, reason):
        entry = proposals[action].setdefault(rid, {"id": rid, "name": name, "reasons": []})
        if reason not in entry["reasons"]:
            entry["reasons"].append(reason)

    def session_names(s):
        return (s.get("title") or "", (s.get("agent") or {}).get("name") or "")

    # 1 + 2: duplicates by name, then by config hash
    def duplicates(items, kind, fields, last_activity_of):
        groups = []
        by_name = defaultdict(list)
        for it in items:
            if not archived(it):
                by_name[label(it)].append(it)
        for name, members in sorted(by_name.items(), key=lambda kv: (-len(kv[1]), kv[0])):
            if len(members) < 2:
                continue
            by_hash = defaultdict(list)
            for m in members:
                by_hash[config_hash(m, fields)].append(m)
                flag(kind, m.get("id"))
            variants = [
                {
                    "config_hash": h,
                    "ids": [m.get("id") for m in ms],
                }
                for h, ms in sorted(by_hash.items(), key=lambda kv: -len(kv[1]))
            ]
            if len(variants) == 1:
                why = "same name, same config"
            elif any(len(v["ids"]) > 1 for v in variants):
                why = "same name, some copies share a config"
            else:
                why = "same name, different config"
            groups.append(
                {
                    "name": name,
                    "count": len(members),
                    "distinct_configs": len(variants),
                    "why": why,
                    "oldest_created_at": min((m["created_at"] for m in members if m.get("created_at")), default=None),
                    "newest_created_at": max((m["created_at"] for m in members if m.get("created_at")), default=None),
                    "last_activity": latest(last_activity_of(m) for m in members),
                    "variants": variants,
                }
            )
        return {"status": "ok", "count": len(groups), "resources": sum(g["count"] for g in groups), "groups": groups}

    checks["duplicate_agents"] = (
        skipped({"agents"})
        if "agents" in failed
        else duplicates(
            agents,
            "agents",
            ("model", "system", "tools", "skills", "mcp_servers", "multiagent"),
            lambda a: last_session_activity(sess_by_agent.get(a.get("id"), [])),
        )
    )
    checks["duplicate_environments"] = (
        skipped({"environments"})
        if "environments" in failed
        else duplicates(
            envs,
            "environments",
            ("config",),
            lambda e: last_session_activity(sess_by_env.get(e.get("id"), [])),
        )
    )

    # 3: duplicate files
    if "files" in failed:
        checks["duplicate_files"] = skipped({"files"})
    else:
        by_key = defaultdict(list)
        for f in files:
            by_key[(f.get("filename"), f.get("size_bytes"), f.get("mime_type"))].append(f)
        groups = []
        for (filename, size, mime), members in sorted(by_key.items(), key=lambda kv: (-len(kv[1]), str(kv[0][0]))):
            if len(members) < 2:
                continue
            for m in members:
                flag("files", m.get("id"))
            size = size or 0
            groups.append(
                {
                    "name": filename,
                    "mime_type": mime,
                    "size_bytes": size,
                    "count": len(members),
                    "total_bytes": size * len(members),
                    "redundant_bytes": size * (len(members) - 1),
                    "why": "same filename, size and type",
                    "ids": [m.get("id") for m in members],
                    "referenced_ids": [m.get("id") for m in members if m.get("id") in referenced_files],
                }
            )
        checks["duplicate_files"] = {
            "status": "ok",
            "count": len(groups),
            "resources": sum(g["count"] for g in groups),
            "redundant_bytes": sum(g["redundant_bytes"] for g in groups),
            "groups": groups,
        }

    # 4: orphaned sessions
    if "sessions" in failed:
        checks["orphaned_sessions"] = skipped({"sessions"})
    else:
        rows = []
        for s in sessions:
            if archived(s):
                continue
            reasons = []
            env_id = s.get("environment_id")
            if "environments" not in failed and env_id:
                if env_id not in env_by_id:
                    reasons.append("environment deleted")
                elif archived(env_by_id[env_id]):
                    reasons.append("environment archived")
            agent_id = (s.get("agent") or {}).get("id")
            if "agents" not in failed and agent_id in agent_by_id and archived(agent_by_id[agent_id]):
                reasons.append("agent archived")
            if reasons:
                flag("sessions", s.get("id"))
                rows.append(session_row(s, ", ".join(reasons), status=s.get("status"), agent_name=session_names(s)[1]))
                # a running or rescheduling session is still working: report it, never propose it
                if s.get("status") in ("idle", "terminated") and in_scope(*session_names(s)):
                    propose("archive_sessions", s.get("id"), label(s) or session_names(s)[1], "orphaned: " + ", ".join(reasons))
        check = {"status": "ok", "count": len(rows), "rows": rows}
        partial = {"agents", "environments"} & failed
        if partial:
            check["note"] = "partial: could not list " + ", ".join(sorted(partial))
        checks["orphaned_sessions"] = check

    # 5: stale sessions
    if "sessions" in failed:
        checks["stale_sessions"] = skipped({"sessions"})
    else:
        cutoff = now - timedelta(days=stale_days)
        rows = []
        for s in sessions:
            updated = parse_ts(s.get("updated_at"))
            if archived(s) or s.get("status") != "idle" or not updated or updated >= cutoff:
                continue
            days = (now - updated).days
            flag("sessions", s.get("id"))
            rows.append(session_row(s, f"idle for {days} days", status="idle", agent_name=session_names(s)[1], idle_days=days))
            if in_scope(*session_names(s)):
                propose("archive_sessions", s.get("id"), label(s) or session_names(s)[1], f"stale: idle for {days} days")
        rows.sort(key=lambda r: -r["idle_days"])
        checks["stale_sessions"] = {"status": "ok", "count": len(rows), "rows": rows}

    # 6: archived agents
    if failed & {"agents", "sessions"}:
        checks["archived_agents"] = skipped(failed & {"agents", "sessions"})
    else:
        rows = []
        with_live = 0
        for a in agents:
            if not archived(a):
                continue
            sess = sess_by_agent.get(a.get("id"), [])
            live = [s for s in sess if not archived(s)]
            why = "archived"
            if live:
                with_live += 1
                why = f"archived, still has {len(live)} non-archived session(s)"
                flag("agents", a.get("id"))
            rows.append(row(a, why, last_session_activity(sess), live_sessions=len(live), archived_at=a.get("archived_at")))
        rows.sort(key=lambda r: -r["live_sessions"])
        checks["archived_agents"] = {"status": "ok", "count": len(rows), "with_live_sessions": with_live, "rows": rows}

    # 7: unused resources
    unused = {}
    need = {"agents", "sessions", "deployments"}
    if failed & need:
        unused["agents"] = skipped(failed & need)
        unused["agents_in_use_as_subagent"] = skipped(failed & need)
    else:
        rows, sub_rows = [], []
        for a in agents:
            if archived(a) or sess_by_agent.get(a.get("id")):
                continue
            parents = parents_of.get(a.get("id"), [])
            used_by = []
            if parents:
                used_by.append("subagent of " + ", ".join(sorted({p["name"] or p["id"] for p in parents})))
            if deploy_by_agent.get(a.get("id")):
                used_by.append("used by deployment " + ", ".join(sorted(set(deploy_by_agent[a.get("id")]))))
            if used_by:
                sub_rows.append(row(a, "no sessions of its own; " + "; ".join(used_by), parents=parents))
            else:
                flag("agents", a.get("id"))
                rows.append(row(a, "no sessions, not a subagent of an active agent, no deployment"))
                if in_scope(label(a)):
                    propose("archive_agents", a.get("id"), label(a), "no sessions, not a subagent, no deployment")
        unused["agents"] = {"status": "ok", "count": len(rows), "rows": rows}
        unused["agents_in_use_as_subagent"] = {"status": "ok", "count": len(sub_rows), "rows": sub_rows, "informational": True}

    need = {"environments", "sessions", "deployments"}
    if failed & need:
        unused["environments"] = skipped(failed & need)
        unused["environments_all_sessions_closed"] = skipped(failed & need)
    else:
        rows, closed_rows = [], []
        for e in envs:
            if archived(e) or e.get("id") in deploy_envs:
                continue
            sess = sess_by_env.get(e.get("id"), [])
            if not sess:
                flag("environments", e.get("id"))
                rows.append(row(e, "no sessions, no deployment"))
                if in_scope(label(e)):
                    propose("archive_environments", e.get("id"), label(e), "no sessions, no deployment")
            elif all(archived(s) or s.get("status") == "terminated" for s in sess):
                flag("environments", e.get("id"))
                closed_rows.append(
                    row(e, f"all {len(sess)} session(s) archived or terminated", last_session_activity(sess))
                )
        unused["environments"] = {"status": "ok", "count": len(rows), "rows": rows}
        unused["environments_all_sessions_closed"] = {"status": "ok", "count": len(closed_rows), "rows": closed_rows}

    need = {"vaults", "sessions", "deployments"}
    if failed & need:
        unused["vaults"] = skipped(failed & need)
    else:
        rows = []
        for v in vaults:
            if not archived(v) and not vault_refs.get(v.get("id")):
                flag("vaults", v.get("id"))
                rows.append(row(v, "no session or deployment references it"))
        unused["vaults"] = {"status": "ok", "count": len(rows), "rows": rows}

    if failed & {"skills", "agents"}:
        unused["skills"] = skipped(failed & {"skills", "agents"})
    else:
        rows = []
        for sk in skills:
            if (sk.get("source") or {}).get("type") != "custom":
                continue  # Anthropic's built-in skills are not the account's to clean up
            if not skill_refs.get(sk.get("id")):
                flag("skills", sk.get("id"))
                rows.append(row(sk, "custom skill, no active agent references it"))
        unused["skills"] = {"status": "ok", "count": len(rows), "rows": rows}

    need = {"files", "sessions", "deployments"}
    if failed & need:
        unused["files"] = skipped(failed & need)
    else:
        rows = []
        for f in files:
            if f.get("id") in referenced_files:
                continue
            # `scope` names the session that produced the file; it is that session's output
            scope_id = (f.get("scope") or {}).get("id")
            if scope_id and scope_id in session_ids:
                continue
            flag("files", f.get("id"))
            why = "no session or deployment references it"
            if scope_id:
                why = "created by a session that no longer exists"
            rows.append(row(f, why, size_bytes=f.get("size_bytes")))
            if in_scope(label(f)):
                propose("delete_files", f.get("id"), label(f), why)
        unused["files"] = {
            "status": "ok",
            "count": len(rows),
            "total_bytes": sum(r.get("size_bytes") or 0 for r in rows),
            "rows": rows,
        }
    checks["unused"] = unused

    # 8: unlabelled or expired
    labelled_types = [
        ("agents", agents),
        ("environments", envs),
        ("sessions", sessions),
        ("vaults", vaults),
        ("memory_stores", res.get("memory_stores", [])),
    ]
    today = now.date()

    def own_activity(kind, it):
        if kind == "sessions":
            return it.get("updated_at")
        if kind == "agents":
            return last_session_activity(sess_by_agent.get(it.get("id"), []))
        if kind == "environments":
            return last_session_activity(sess_by_env.get(it.get("id"), []))
        return None

    unlabelled = {}
    expired_rows = []
    for kind, items in labelled_types:
        if kind in failed:
            unlabelled[kind] = skipped({kind})
            continue
        rows = []
        for it in items:
            if archived(it) or (kind == "memory_stores" and "metadata" not in it):
                continue  # memory store fields were not verified; a missing key is not "empty"
            meta = it.get("metadata") or {}
            if not meta:
                flag(kind, it.get("id"))
                rows.append(row(it, "empty metadata", own_activity(kind, it)))
                continue
            expires = meta.get("expires")
            if expires:
                when = parse_date(expires)
                if when is None:
                    continue
                if when < today:
                    flag(kind, it.get("id"))
                    expired_rows.append(
                        row(it, f"metadata.expires {when.isoformat()} has passed", own_activity(kind, it), type=kind)
                    )
        unlabelled[kind] = {"status": "ok", "count": len(rows), "rows": rows}
    checks["unlabelled"] = unlabelled
    checks["expired"] = {"status": "ok", "count": len(expired_rows), "rows": expired_rows}
    missing = sorted(kind for kind, _ in labelled_types if kind in failed)
    if missing:
        checks["expired"]["note"] = "partial: could not list " + ", ".join(missing)

    # spend
    spend = defaultdict(Decimal)
    active_seconds = 0
    sessions_with_cost = 0
    for s in sessions:
        usage = s.get("usage") or {}
        cost = usage.get("list_cost") or {}
        try:
            amount = Decimal(str(cost["amount"]))
            if not amount.is_finite():
                raise InvalidOperation
        except (InvalidOperation, KeyError, TypeError):
            amount = None
        if amount is not None:
            spend[cost.get("currency") or "USD"] += amount
            sessions_with_cost += 1
        try:
            active_seconds += float(usage.get("active_seconds") or 0)
        except (TypeError, ValueError):
            pass

    # summary
    summary = []
    for kind, has_archive in [
        ("agents", True),
        ("environments", True),
        ("sessions", True),
        ("vaults", True),
        ("files", False),
        ("skills", False),
        ("memory_stores", True),
        ("deployments", True),
    ]:
        if kind in failed and kind not in res:
            summary.append({"type": kind, "error": errors[kind]})
            continue
        items = res.get(kind, [])
        n_archived = sum(1 for i in items if archived(i)) if has_archive else None
        summary.append(
            {
                "type": kind,
                "total": len(items),
                "active": len(items) - (n_archived or 0),
                "archived": n_archived,
                "findings": len(flagged.get(kind, ())),
                **({"error": errors[kind]} if kind in failed else {}),
            }
        )

    return {
        "generated_at": now.isoformat(),
        "collected_at": inventory.get("collected_at"),
        "sdk_version": inventory.get("sdk_version"),
        "inventory_path": str(inventory_path) if inventory_path else None,
        "thresholds": {"stale_days": stale_days, "prefixes": list(prefixes), "propose_all": propose_all},
        "collection_errors": errors,
        "skipped": inventory.get("skipped", {}),
        "summary": summary,
        "spend": {
            "list_cost_cents": {cur: str(amount) for cur, amount in spend.items()},
            "active_seconds": round(active_seconds),
            "sessions_counted": sessions_with_cost,
        },
        "checks": checks,
        "proposals": {action: list(entries.values()) for action, entries in proposals.items()},
        "limits": LIMITS,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    parser.add_argument("inventory", help="path to inventory.json written by collect.py")
    parser.add_argument("--stale-days", type=int, default=30, help="idle sessions older than this are stale (default 30)")
    parser.add_argument(
        "--prefix",
        action="append",
        default=[],
        help="propose cleanup only for resources whose name starts with this (repeatable). "
        "Sessions match on their title or their agent's name.",
    )
    parser.add_argument(
        "--propose-all",
        action="store_true",
        help="propose cleanup for every flagged resource. Use only when the user says the whole account is theirs to clean.",
    )
    parser.add_argument("--out", help="findings file (default: findings.json next to the inventory)")
    parser.add_argument("--now", help=argparse.SUPPRESS)  # ISO timestamp, for reproducible tests
    args = parser.parse_args()

    if args.stale_days < 0:
        parser.error("--stale-days must not be negative")
    if any(not p.strip() for p in args.prefix):
        parser.error("--prefix must not be empty: an empty prefix would match every resource")

    inventory_path = Path(args.inventory).expanduser()
    with open(inventory_path, encoding="utf-8") as fh:
        inventory = json.load(fh)

    now = parse_ts(args.now) if args.now else None
    findings = analyze(inventory, args.stale_days, tuple(args.prefix), args.propose_all, now, inventory_path.resolve())

    out_path = Path(args.out).expanduser() if args.out else inventory_path.with_name("findings.json")
    with open(out_path, "w", encoding="utf-8") as fh:
        json.dump(findings, fh, indent=1)

    proposed = sum(len(v) for v in findings["proposals"].values())
    print(f"Findings written to {out_path}")
    print(f"Proposed actions: {proposed}" + ("" if args.prefix or args.propose_all else " (no --prefix given, so nothing is proposed)"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
