# Checks: exact definitions and limits

Every check runs in `scripts/analyze.py` over `inventory.json`. None of them
calls the API. Field names and list calls were verified on 2026-12-11 against
the live API with the `anthropic` Python SDK 2.20.0.

## Vocabulary

- **Archived**: `archived_at` is set. For environments the scripts also accept
  `state == "archived"`, a field the live API returned on 2026-12-11 that the
  SDK's type does not declare. "Active" and "non-archived" mean the same thing here.
- **Orphaned**: a resource whose parent is gone (a session whose environment
  was deleted or archived, or whose agent was archived).
- **Unused**: a resource nothing refers to.
- **Stale**: a session that is idle and has not changed for a long time.

Cloud providers use the same words: "orphaned resources" (Azure, AWS), "idle
resources" and "unattended projects" (Google Cloud), and "decommissioning" for
the cleanup process (AWS Well-Architected COST04).

## Inventory

`scripts/collect.py` makes these calls on `client.beta` and nothing else.
Iterating a list result paginates automatically.

```python
agents.list(include_archived=True, limit=100)
environments.list(include_archived=True, limit=100)
sessions.list(include_archived=True, limit=100)
vaults.list(include_archived=True, limit=100)
files.list(limit=100)
skills.list(limit=100)
memory_stores.list(include_archived=True, limit=100)
deployments.list(include_archived=True, limit=100)
```

`client.beta.webhooks` has no `list` method, so webhooks are not collected.

Fields the checks read:

