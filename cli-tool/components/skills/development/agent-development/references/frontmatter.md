# Subagent frontmatter

Checked against the Claude Code subagents docs (code.claude.com/docs/en/sub-agents) in December 2026. Only `name` and `description` are required. Field names are case-sensitive and unknown fields are ignored without an error.

| Field | Required | Values and notes |
|---|---|---|
| `name` | Yes | Unique id, up to 256 characters, no leading `-`, no `:` (docs). Lowercase letters, digits and hyphens are the safe choice; `validate-agent.sh` warns on anything else. |
| `description` | Yes | When Claude should delegate to this subagent. |
| `tools` | No | Comma-separated string or YAML list. Omitted: inherits the tools available to subagents. |
| `disallowedTools` | No | Same format; removed from the inherited or listed set. Add `Agent` to stop it from spawning its own subagents. |
| `model` | No | `inherit`, `sonnet`, `opus`, `haiku`, `fable` or a full model id. |
| `effort` | No | `low`, `medium`, `high`, `xhigh`, `max` (depends on the model). |
| `permissionMode` | No | `default` (alias `manual`), `acceptEdits`, `auto`, `dontAsk`, `bypassPermissions`, `plan`. Ignored in plugin subagents. |
| `skills` | No | Skills whose full content is preloaded at startup. Controls preloading, not access. |
| `memory` | No | `user`, `project` or `local`. |
| `hooks` | No | Hooks scoped to this subagent. Ignored in plugin subagents. |
| `mcpServers` | No | Names of configured servers or inline definitions. Ignored in plugin subagents. |
| `maxTurns` | No | Maximum agentic turns before it stops. |
| `background` | No | `true` keeps it in the background even when Claude asks to wait. |
| `isolation` | No | `worktree` runs it in a temporary git worktree; `remote` runs it in a cloud session. |
| `autoCompactWindow` | No | Integer, 100000 or more: compact its context at that size (Claude Code 2.1.296+). |
| `color` | No | `red`, `blue`, `green`, `yellow`, `purple`, `orange`, `pink`, `cyan`. |
| `omitClaudeMd` | No | `true` skips user, project and local CLAUDE.md files. |
| `initialPrompt` | No | First turn submitted automatically when it runs as the session agent (`claude --agent`). |

## Locations, highest priority first

1. Managed settings (organization)
2. `--agents` CLI flag (current session)
3. `.claude/agents/` (project)
4. `~/.claude/agents/` (user)
5. A plugin's `agents/` directory

## Invocation

- In words: "use the migration-auditor subagent on this repo".
- @-mention: `@agent-<name>`.
- As the whole session: `claude --agent <name>`, or `"agent": "<name>"` in `.claude/settings.json`.

Subagents can spawn their own subagents, up to three levels below the main conversation by default (`CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH`).

## The skill side

A skill can also run isolated: `context: fork` plus `agent: <type>` in the SKILL.md frontmatter starts a subagent of that type with the skill's body as its task. It does not see the conversation, so the body must be a complete, concrete task. Use it when you want isolation for one task without maintaining a separate agent file.
