---
name: cma-orphaned-resources
description: "Find orphaned resources in a Claude Managed Agents (CMA) account: audit it for orphaned and unused agents, environments, sessions, files, vaults and skills, and write a Markdown report. Use when the user asks about orphaned resources, or wants to audit, inventory or clean up Claude Managed Agents resources; find duplicate agents or environments, duplicate uploaded files, orphaned or stale sessions, archived agents, unused vaults or skills; or asks what is left over in their CMA account or the Console. The audit is read-only (list calls only); cleanup is a separate step that needs the user's explicit confirmation."
license: MIT
metadata:
  author: claude-code-templates
  version: "1.0.0"
  verified: "2026-12-11 against the live API with the anthropic Python SDK 2.20.0"
---

# CMA Orphaned Resources

Claude Managed Agents makes it easy to create agents, environments, sessions
and files, and to lose track of them. A tutorial notebook that calls
`agents.create()` on every run leaves one more agent, one more environment and
one more idle session each time. This skill takes an inventory of one account,
runs a fixed set of checks for **orphaned and unused resources**, and writes a
report with proposed cleanup actions.

**Core rule: the audit only reads. Nothing is archived or deleted until the
user has seen the exact ids and said yes.**

## Hard rules

1. **Read-only.** The audit uses only `list` calls. The three scripts never
   archive or delete anything.
2. **Cleanup is a separate, optional step.** Show the exact list of ids and
   actions and wait for the user's explicit confirmation. Deleting is
   irreversible. Prefer archive over delete where the API has both.
3. **Never print or store the API key or the organization id.** The key comes
   from `ANTHROPIC_API_KEY` in the environment. Do not echo it, pass it on a
   command line, or write it to a file.
4. **The raw inventory holds every agent's system prompt in plain text.** It
   goes to a temp directory outside any git repository, never into the project.
   `collect.py` refuses a directory inside a repo. Do not `cat` the inventory
   into the conversation; read it through `analyze.py`. Say in your answer
   where it is and that the user should delete it when done.
5. **Report everything, propose only what the user named.** Resources the user
   did not create for the current project are listed in the report but never
   proposed for cleanup. The user scopes proposals with name prefixes
   (`--prefix`). An account is often shared by several projects and people.
6. **State each check's limits.** The report ends with a "Limits of this audit"
   section; do not drop it when you summarize. See
   [references/checks.md](references/checks.md).

## Requirements

- Python 3.9+ and `anthropic>=2.19` (`pip install "anthropic>=2.19"`). No other packages.
- `ANTHROPIC_API_KEY` set in the environment. Check that it is set without
  printing it: `[ -n "$ANTHROPIC_API_KEY" ] && echo set || echo missing`. If the
  project keeps it in a `.env` file, load that file into the environment for the
  command; do not read the file's contents into the conversation.

`scripts/` below is relative to this skill's folder.

## Steps

### 1. Ask for the scope

Before running anything, ask the user which name prefixes identify the
resources that are theirs to clean up (for example `cookbook-`, `demo-`). If
they do not know yet, run the audit without a prefix: the report still lists
every finding, and they can pick prefixes after reading it.

Also confirm the stale threshold if 30 days does not suit them.

### 2. Collect the inventory (read-only)

```bash
python3 scripts/collect.py
```

It lists agents, environments, sessions, vaults, files, skills, memory stores
and deployments (archived ones included), prints one count per type, and writes
`inventory.json` to a new private temp directory (or to `--out-dir DIR`, which
must be outside any git repository). It prints that path: use it in the next
step. A resource type that fails to list is recorded and the rest
are still collected (exit code 1); the checks that need the missing type are
skipped and the report says so. Webhooks are not collected: the SDK has no
`list` method for them.

### 3. Run the checks

```bash
python3 scripts/analyze.py /path/to/inventory.json --prefix cookbook- --prefix demo-
```

| Option | Meaning |
|--------|---------|
| `--stale-days N` | Idle sessions untouched for more than N days are stale. Default 30 |
| `--prefix NAME` | Propose cleanup only for resources whose name starts with NAME. Repeatable. Sessions match on their title or on their agent's name |
| `--propose-all` | Propose every eligible action (sessions, unused agents, environments and files) without a name filter. Duplicates, vaults, skills and metadata findings still need a manual review. Only when the user says the whole account is theirs to clean |
| `--out FILE` | Where to write the findings. Default: `findings.json` next to the inventory |

