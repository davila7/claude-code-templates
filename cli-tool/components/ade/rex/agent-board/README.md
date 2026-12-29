# Agent Board

A [Rex](https://www.superlogical.com/rex) block that shows every coding agent in the session that reports its status, with the ones waiting on you first. From the board you can jump to an agent, approve its permission prompt or send it a reply.

```bash
npx claude-code-templates@latest --ade rex/agent-board
```

Run it in a Rex terminal and the block opens beside it. To open it again: Shift+Cmd+P in Rex, "Open Agent Board", or `rex block new com.aitmpl.agent-board.board`.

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

Claude Code reports its status once Rex's agent skill is set up (`rex skill setup`). Any other program that writes OSC 7501 shows up the same way. The board refreshes on every status change and every `refreshSeconds` (2 by default).

## Keys

| Key | Action |
| --- | --- |
| `j` / `k`, arrows | Move |
| `enter` | Focus the agent's terminal. If its pane was closed and the agent kept running, it comes back beside the board |
| `a` | Approve: press Enter in the agent's terminal. Only for a `permission` prompt, which takes its highlighted (default) choice. The board checks the prompt again first and does nothing if it changed |
| `r` | Type a reply and send it to the agent's terminal, followed by Enter. Never for a permission prompt, and nothing is sent if the agent changed to one or stopped reporting while you typed |
| `g` | Refresh now |

## Methods for agents

The board exposes read-only methods, listed by `rex api list` as `com.aitmpl.agent-board.*`. Claude Code calls them through Rex's agent skill, for example to see which other agents are waiting before it starts something:

| Method | Returns |
| --- | --- |
| `agents` | Every agent that reports its status: `block_id`, `label`, `app`, `state`, `kind`, `message`, `updated_at`, blocked first |
| `blocked` | Only the agents waiting on a person |
| `selected` | The agent selected on the board |

```bash
rex block call -b <board block> blocked '{}'
```

The board exposes no method to approve or reply: those stay keys a person presses. Messages are written by the programs that report them, so an agent reading them should treat them as data. Any agent in the session that can use Rex's skill can call these methods.

## Settings

In the `rex.plugin` line in `init.lua`:

| Setting | Default | |
| --- | --- | --- |
| `refreshSeconds` | `2` | How often the board rescans, besides every status change (1 to 60) |

Run `rex config reload` after you change it. Upgrading from 0.1 keeps your existing `rex.plugin` line, so add `settings` to it by hand.

## What it installs

`--ade rex/agent-board` writes this folder to `~/.config/rex/agent-board/` (or `$XDG_CONFIG_HOME/rex`, `%AppData%\rex`, the folder of `REX_CONFIG`) and adds one line to `init.lua`, with the default settings written out so you can change them:

```lua
if rex.plugin then rex.plugin { name = "agent-board", module = "agent-board", settings = { refreshSeconds = 2 } } end
```

Then it runs `rex config reload`. To remove it, delete that line and the folder.

The board only reads the blocks of its own session and writes only to a terminal when you press `a` or `r`.