| Resource | Fields |
|----------|--------|
| agent | `id`, `name`, `model`, `system`, `tools`, `skills[].skill_id`, `mcp_servers`, `multiagent` (subagent references, see Indexes), `metadata`, `created_at`, `archived_at` |
| environment | `id`, `name`, `config`, `metadata`, `state`, `created_at`, `archived_at` |
| session | `id`, `title`, `status` (`idle`, `running`, `rescheduling`, `terminated`), `agent.id`, `agent.name`, `environment_id`, `vault_ids`, `resources[].file_id`, `usage.list_cost`, `usage.active_seconds`, `metadata`, `created_at`, `updated_at`, `archived_at` |
| file | `id`, `filename`, `mime_type`, `size_bytes`, `scope` (`{type: "session", id}` on a file a session produced), `created_at` (files have no `metadata`) |
| vault | `id`, `display_name`, `metadata`, `created_at`, `archived_at` |
| skill | `id`, `display_name`, `source.type` (`custom` is the account's own; every other value, such as `anthropic`, is ignored) |
| deployment | `id`, `name`, `agent.id`, `environment_id`, `resources[].file_id`, `vault_ids`, `archived_at` |

A session's `agent` is a full snapshot of the agent, system prompt included.
That is one reason the inventory must stay out of any repository.

## Indexes

Built once before the checks:

- sessions by `agent.id`, and sessions by `environment_id` (archived sessions included)
- the set of `file_id` values in any session's `resources`
- how many sessions list each vault in `vault_ids`
- how many non-archived agents, and agent snapshots of non-archived sessions,
  list each `skill_id`
- for each agent, the non-archived agents that name it as a subagent, plus the
  agent snapshots of non-archived sessions: a session keeps running the agent
  as it was when the session started, so a subagent or skill the agent has
  since dropped is still in use there. An
  agent's `multiagent` value has two shapes: `subagents.predefined_agents[]`,
  and the coordinator's `agents[]`, whose items are agent references
  (`type: "agent"`) or advisors (`type: "advisor"`, a model, which is skipped)
- from every non-archived deployment: its `agent.id`, its `environment_id`, the
  `file_id` values in its `resources`, and its `vault_ids`. These count as
  references, the same as a session's

## 1. Duplicate agents

Group non-archived agents by `name`. A name with two or more agents is a
group. Inside a group, agents are split by a hash of
`(model, system, tools, skills, mcp_servers, multiagent)`.

| Reported as | Meaning |
|-------------|---------|
| same name, same config | Every copy has the same hash: true duplicates |
| same name, some copies share a config | Several configs, at least one with two or more copies |
| same name, different config | Every copy has its own config |

Limits: `description` and `metadata` are not part of the hash, so two agents
that differ only there count as the same config. Agents with different names
and the same config are not reported. Same name with different config can be
deliberate (two stages of the same agent): read before acting.

## 2. Duplicate environments

The same as check 1, by `name` and a hash of `config`.

## 3. Duplicate files

Group files by `(filename, size_bytes, mime_type)`. Groups of two or more are
reported with the count, the total bytes, the redundant bytes (all copies but
one) and how many copies a session still references.

Limit: file contents cannot be compared. Uploaded files come back with
`downloadable: false`, so two different files with the same name, size and
type are reported as duplicates, and identical files under different names are
not.

## 4. Orphaned sessions

A non-archived session is orphaned when at least one of these is true:

- its `environment_id` is not in the environment list (the environment was deleted)
- its environment is archived
- its agent is archived

Orphaned sessions that are `running` or `rescheduling` are reported but not
proposed for archive: they are still working.

Limit: what happens to a session when its environment is deleted was not
verified. If environments or agents could not be listed, the reasons that need
them are skipped and the section is marked partial.

## 5. Stale sessions

A non-archived session with `status == "idle"` whose `updated_at` is more than
N days old. N is 30 by default (`--stale-days`).

Limits: `running`, `rescheduling` and `terminated` sessions are never stale by
this definition. Whether an idle session costs anything was not verified; the
finding is about clutter and lost track, not about a known charge.

## 6. Archived agents

Every archived agent is listed. Those that still have non-archived sessions are
flagged and count as findings in the summary; their sessions also appear in
check 4, and archiving those sessions is what clears the finding. Agents cannot
be deleted, so an archived agent with no live sessions needs no action and is
not a finding. The check is skipped if sessions could not be listed.

## 7. Unused resources

| Resource | Unused when |
|----------|-------------|
| agent | Not archived, no session, no non-archived agent names it as a subagent, and no non-archived deployment runs it |
| environment | Not archived, no session and no non-archived deployment uses it. Reported separately: environments whose sessions are all archived or terminated |
| vault | Not archived and no session or non-archived deployment lists it in `vault_ids` |
| skill | `source.type == "custom"` and no non-archived agent lists its `skill_id`. Anthropic's built-in skills are ignored |
| file | No session or non-archived deployment lists it in `resources`, and it is not the output of a surviving session (`scope.id`) |

Agents with no session that a non-archived agent uses as a subagent, or that a
non-archived deployment runs, are reported in their own table, "in use as
subagents or by a deployment", and are not findings. A subagent runs inside its
parent's session and never gets a session of its own. An agent that is a
subagent only of an archived agent counts as unused.

A file whose `scope` names a session that no longer exists is reported as
"created by a session that no longer exists".

If deployments could not be listed, the agent, environment, vault and file
parts of this check are skipped: without them the audit cannot tell what a
deployment still needs.

Limits:

- A deleted session leaves no trace, so "no session" means "no surviving session".
- The API has no last-used field for agents or environments. "Last activity"
  is the most recent surviving session's `updated_at`, and is empty when there
  is none. For a session it is the session's own `updated_at`.
- A file counts as referenced only through a session's or a deployment's
  `resources`, or as a surviving session's output. A file used
  another way (for example in a Messages API request) is reported as unused.
- Whether an unused environment costs anything was not verified.

## 8. Unlabelled and expired

For non-archived agents, environments, sessions, vaults and memory stores:

- **Unlabelled**: `metadata` is empty.
- **Expired**: `metadata.expires` is an ISO date earlier than today. This key
  is a convention from [prevention.md](prevention.md), not an API feature:
  nothing expires by itself. The whole value must be an ISO date
  (`2027-01-31`) or an ISO timestamp; anything else is ignored.

Files have no `metadata` and are not part of this check.

## Spend

The sum of `usage.list_cost.amount` over every surviving session, per currency.
The amount is a string in cents. It is list price, it excludes deleted
sessions, and it is not an invoice.

## Proposals

Proposals are built only from these findings, and only for resources in scope
(`--prefix`, or `--propose-all`):

| Action | From |
|--------|------|
| Archive sessions | Checks 4 and 5. Orphaned sessions only when `idle` or `terminated` |
| Archive agents | Check 7, agents with no session that are not subagents and have no deployment |
| Archive environments | Check 7, environments with no session and no deployment |
| Delete files | Check 7, files nothing references |

A session matches a prefix through its `title` or its agent's name, because
most sessions have no title. An empty prefix is rejected, because it would
match everything. Never proposed: vaults, skills, memory stores,
deployments, duplicates that still have sessions, and environments whose
sessions are all closed.

## Limits of the whole audit

- A deleted session leaves no trace, so "no sessions" means "no surviving sessions".
- The API has no last-used field for agents or environments; the audit uses the
  most recent session's `updated_at`.
- File contents cannot be compared: duplicates are detected by name, size and type only.
- The audit sees only what the API key can reach (its workspace and organization).
- Webhooks are not listed.
- Deployments and memory stores are counted but have no checks of their own. A
  non-archived deployment's agent, environment, files and vaults count as in use.
- Not verified: whether idle sessions or unused environments incur any cost;
  the behavior of the `workspace_id` list filter; what happens to sessions when
  their environment is deleted.
