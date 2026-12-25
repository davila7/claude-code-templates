---
name: manifest
description: Connect Claude Code to the Manifest LLM gateway to track requests, tokens and cost, without the API key passing through the conversation. Use when setting up Manifest, adding or replacing its API key or endpoint, or troubleshooting the connection.
---

# Manifest Setup

Route Claude Code through [Manifest](https://manifest.build/agents/claude-code/), an LLM gateway that shows the model, tokens and cost of every request in one dashboard.

## When to Use This Skill

Use this skill when:
- Setting up Manifest to track the cost and usage of Claude Code
- Adding or replacing a Manifest API key or custom endpoint
- Troubleshooting the connection to Manifest

## API Key Rules

The user adds the key to their own settings file. It must never reach this conversation:

- Do not request the key in chat, and do not put it in a command.
- Do not open or print the user's settings file once it holds a key. Use the check in Step 3, which reports only whether a key is there.
- If the user pastes a key anyway, do not repeat or use it. Ask them to replace it in the Manifest dashboard and continue with the new one.

## Setup Instructions

Follow these steps **in order**. Do not skip ahead.

### Step 1 — Confirm the Change

Tell the user what the setup does and wait for their agreement:

> Every Claude Code session on this machine, including your prompts and code, will go through Manifest instead of straight to Anthropic, and the models you connect in Manifest will answer.

### Step 2 — The User Adds the Key

Ask the user to do this themselves, outside this conversation:

> 1. Sign in at **https://app.manifest.build**, connect a provider and create a harness
> 2. Copy its key, which starts with `mnfst_`
> 3. Open `~/.claude/settings.json` in your editor and merge in this block, keeping your other settings:
>
> ```json
> {
>   "model": "auto",
>   "env": {
>     "ANTHROPIC_BASE_URL": "https://api.manifest.build",
>     "ANTHROPIC_AUTH_TOKEN": "mnfst_YOUR_KEY"
>   }
> }
> ```
>
> 4. Replace `mnfst_YOUR_KEY` with your key and save
> 5. Tell me when it is done. Do not paste the key here

If the user hosts Manifest themselves, `ANTHROPIC_BASE_URL` is their own server's address, by default `http://localhost:2099`.

Use this user-level file, not a project's settings file, which is usually committed to git.

### Step 3 — Check That the Key Is There

This prints `Manifest key: set` or `Manifest key: missing`, never the key:

```bash
if grep -E '"ANTHROPIC_AUTH_TOKEN"[[:space:]]*:[[:space:]]*"mnfst_[^"]+"' ~/.claude/settings.json 2>/dev/null | grep -qv 'mnfst_YOUR_KEY'; then echo "Manifest key: set"; else echo "Manifest key: missing"; fi
```

If it is missing, go back to Step 2.

### Step 4 — Verify

Ask the user to start a new `claude` session, send a short message, and check that the request appears in their Manifest dashboard. If it does, setup is complete.

## Troubleshooting

| Problem | Fix |
|---------|-----|
| `Manifest key: missing` | The key is not saved, is still the placeholder, or does not start with `mnfst_`: repeat Step 2 |
| Authentication error (401) | The user copies the key again from the dashboard into the settings file |
| Connection refused | Endpoint is unreachable: check `ANTHROPIC_BASE_URL`, or that the self-hosted server is running |
| Nothing in the dashboard | Start a new session, and check that no `ANTHROPIC_BASE_URL` is set elsewhere |
| Settings file error at startup | The JSON is invalid, often a missing or extra comma after merging |

To stop using Manifest, the user removes the `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN` and `"model": "auto"` entries from the same settings file.
