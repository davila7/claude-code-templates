---
name: manifest
description: Connect Claude Code to the Manifest LLM gateway to track requests, tokens and cost, without the API key passing through the conversation. Use when setting up Manifest, adding or replacing its API key or endpoint, or troubleshooting the connection.
---

# Manifest Setup

Route Claude Code through [Manifest](https://manifest.build/), an LLM gateway that shows the model, tokens and cost of every request in one dashboard.

## When to Use This Skill

Use this skill when:
- Setting up Manifest to track the cost and usage of Claude Code
- Adding or replacing a Manifest API key or custom endpoint
- Troubleshooting the connection to Manifest

## API Key Rules

The user adds the key to their own settings. It must never reach this conversation:

- Do not request the key in chat, and do not put it in a command.
- Leave the user's settings file and environment variables alone: do not open, search or print them. The check in Step 3 reports only whether a key is there.
- If the user pastes a key anyway, do not repeat or use it. Ask them to replace it in the Manifest dashboard and continue with the new one.

## Setup Instructions

Follow these steps **in order**. Do not skip ahead. If the user has already added the key and asks you to check it, start at Step 3.

### Step 1 — Confirm the Change

Tell the user what the setup does and wait for their agreement:

> Every Claude Code session on this machine, including your prompts and code, will go through Manifest instead of straight to Anthropic, and the models you connect in Manifest will answer.

### Step 2 — The User Adds the Key

If the user hosts Manifest themselves, first replace `https://app.manifest.build` in both places below with their own server's address, by default `http://localhost:2099`. The key must come from that server's own dashboard: a key from the cloud one does not work there.

Ask the user to do this themselves, outside this conversation:

> 1. Sign in at **https://app.manifest.build**, connect a provider and create a harness
> 2. Copy its key, which starts with `mnfst_`
> 3. Open your user-level `settings.json` for Claude Code in your editor ([where it is](https://code.claude.com/docs/en/settings)), or create it, and merge in this block, keeping your other settings:
>
> ```json
> {
>   "model": "auto",
>   "env": {
>     "ANTHROPIC_BASE_URL": "https://app.manifest.build",
>     "ANTHROPIC_AUTH_TOKEN": "mnfst_YOUR_KEY"
>   }
> }
> ```
>
> 4. Replace `mnfst_YOUR_KEY` with your key and save
> 5. Start a new `claude` session in this same folder and ask it to check the Manifest key. Do not paste the key there. A notice that the model `auto` isn't recognized is expected
>
> If that session keeps retrying, or ends with `Please run /login · API Error: 401`, do not log in: the key is wrong or still the placeholder. Copy it again from the dashboard into the settings file. Claude cannot answer in any session until this is fixed or the block is removed.

Use the user-level file, not a project's settings file, which is usually committed to git.

### Step 3 — Check That the Key Is There

In the new session, run this. It prints `Manifest key: set` or `Manifest key: missing`, never the key:

```bash
case "$ANTHROPIC_AUTH_TOKEN" in mnfst_YOUR_KEY) echo "Manifest key: missing" ;; mnfst_*) echo "Manifest key: set" ;; *) echo "Manifest key: missing" ;; esac
```

If it is missing, go back to Step 2.

### Step 4 — Verify

Ask the user to check that the request appears in their Manifest dashboard. If it does, setup is complete.

## Troubleshooting

| Problem | Fix |
|---------|-----|
| `Manifest key: missing` | The key is not saved, is still the placeholder, or does not start with `mnfst_`: repeat Step 2 |
| Authentication error (401) in the new session | The key is wrong, is still the placeholder, or comes from another Manifest server than `ANTHROPIC_BASE_URL`: the user copies it again from that server's dashboard into the settings file |
| Connection refused | Endpoint is unreachable: the user checks `ANTHROPIC_BASE_URL`, or that the self-hosted server is running |
| Nothing in the dashboard | The user starts a new session, and checks that the project's own settings files do not set another `ANTHROPIC_BASE_URL` |
| Settings file error at startup | The JSON is invalid, often a missing or extra comma after merging |

To stop using Manifest, the user removes the `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN` and `"model": "auto"` entries from the same settings file, then restarts every open `claude` session: a running one keeps sending to Manifest.
