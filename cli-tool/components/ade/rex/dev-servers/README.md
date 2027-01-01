# Dev Servers

A [Rex](https://www.superlogical.com/rex) block with the TCP ports that programs in the session's terminals listen on (vite, astro, next, wrangler...), and whether each answers HTTP. Jump to the terminal, open it in the browser, or add a Rex tunnel to reach it from another device.

```bash
npx claude-code-templates@latest --ade rex/dev-servers
```

Run it in a Rex terminal and the block opens beside it. To open it again: Shift+Cmd+P in Rex, "Open Dev Servers", or `rex block new com.aitmpl.dev-servers.servers`.

Needs **Rex Server 1.1 or later** on macOS or Linux (the boards call `sh`, `find`, `curl`, `git` or `gh`). Lua blocks are only in the preview channel until 1.1 ships, so select the preview channel in your package manager or client.

```
Dev servers  2 listening

:4321   node             200 12ms    web            astro-site
:8787   workerd          502 40ms    api            worker
```

## How it works

It asks each terminal for its listening ports (Rex's `ports` method, updated on `ports_changed`) and sends `GET /` to `127.0.0.1:<port>` (or `[::1]` for servers bound only there) with `curl` (2 s timeout, first 20 ports) every `refreshSeconds`. Servers in terminals on another host are listed, but not checked, opened or tunnelled from here.

## Keys

| Key | Action |
| --- | --- |
| `j` / `k`, arrows | Move |
| `enter` | Focus the terminal that runs the server |
| `o` | Open `http://localhost:<port>` in the browser of the machine the server runs on |
| `f` | Add a Rex dial tunnel to the port (like `ssh -L`) next to the board, for the Rex client on another device to forward. Close the tunnel block to stop |
| `g` | Refresh now |

## Methods for agents

Read-only methods, listed by `rex api list` as `com.aitmpl.dev-servers.*`, which Claude Code calls through Rex's agent skill (`rex block call -b <block> <method> '{}'`). The methods only read what the board already shows; starting an agent or changing anything stays a key a person presses.

| Method | Returns |
| --- | --- |
| `servers` | Ports with process, folder, terminal, HTTP status and response time |

## Settings

In the `rex.plugin` line in `init.lua`; run `rex config reload` after a change.

| Setting | Default |  |
| --- | --- | --- |
| `httpCheck` | `true` | Send `GET /` to each local port |
| `refreshSeconds` | `5` | How often it rescans |

The tunnel is Rex's own `com.superlogical.tunnel.dial` block. Whether a client forwards it on its own depends on the client: on the iPhone app, the Forward Port command does the same for any port.

## What it installs

`--ade rex/dev-servers` writes this folder to Rex's config folder (`~/.config/rex/dev-servers/`, or under `$XDG_CONFIG_HOME/rex`, `%AppData%\rex`, the folder of `REX_CONFIG`) and adds one line to `init.lua`:

```lua
if rex.plugin then rex.plugin { name = "dev-servers", module = "dev-servers", settings = { httpCheck = true, refreshSeconds = 5 } } end
```

Then it runs `rex config reload`. To remove it, delete that line and the folder.
