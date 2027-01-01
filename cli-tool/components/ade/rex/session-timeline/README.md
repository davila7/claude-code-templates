# Session Timeline

A [Rex](https://www.superlogical.com/rex) block that shows a Claude Code session as a timeline: your prompts, each tool call with its file or command, edits with lines added and removed, subagents, replies and failed tool results. It follows the newest session and updates as it grows.

```bash
npx claude-code-templates@latest --ade rex/session-timeline
```

Run it in a Rex terminal and the block opens beside it. To open it again: Shift+Cmd+P in Rex, "Open Session Timeline", or `rex block new com.aitmpl.session-timeline.timeline`.

Needs **Rex Server 1.1 or later** on macOS or Linux (the boards call `sh`, `find`, `curl`, `git` or `gh`). Lua blocks are only in the preview channel until 1.1 ships, so select the preview channel in your package manager or client.

```
Timeline  claude-code-templates · feat/ade-methods · 42 min

15:46   Grep       session\(
15:49   Edit       ~/src/middleware.ts                               +5 −2
15:50   Bash       npm test ✗
15:53 ◆ Task       code-reviewer  Review the middleware
16:21 › "ahora agrega rate limiting"
16:24   Write      ~/src/rate.ts                                     +3 −0
```

## How it works

It reads the newest transcripts under `~/.claude/projects` (or `$CLAUDE_CONFIG_DIR/projects`), the last `maxBytes` of the one it shows, every `refreshSeconds` when the file grew. Subagent turns (sidechains) are left out; the subagent call itself shows as ◆.

## Keys

| Key | Action |
| --- | --- |
| `j` / `k`, arrows | Move (the board follows new steps while you are on the last one) |
| `[` / `]` | Previous or next prompt |
| `enter` | Show the selected step in full below the list |
| `s` | Show the next of the 10 newest sessions (pins it) |
| `S` | Follow the newest session again |
| `G` | Last step |
| `g` | Reread now |

## Methods for agents

Read-only methods, listed by `rex api list` as `com.aitmpl.session-timeline.*`, which Claude Code calls through Rex's agent skill (`rex block call -b <block> <method> '{}'`). The methods only read what the board already shows; starting an agent or changing anything stays a key a person presses.

| Method | Returns |
| --- | --- |
| `timeline` | The last 100 steps with kind, time, tool, file or command, lines changed and failures |
| `sessions` | The 10 newest transcripts and which one the board shows |

## Settings

In the `rex.plugin` line in `init.lua`; run `rex config reload` after a change.

| Setting | Default |  |
| --- | --- | --- |
| `refreshSeconds` | `3` | How often it checks the transcript |
| `maxBytes` | `2097152` | How much of the transcript's end it reads |
| `projectsDir` | `~/.claude/projects` | Where the transcripts are |

The `timeline` method returns Bash commands as they were run, so a token typed inline in a command shows up there. Transcript fields are not a public format and can change between Claude Code releases.

## What it installs

`--ade rex/session-timeline` writes this folder to Rex's config folder (`~/.config/rex/session-timeline/`, or under `$XDG_CONFIG_HOME/rex`, `%AppData%\rex`, the folder of `REX_CONFIG`) and adds one line to `init.lua`:

```lua
if rex.plugin then rex.plugin { name = "session-timeline", module = "session-timeline", settings = { refreshSeconds = 3 } } end
```

Then it runs `rex config reload`. To remove it, delete that line and the folder.
