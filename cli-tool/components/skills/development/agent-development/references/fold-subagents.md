# Folding subagents into the main loop

Based on Anthropic's "Building agents: When to fold subagents into your main agent loop" (Diane Sarkis, 2026-10-22): https://claude.com/blog/building-agents-when-to-fold-subagents-into-your-main-agent-loop. The figures below (about 2x faster, more than 80% shorter system prompt, 30-50 tools, 10 golden examples, the delivery-date example) are the article's. The article is written for agents built on the Claude Platform; the same reasoning applies to a Claude Code project with a pile of `.claude/agents/` files.

## Why fewer subagents now

- Since Opus 4.5, models hold far more in one loop. A single agent with skills often beat both "one big prompt" and "a team of subagents" on quality, at lower cost and latency. One customer measured about 2x faster runs after consolidating.
- A subagent sees only its brief. The main loop sees only its summary. Each handoff drops detail, and two specialists working on the same problem cannot see each other's reasoning.
- Newer models narrate progress and check their own work, so harness pieces that did that for them (reviewer agents, progress agents) are often redundant. Claude Code cut its own system prompt by more than 80% for its newest models.

## Keep a subagent only when

1. One loop shows measurable degradation from context bloat (it reads far more than it needs to keep).
2. Tasks run in parallel and each needs a fresh context that can be thrown away.
3. One loop struggles to pick the right tool, or instructions conflict inside one system prompt. Tool choice tends to get worse beyond 30-50 tool definitions; load tools on demand (tool search) before reaching for a subagent.

In Claude Code, add: it must run with different tools, permissions, model or isolation than the main session, or as its own session (`claude --agent`).

Hand the conversation fully to a subagent only when it has to talk to the user directly.

## Where each piece of a subagent goes

| In the subagent today | After folding |
|---|---|
| Procedure, ordering, domain rules in its prompt | A skill, loaded only when the task needs it |
| API calls, data reads, validation, approval gates | Tools (MCP or scripts), grouped by user intent |
| Its persona line ("You are an expert...") | Delete it |
| Tool restrictions or a different model | Keep the subagent, or a skill with `context: fork` on an existing agent type |

## Migration order

1. **Merge specialists that are tightly coupled**: ones that chain on each other's output, touch the same data or are usually called together.
2. **Call the remaining subagents as tools** from the main loop instead of routing to them, so the main loop keeps the conversation.
3. **Fold one at a time** into skills and tools, and compare after each.

## The eval

- Start with 5-10 real tasks with known good answers (Anthropic says 10 golden examples are enough to start), plus a rubric for the final answer.
- While a router exists, track whether it picked the right agent. After folding, track whether the right skill or tool was loaded.
- Run each task at least twice per version. In Anthropic's support-agent example, a fold broke a delivery-date check that failed in only one of two runs.
- Compare task by task, not only the total score. Keep the subagent only if the folded version is worse.

## Example: three agents become one skill

Before, `.claude/agents/` held:

- `api-designer.md`: "You are an API design expert", all tools, writes OpenAPI.
- `api-reviewer.md`: reviews what `api-designer` wrote, all tools.
- `api-docs-writer.md`: writes docs from the same OpenAPI file.

All three read the same file, chain on each other's output and use the main session's tools. None meets a keep condition. After:

```
.claude/skills/api-design/
├── SKILL.md            # when to use it, the design steps, the review checklist, the docs step
└── references/
    └── conventions.md  # naming, pagination, error format
```

The main session designs, checks its own work against the checklist and writes the docs with the whole history in view. If the review must stay read-only and independent, keep only `api-reviewer` as a subagent with `tools: Read, Grep, Glob` and say so in its description.
