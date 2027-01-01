# console-viewer

A side pane that shows what your Claude Console holds, read through Anthropic's CLI, [`ant`](https://github.com/anthropics/anthropic-cli). The sidebar has the same sections as the Console. Pick one and the pane lists its items, newest first. Click a row to see its details.

```
╭──────────────────────────────────────────────────────────────────────────╮
│ ✻ Claude Console                                                         │
│ ant 1.44.0 · profile default · 26 items · read 15:43                     │
╰──────────────────────────────────────────────────────────────────────────╯

 AGENTS                      Sessions   6 sessions · 1 running
 1: Agents                4
▌2: Sessions              6    NAME                  STATUS        DETAIL                      AGE
 3: Deployments           3  ▾ Triage ticket #4821   ● running     USD 0.41 · 263k tok · su…   3m
 4: Environments          2    ├─ id          sesn_011CC001
 5: Memory                2    ├─ agent       support-triage · claude-sonnet-5-5
 6: Credential vaults     2    ├─ environment env_011prod
                               ├─ tokens      48k in · 3.1k out · 212k cached
 RESOURCES                     ├─ active      6m 52s
 7: Files                 3    ├─ vaults      vlt_011linear
 8: Skills                4    └─ created     2026-12-13 14:40

                             ▸ Triage ticket #4820   ● idle        USD 0.33 · 222k tok · su…   1h
                             ▸ Release notes v1.34.0 ● terminated  USD 2.18 · 533k tok · re…   1d

[ refresh ] [ close ]
```

Run `/console` to open it, `/console refresh` (or `/console` again) to read the Console again, and `/console close` to close it. Press `1`-`8` with the pane focused (`ctrl+x tab`) to switch sections, and `r` to read again.

## What it shows

| Section | `ant` command | Row | Details |
| --- | --- | --- | --- |
| Agents | `beta:agents list` | name, model, version | id, description, tools, skills, MCP servers, created |
| Sessions | `beta:sessions list` | title, status, cost, tokens, agent | id, agent and model, environment, tokens in/out/cached, active time, vaults, created |
| Deployments | `beta:deployments list` | name, status, schedule | id, agent and version, environment, last and next run, why it is paused |
| Environments | `beta:environments list` | name, config type, networking | id, description, allowed hosts, packages, created |
| Memory | `beta:memory-stores list` | name, description | id, description, created |
| Credential vaults | `beta:vaults list` | name | id, created |
| Files | `beta:files list` | filename, size, type | id, type, scope, downloadable, created |
| Skills | `beta:skills list` | name, latest version, source when it is not `custom` | id, source, latest version, created |

Each section reads at most 500 items (`ant` follows the pages). When it gets 500, its count shows `500+` in the sidebar and the title, because there may be more. A section the credential cannot read (403) shows why in place of its list, and the other sections still load.

## When ant is missing or signed out

- **No `ant` on PATH** (or the `ant` there is Apache Ant): the pane says how to install it, `brew install anthropics/tap/ant` or `go install github.com/anthropics/anthropic-cli/cmd/ant@latest`, and shows a **check again** button.
- **Signed out**: the pane asks you to run `! ant auth login` in the prompt. It opens your browser to sign in to the Console. Then press **check again**.

`ant` uses its own credentials: the active profile from `ant auth login`, or `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN` if they are set where Claude Code runs. The header shows the active profile.

## What it runs

Only `ant --version`, `ant auth status` and the eight `list` commands above, through `$.process.run` with an argument vector (no shell). It never creates, changes or deletes anything in the Console. It sends nothing anywhere itself and keeps nothing on disk or between sessions. It does not read or show credentials.

## Options

Set them under `pluginConfigs["console-viewer@skills-dir"].options` in your user settings:

| Option | Default | What it does |
| --- | --- | --- |
| `columns` | `110` | Width asked for the docked pane (40-140). A width you drag it to wins. |

## Requirements

- Claude Code 2.1.287 or later. Fullscreen (`/tui fullscreen`) docks the pane beside the transcript; otherwise it is drawn above the prompt.
- `ant` (tested with 1.44.0), signed in to the Console organization you want to see.

## Install

```bash
npx claude-code-templates@latest --mod ui/console-viewer
```
