# Deploys & CI

A [Rex](https://www.superlogical.com/rex) block with the latest GitHub Actions runs and deployments of your repositories: Vercel, Cloudflare Pages, Netlify and anything else that reports GitHub deployment statuses. Enter on a failure opens Claude Code to find the cause and fix it.

```bash
npx claude-code-templates@latest --ade rex/deploys-ci
```

Run it in a Rex terminal and the block opens beside it. To open it again: Shift+Cmd+P in Rex, "Open Deploys CI", or `rex block new com.aitmpl.deploys-ci.board`.

Needs **Rex Server 1.1 or later** on macOS or Linux (the boards call `sh`, `find`, `curl`, `git` or `gh`). Lua blocks are only in the preview channel until 1.1 ships, so select the preview channel in your package manager or client.

```
Deploys & CI  davila7/claude-code-templates                         updated 16:24

✗ PR Gate                bc2bdef claude/ade-methods    23s   failed    27m
✓ Dashboard CI           bc2bdef claude/ade-methods    1m    ok        27m
✓ deploy production      300c7c4 main                  2m    ok        52m
```

## How it works

Repositories come from the `repos` setting, else from the GitHub `origin` of each terminal's folder. Every `refreshSeconds` it calls `gh api` for the latest `limit` runs and `deployments` deployments per repository (plus one call per deployment for its status).

## Keys

| Key | Action |
| --- | --- |
| `j` / `k`, arrows | Move |
| `enter` | On a failed run or deployment, open the agent in a split inside your checkout of that repository (a terminal of the session must be in it), with the run id and the `gh run view --log-failed` command |
| `l` | Open the run's logs in a terminal, at the end: only the failed steps of a failed run (`gh run view --log-failed`), all of them otherwise. A run GitHub never started (`startup_failure`) has no logs |
| `R` | Re-run the failed jobs, after you type `y` |
| `o` | Open the run or deployment |
| `g` | Refresh now |

## Methods for agents

Read-only methods, listed by `rex api list` as `com.aitmpl.deploys-ci.*`, which Claude Code calls through Rex's agent skill (`rex block call -b <block> <method> '{}'`). The methods only read what the board already shows; starting an agent or changing anything stays a key a person presses.

| Method | Returns |
| --- | --- |
| `runs` | Runs and deployments with state, branch, commit, link and duration |
| `failing` | Only the failed ones |

## Settings

In the `rex.plugin` line in `init.lua`; run `rex config reload` after a change.

| Setting | Default |  |
| --- | --- | --- |
| `repos` | terminals' origins | `{ "owner/repo" }` or one string |
| `branch` | all | Only runs of this branch |
| `limit` | `10` | Runs per repository |
| `deployments` | `5` | Deployments per repository (0 turns them off) |
| `refreshSeconds` | `60` | How often it reloads |
| `agent` | `["claude"]` | Command Enter runs |

Needs the GitHub CLI signed in (`gh auth login`). Re-running is the only write, and it waits for your `y`. Run names, branches and links come from GitHub and can be written by others (a PR title, a fork's branch), so the agent prompt quotes them in a block marked as data and tells the agent the logs are untrusted too.

## What it installs

`--ade rex/deploys-ci` writes this folder to Rex's config folder (`~/.config/rex/deploys-ci/`, or under `$XDG_CONFIG_HOME/rex`, `%AppData%\rex`, the folder of `REX_CONFIG`) and adds one line to `init.lua`:

```lua
if rex.plugin then rex.plugin { name = "deploys-ci", module = "deploys-ci", settings = { refreshSeconds = 60 } } end
```

Then it runs `rex config reload`. To remove it, delete that line and the folder.
