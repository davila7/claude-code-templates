# Test Watch

A [Rex](https://www.superlogical.com/rex) block that runs your tests in a terminal beside it, again whenever a file in the project changes, and lists what failed. Enter opens Claude Code with the test output to fix the selected failure.

```bash
npx claude-code-templates@latest --ade rex/test-watch
```

Run it in a Rex terminal and the block opens beside it. To open it again: Shift+Cmd+P in Rex, "Open Test Watch", or `rex block new com.aitmpl.test-watch.tests`.

Needs **Rex Server 1.1 or later** on macOS or Linux (the boards call `sh`, `find`, `curl`, `git` or `gh`). Lua blocks are only in the preview channel until 1.1 ships, so select the preview channel in your package manager or client.

```
Tests  npm test --silent                                    16:25 · watching

✗ failed   198 passed   2 failed   exit 1   3s

✗ companies.test.ts › lists firecrawl
✗ blog.test.ts › renders flow diagram
```

## How it works

Opening the board runs the project's tests right away, and again on every change: that is running the project's code, so open it only in projects you trust. With no project folder (no terminal in a project and no `dir`), it runs nothing and says so.


The tests run in a real Rex terminal (you see the output there), started with `sh` in the project folder, with `CI=1` so runners like vitest do not stay in watch mode. That terminal reports `working`, `done` or `error` with Program Status, so the tab shows it too, and the board reads the output from it when a run ends. The command is the `command` setting, else a guess: `npm test --silent` (package.json), `cargo test`, `go test ./...`, `pytest -q` or `make test`. Watching runs `find -newermt` every `pollSeconds`, skipping `.git`, `node_modules`, `dist`, `build`, `target`, `.venv` and `__pycache__`. The project folder is the block's `dir` option, the `dir` setting, or the folder of the first terminal in the session.

## Keys

| Key | Action |
| --- | --- |
| `j` / `k`, arrows | Move between failures |
| `enter` | Open the agent with the end of the output, asking it to fix the failure without skipping tests |
| `r` | Run now |
| `w` | Turn watching on or off |

## Methods for agents

Read-only methods, listed by `rex api list` as `com.aitmpl.test-watch.*`, which Claude Code calls through Rex's agent skill (`rex block call -b <block> <method> '{}'`). The methods only read what the board already shows; starting an agent or changing anything stays a key a person presses.

| Method | Returns |
| --- | --- |
| `last_run` | Command, folder, running, and the latest result: ok, exit code, passed, failed, failure names, duration |
| `failures` | Failure names and the last 100 lines of output |

## Settings

In the `rex.plugin` line in `init.lua`; run `rex config reload` after a change.

| Setting | Default |  |
| --- | --- | --- |
| `command` | guessed | Test command, as a list (`{ "npm", "test" }`) or one string run with `sh -c` |
| `dir` | first terminal's folder | Project folder |
| `watch` | `true` | Run again on changes |
| `pollSeconds` | `2` | How often it checks for changes |
| `agent` | `["claude"]` | Command Enter runs |
| `promptLines` | `150` | Lines of output sent to the agent |

Failure names are found in the output of vitest, jest, node --test, mocha, pytest, go test and cargo test; for other runners the counts may be missing and Enter still sends the output.

## What it installs

`--ade rex/test-watch` writes this folder to Rex's config folder (`~/.config/rex/test-watch/`, or under `$XDG_CONFIG_HOME/rex`, `%AppData%\rex`, the folder of `REX_CONFIG`) and adds one line to `init.lua`:

```lua
if rex.plugin then rex.plugin { name = "test-watch", module = "test-watch", settings = { watch = true, pollSeconds = 2 } } end
```

Then it runs `rex config reload`. To remove it, delete that line and the folder.
