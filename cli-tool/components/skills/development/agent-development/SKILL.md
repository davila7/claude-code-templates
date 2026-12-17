---
name: agent-development
description: Use when someone asks to create, add or write a Claude Code agent or subagent (.claude/agents/, ~/.claude/agents/ or a plugin's agents/), to split work into specialist agents, to review or trim an existing set of agents, or asks how agent files work (frontmatter, tools, model, color, system prompt, description, triggering). Invoke it before writing any agent file - it first decides whether the job should be a skill, a tool or a subagent, and only then writes the file.
metadata:
  version: 0.2.0
---

# Agent Development for Claude Code

Most requests for "an agent" are better served by a skill. Since Opus 4.5, one agent loop that loads skills and tools on demand usually beats a team of specialist subagents on quality, cost and latency (Anthropic, "Building agents: When to fold subagents into your main agent loop", 2026-10-22). A subagent starts with no memory of the conversation, hands back a summary instead of its full context, and adds a round trip. Pay that price only when it buys something.

So this skill works in two steps: **decide**, then **write**. Never skip the decision, even when the user literally says "create an agent".

## Step 1: Decide what to build

Answer these in order. Stop at the first yes.

1. **Does it need a subagent?** Only if at least one of these is true and you can say which:
   - **Context bloat**: the work reads far more than it returns (sweeping a large codebase, long logs, many web pages) and only the conclusion matters to the main conversation.
   - **Parallel work**: several independent tasks can run at once, each with a fresh context that is thrown away afterwards.
   - **Different limits**: it must run with different tools, permissions, model or effort than the main session (a read-only reviewer, a cheap model for bulk triage, `isolation: worktree`), or its instructions would conflict with the main system prompt.
   - **Its own session**: it is meant to run as the whole session with `claude --agent <name>`.

   → If the only reason is context bloat or parallel work and an existing agent type (`Explore`, `general-purpose`) can do it, a **skill with `context: fork`** is enough. If it needs its own tools, permissions, model, effort or session, write a **subagent** file.
   If it also carries a procedure or checklist, put that in a skill: list it under the subagent's `skills:` to preload it there, and the main session can still invoke the same skill on its own.
2. **Is it know-how, a procedure or a checklist?** ("review like our team does", "follow our API conventions", "an expert in X") → **skill**. A persona with the same tools as the main session is a skill with extra latency.
3. **Is it an action or a data read?** (call an API, query a DB, validate an order) → **tool** (an MCP server or a script the skill calls), not an agent.
4. **None of the above** → skill. If the user insists on a subagent, write it, and say in one line what it costs them for nothing: no memory of the conversation, a summary instead of full context, an extra round trip.

Then tell the user the decision and the reason in one sentence before writing anything, for example: "This is a skill, not a subagent: it is a review procedure, and the main session already has the tools it needs."

### Red flags: these are skills (or nothing)

- **One agent per team or layer**: `frontend-agent`, `backend-agent`, `db-agent`. Anthropic calls this the org-chart anti-pattern (Conway's law). Handoffs between them lose context like a game of telephone.
- **Specialists that chain**: agent B always runs on agent A's output, or both touch the same files. Merge them first.
- **"You are a world-class X expert"** and nothing else: no tool limit, no different model, no isolation.
- **Agents that only route** to other agents. The main loop already routes.

### Options and when each fits

| Build | Fits when | Where it lives |
|---|---|---|
| Skill | Procedure, conventions, domain knowledge; runs in the main conversation with full context | `.claude/skills/<name>/SKILL.md` |
| Skill with `context: fork` | A concrete, self-contained task you want isolated, run by an existing agent type (`Explore`, `Plan`, `general-purpose`) | Same, plus `context: fork` and `agent:` in its frontmatter |
| Tool (MCP or script) | Actions, live data, validation, approval gates; group tools by user intent, not one per API endpoint | `.mcp.json` or `scripts/` inside a skill |
| Subagent | One of the four reasons in step 1, question 1 | `.claude/agents/<name>.md` |
| Subagent with `skills:` | A restricted or isolated agent that should start with some skills preloaded | Same, with a `skills:` list |

To write a skill, use the `skill-creator` skill if it is installed; otherwise keep the SKILL.md under 500 lines, put the trigger ("Use when... Invoke it before...") first in the description, and move long reference material into files the SKILL.md links to.

## Step 2: Write the subagent

Only when step 1 ended at a subagent.

### File and location

A Markdown file with YAML frontmatter; the body is the subagent's system prompt. Priority when names collide (highest first): managed settings, `--agents` CLI flag, `.claude/agents/` (project), `~/.claude/agents/` (user), a plugin's `agents/`.

### Frontmatter

Only `name` and `description` are required. Unknown fields are ignored without an error, so spell them exactly. Full table: `references/frontmatter.md`.

```markdown
---
name: migration-auditor
description: Use for a read-only audit of database migrations in a large repo when only the list of risky migrations matters. Reads every file under migrations/ and returns at most 10 findings.
tools: Read, Grep, Glob
model: inherit
---
```

The fields that matter most:

- `description`: when to delegate. Lead with the situation, name what it returns, and say when NOT to use it if it overlaps with the main session.
- `tools` / `disallowedTools`: give the least it needs. A subagent with every tool and the default model is usually a skill.
- `model` (`inherit`, `sonnet`, `opus`, `haiku`, `fable` or a full model id) and `effort`: change them only when that is the point of the subagent.
- `permissionMode`, `isolation: worktree`, `maxTurns`, `background`, `skills`, `memory`, `hooks`, `mcpServers`, `color`: optional. `permissionMode`, `hooks` and `mcpServers` are ignored in plugin subagents.

### System prompt (the body)

The subagent sees only this prompt, its CLAUDE.md files and the delegation message: not the conversation. Write it as a task brief, not a persona:

1. **What it is for** in one or two sentences.
2. **How to work**: the steps, what to read first, what to skip.
3. **What to return**: the exact shape and a size limit. The main conversation pays for every token it hands back, and the summary is all the main loop sees.
4. **When to stop** and what to do when it cannot finish (return what it has and say what is missing).

Keep it short. Newer models check their own work and narrate progress without being told; drop "be thorough", "think step by step" and long lists of generic quality rules. More patterns: `references/system-prompt-design.md` (its persona lines and long templates are optional; these four parts come first). Example descriptions: `references/triggering-examples.md`.

## Step 3: Test it, and compare against no subagent

1. **Trigger**: ask for the task in two or three phrasings and check the main session delegates (or, for a skill, invokes it). Then ask for something close but out of scope and check it does not.
2. **Result**: run a real task and check the returned summary is enough for the main session to act on without re-reading the files.
3. **Against the folded version**: run the same 5-10 tasks with the subagent and with the same instructions as a skill in the main session. Run each task at least twice; one bad run in two is common. Keep the subagent only if the skill version scores worse on the final answer, or is clearly slower or more expensive.

`scripts/validate-agent.sh <file>` checks the frontmatter and prompt length.

## Trimming an existing set of agents

When a project already has many agents (or the user asks to "clean up" `.claude/agents/`):

1. List them with one line each: what it does, which tools, which model, which agents feed it or read its output.
2. Mark every agent that fails step 1 above. Agents that chain or touch the same data go first.
3. Fold one at a time: its procedure becomes a skill, its API calls become tools, its file is removed. Rerun the same tasks after each fold and compare task by task, not just the total; a fold can break one check that used to pass.
4. Keep the ones that still score better as subagents, and write down why in their description.

Detailed migration steps and an example: `references/fold-subagents.md`.

## Files in this skill

- `references/frontmatter.md`: every frontmatter field with its allowed values.
- `references/fold-subagents.md`: the decision in detail and how to fold existing subagents into skills and tools.
- `references/system-prompt-design.md`: system prompt patterns by agent type.
- `references/triggering-examples.md`: description and `<example>` formats.
- `references/agent-creation-system-prompt.md`: a generation prompt for drafting an agent from a one-line request.
- `examples/complete-agent-examples.md`, `examples/agent-creation-prompt.md`: full agent files, for step 2 only. Their long persona prompts predate this version: trim them to the four parts above.
- `scripts/validate-agent.sh`: frontmatter and length checks.