Without `--prefix` or `--propose-all`, the findings are complete and the
proposals are empty. That is the intended default (rule 5).

The eight checks, defined exactly in [references/checks.md](references/checks.md):

1. Duplicate agents (same name; same or different config)
2. Duplicate environments
3. Duplicate files (same filename, size and type)
4. Orphaned sessions (environment deleted or archived, or agent archived)
5. Stale sessions (idle for more than N days)
6. Archived agents, and those that still have live sessions
7. Unused resources: agents, environments, vaults, custom skills, files.
   Agents with no sessions that an active agent uses as a subagent, or that a
   deployment runs, are listed separately as in use, not as unused. A
   deployment's environment, files and vaults count as in use too
8. Unlabelled resources (empty `metadata`) and resources past `metadata.expires`

### 4. Write the report

```bash
python3 scripts/report.py /path/to/findings.json
```

It writes `report.md` next to the findings (`--out FILE` to choose, `--out -`
for stdout, `--max-rows N` for longer tables). The report has a header, a
summary table per resource type, one section per check, the total list-price
spend across sessions, the proposed actions, and the limits. It leaves out the
system prompts, the API key and the organization id, so the user may keep it.
It does hold resource ids, names, dates, sizes and spend, and its header names
the inventory's local path: remove that line before sharing the report. The
inventory stays where it is.

Give the user the summary table, the three or four largest findings, the path
to the report, and the path to the inventory with the reminder to delete it.
Do not paste the whole report unless they ask.

### 5. Cleanup (optional, only on explicit confirmation)

The scripts do not do this. If the user wants to act on the proposals:

1. Show the "Proposed actions" section: every id, its name and the action.
   Do not summarize it as a count. The report cuts each table at 50 rows: when
   it says "…and N more", render it again with a larger `--max-rows`, or read
   the full list from `proposals` in `findings.json`, before you ask.
2. Ask for confirmation of that exact list. A yes to "clean up the account" is
   not a yes to a list they have not seen. If they change the list, show the
   new one and ask again.
3. Run only the confirmed ids, one call per id, and print each result. Stop and
   report on the first unexpected error.
4. Order: sessions first, then agents, then environments, then files.
5. Run the audit again afterwards: archiving sessions changes what the other
   checks see.

Mutations the API offers (verified 2026-12-11, SDK 2.20.0), under `client.beta`:

| Resource | Archive | Delete |
|----------|---------|--------|
| agents | `agents.archive(id)` | none: agents cannot be deleted |
| environments | `environments.archive(id)` | `environments.delete(id)` |
| sessions | `sessions.archive(id)` | `sessions.delete(id)` |
| vaults | `vaults.archive(id)` | `vaults.delete(id)` |
| memory stores | `memory_stores.archive(id)` | `memory_stores.delete(id)` |
| files | none | `files.delete(id)` |
| skills | none | `skills.delete(id)` |

The proposals use archive for sessions, agents and environments, and delete
only for files, which have no archive. An orphaned session that is still
`running` or `rescheduling` is reported but never proposed. Use a delete on another resource only
when the user asks for it by name. Never propose vaults (they hold credentials)
or custom skills on your own: the report lists them for the user to decide.

## What a real account looked like

These numbers come from the audit this skill was written from, run by hand
against the live API on 2026-12-11, before these scripts existed. A cookbook
account after a few months of tutorial notebooks: 134 agents (109
active), 96 environments (93 active), 141 sessions (130 not archived, all
idle), 30 files, 1 vault, 5 skills. The audit found one agent name repeated 28
times, each copy with its own environment; the same 6 files uploaded 5 times;
25 live sessions pointing at a deleted environment and 16 at an archived agent;
23 active agents and 27 environments with no session; 74 idle sessions
untouched for more than 30 days. Twelve agents had no session and were
legitimately in use as subagents, which is why check 7 excludes them.

## After the audit

Cleaning up fixes what exists; it does not stop it from coming back.
[references/prevention.md](references/prevention.md) maps the cloud providers'
practices (label at creation, infrastructure as code, clean up in the same
run, audit on a schedule) to Claude Managed Agents. Offer it once the report is
delivered.

Docs: https://platform.claude.com/docs/en/managed-agents/overview
