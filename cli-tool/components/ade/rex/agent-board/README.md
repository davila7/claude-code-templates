# Agent Board

A [Rex](https://www.superlogical.com/rex) block that shows every coding agent in the session that reports its status, with the ones waiting on you first. From the board you can jump to an agent, approve its permission prompt or send it a reply.

```bash
npx claude-code-templates@latest --ade rex/agent-board
rex block new com.aitmpl.agent-board.board
```

Needs **Rex Server 1.1 or later**. Lua blocks are only in the preview channel until 1.1 ships, so select the preview channel in your package manager or client.

## What it shows

One row per status a terminal in the session reports via [Program Status](https://www.superlogical.com/rex/docs/build/program-status) (OSC 7501), sorted blocked, error, working, done, idle:

```
Agents  2 blocked   1 working   1 done

! claude     infra          blocked   Which region, us-east-1 or eu-west-1?        5s
! claude     api            blocked   Allow Bash(git push origin feat/ade-rex)?    5s
* codex      web            working   Running 214 tests in dashboard/              5s
+ claude     docs           done      Wrote docs-site/ade/rex.mdx                  5s
```

Claude Code reports its status once Rex's agent skill is set up (`rex skill setup`). Any other program that writes OSC 7501 shows up the same way. The board refreshes on every status change and every two seconds.

## Keys

| Key | Action |
| --- | --- |
| `j` / `k`, arrows | Move |
| `enter` | Focus the agent's terminal |
| `a` | Approve: press Enter in the agent's terminal. Only for a `permission` prompt, which takes its highlighted (default) choice. The board checks the prompt again first and does nothing if it changed |
| `r` | Type a reply and send it to the agent's terminal, followed by Enter. Never for a permission prompt, and nothing is sent if the agent changed to one or stopped reporting while you typed |
| `g` | Refresh now |

## What it installs

`--ade rex/agent-board` writes this folder to `~/.config/rex/agent-board/` (or `$XDG_CONFIG_HOME/rex`, `%AppData%\rex`, the folder of `REX_CONFIG`) and adds one line to `init.lua`:

```lua
if rex.plugin then rex.plugin { name = "agent-board", module = "agent-board" } end
```

Then it runs `rex config reload`. To remove it, delete that line and the folder.

The board only reads the blocks of its own session and writes only to a terminal when you press `a` or `r`.
