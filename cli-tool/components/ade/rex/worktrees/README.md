# Worktrees

A [Rex](https://www.superlogical.com/rex) block with the git worktrees of a repository: branch, uncommitted changes, commits ahead/behind and the open pull request. Enter opens Claude Code in a split inside that worktree, so each agent gets its own checkout.

```bash
npx claude-code-templates@latest --ade rex/worktrees
```

Run it in a Rex terminal and the block opens beside it. To open it again: Shift+Cmd+P in Rex, "Open Worktrees", or `rex block new com.aitmpl.worktrees.list`.

Needs **Rex Server 1.1 or later** on macOS or Linux (the boards call `sh`, `find`, `curl`, `git` or `gh`). Lua blocks are only in the preview channel until 1.1 ships, so select the preview channel in your package manager or client.

```
Worktrees  claude-code-templates

main                       ✓ clean     ↑0 ↓3                    ~/src/claude-code-templates
feat/ade-methods           ● 4 files   ↑2 ↓0     PR #2250 draft ~/src/claude-code-templates.worktrees/feat-ade-methods
```

## How it works

The repository is the block's `dir` option (`rex block new com.aitmpl.worktrees.list '{"dir":"~/src/app"}'`), else the `repoDir` setting, else the folder of the first terminal in the session that is inside a git repository. It runs `git worktree list`, `git status` per worktree and one `gh api .../pulls` call (skipped with `showPullRequests = false`); only PRs whose branch lives in this repository count, so a fork's `main` never attaches to yours.

## Keys

| Key | Action |
| --- | --- |
| `j` / `k`, arrows | Move |
| `enter` | Open the agent in a split inside the worktree |
| `s` | Open a shell there |
| `n` | Create a worktree for a new branch from the current HEAD, in `<repo>.worktrees/<branch>` |
| `p` | Open the branch's pull request |
| `g` | Refresh now |

## Methods for agents

Read-only methods, listed by `rex api list` as `com.aitmpl.worktrees.*`, which Claude Code calls through Rex's agent skill (`rex block call -b <block> <method> '{}'`). The methods only read what the board already shows; starting an agent or changing anything stays a key a person presses.

| Method | Returns |
| --- | --- |
| `worktrees` | Worktrees with path, branch, changed files, ahead/behind and pull request |
| `selected` | The selected worktree |

## Settings

In the `rex.plugin` line in `init.lua`; run `rex config reload` after a change.

| Setting | Default |  |
| --- | --- | --- |
| `agent` | `["claude"]` | Command Enter runs |
| `repoDir` | none | Repository to show |
| `worktreesDir` | `<repo>.worktrees` | Where `n` creates worktrees |
| `showPullRequests` | `true` | Look up open PRs with `gh` |
| `refreshSeconds` | `15` | How often it rescans |

`n` validates the branch name with `git check-ref-format` before it runs `git worktree add`. Removing a worktree stays a git command you type.

## What it installs

`--ade rex/worktrees` writes this folder to Rex's config folder (`~/.config/rex/worktrees/`, or under `$XDG_CONFIG_HOME/rex`, `%AppData%\rex`, the folder of `REX_CONFIG`) and adds one line to `init.lua`:

```lua
if rex.plugin then rex.plugin { name = "worktrees", module = "worktrees", settings = { agent = { "claude" }, refreshSeconds = 15 } } end
```

Then it runs `rex config reload`. To remove it, delete that line and the folder.
