# Context Meter

A [Rex](https://www.superlogical.com/rex) block with every Claude Code session active on this machine: how full its context window is, how much of the prompt came from the prompt cache, the model, and the Rex terminal that runs it. Enter jumps to that terminal.

```bash
npx claude-code-templates@latest --ade rex/context-meter
```

Run it in a Rex terminal and the block opens beside it. To open it again: Shift+Cmd+P in Rex, "Open Context Meter", or `rex block new com.aitmpl.context-meter.meter`.

Needs **Rex Server 1.1 or later** on macOS or Linux (the boards call `sh`, `find`, `curl`, `git` or `gh`). Lua blocks are only in the preview channel until 1.1 ships, so select the preview channel in your package manager or client.

```
Context  2 active sessions

claude-code-templates · feat/ade  ████████░░  80%  159k/200k   cache  95%  opus-5-5     web     2m
docs                              ███░░░░░░░  31%  62k/200k    cache  65%  sonnet-5-6           10m
```

## How it works

It reads the transcripts Claude Code keeps under `~/.claude/projects` (or `$CLAUDE_CONFIG_DIR/projects`), only the last 512 KB of each file written in the last `activeHours`. The context is the latest model call's prompt (input, cache read and cache write tokens) plus its output; cache is the share of that prompt read from cache. A session matches a Rex terminal when the terminal's foreground program (`claude` or `node`) runs in the session's folder. Nothing is sent anywhere.

## Keys

| Key | Action |
| --- | --- |
| `j` / `k`, arrows | Move |
| `enter` | Focus the session's terminal. If its pane was closed, it comes back beside the meter |
| `c` | Type `/compact` in that terminal without pressing Enter: you send it. Refused when the match is a guess (several sessions in one folder, or no `claude` process) |
| `g` | Refresh now |

## Methods for agents

Read-only methods, listed by `rex api list` as `com.aitmpl.context-meter.*`, which Claude Code calls through Rex's agent skill (`rex block call -b <block> <method> '{}'`). The methods only read what the board already shows; starting an agent or changing anything stays a key a person presses.

| Method | Returns |
| --- | --- |
| `usage` | Every active session: project, folder, branch, model, tokens, window, percent, cache hit and terminal |
| `near_limit` | Only sessions at or above `warnPercent` |

## Settings

In the `rex.plugin` line in `init.lua`; run `rex config reload` after a change.

| Setting | Default |  |
| --- | --- | --- |
| `contextWindow` | `200000` | Tokens in a full window. A session past it is shown against 1M |
| `warnPercent` | `80` | Where the bar turns orange and `near_limit` starts |
| `activeHours` | `12` | Transcripts written within this many hours count as active |
| `refreshSeconds` | `5` | How often it rereads |
| `projectsDir` | `~/.claude/projects` | Where the transcripts are |

Transcript fields are not a public format and can change between Claude Code releases.

## What it installs

`--ade rex/context-meter` writes this folder to Rex's config folder (`~/.config/rex/context-meter/`, or under `$XDG_CONFIG_HOME/rex`, `%AppData%\rex`, the folder of `REX_CONFIG`) and adds one line to `init.lua`:

```lua
if rex.plugin then rex.plugin { name = "context-meter", module = "context-meter", settings = { contextWindow = 200000, warnPercent = 80, refreshSeconds = 5 } } end
```

Then it runs `rex config reload`. To remove it, delete that line and the folder.
