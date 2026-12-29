# aitmpl Catalog

A [Rex](https://www.superlogical.com/rex) block to search the [aitmpl.com](https://www.aitmpl.com) catalog of Claude Code components (skills, agents, commands, MCPs, hooks, settings, mods, loops). Enter types the install command into a terminal of the session without running it, so you check the folder and press Enter yourself.

```bash
npx claude-code-templates@latest --ade rex/aitmpl-catalog
```

Run it in a Rex terminal and the block opens beside it. To open it again: Shift+Cmd+P in Rex, "Open aitmpl Catalog", or `rex block new com.aitmpl.aitmpl-catalog.search`.

Needs **Rex Server 1.1 or later** on macOS or Linux (the boards call `sh`, `find`, `curl`, `git` or `gh`). Lua blocks are only in the preview channel until 1.1 ships, so select the preview channel in your package manager or client.

```
aitmpl  / code review                                         all · 93 found

agent   development-tools/code-reviewer           Use this agent when you need to conduct...
cmd     utilities/code-review                     Comprehensive code quality review with...
skill   development/code-review-checklist         Comprehensive checklist for conducting...
```

## How it works

It downloads the public [Catalog API v1](https://www.aitmpl.com/developers/catalog-api) (`/api/v1/catalog.json`) with `curl` once a day into `~/.cache/rex-aitmpl-catalog/` and searches it locally. Results are ordered by text match (name, then category, then description), never by downloads. The block's `query` option starts it with a search (`rex block new com.aitmpl.aitmpl-catalog.search '{"query":"pdf"}'`).

## Keys

| Key | Action |
| --- | --- |
| `/` or `i` | Search |
| `tab` / `shift+tab` | Filter by type |
| `j` / `k`, arrows | Move |
| `enter` | Type `npx claude-code-templates@latest --<type> <path> --yes` into the target terminal (no Enter) and focus it |
| `t` | Change the target terminal (by default, the first one at a shell prompt) |
| `o` | Open the component's page |
| `r` | Download the catalog again |

## Methods for agents

Read-only methods, listed by `rex api list` as `com.aitmpl.aitmpl-catalog.*`, which Claude Code calls through Rex's agent skill (`rex block call -b <block> <method> '{}'`). The methods only read what the board already shows; starting an agent or changing anything stays a key a person presses.

| Method | Returns |
| --- | --- |
| `results` | The current search's first 50 results with install commands |
| `selected` | The selected component and its install command |

## Settings

In the `rex.plugin` line in `init.lua`; run `rex config reload` after a change.

| Setting | Default |  |
| --- | --- | --- |
| `catalogUrl` | the Catalog API v1 URL | Another catalog with the same format (https only) |
| `catalogFile` | none | Read a local catalog.json instead (offline) |
| `maxResults` | `200` | Results kept per search |

Descriptions are written by component authors. The install runs only when you press Enter in the terminal.

## What it installs

`--ade rex/aitmpl-catalog` writes this folder to Rex's config folder (`~/.config/rex/aitmpl-catalog/`, or under `$XDG_CONFIG_HOME/rex`, `%AppData%\rex`, the folder of `REX_CONFIG`) and adds one line to `init.lua`:

```lua
if rex.plugin then rex.plugin { name = "aitmpl-catalog", module = "aitmpl-catalog" } end
```

Then it runs `rex config reload`. To remove it, delete that line and the folder.
