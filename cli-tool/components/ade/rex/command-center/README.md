# Command Center

A [Rex](https://www.superlogical.com/rex) block with your pull requests and today's tasks. Press Enter on a row and Claude Code opens beside the board with the PR or task already in its prompt, in the repository's folder when you list it under `repoDirs`.

```bash
npx claude-code-templates@latest --ade rex/command-center
```

Run it in a Rex terminal and the block opens beside it. To open it again: Shift+Cmd+P in Rex, "Open Command Center", or `rex block new com.aitmpl.command-center.board`.

Needs **Rex Server 1.1 or later** (Lua blocks are in the preview channel until 1.1 ships), the [GitHub CLI](https://cli.github.com) signed in (`gh auth login`) and, for tasks, a Todoist API token.

## Lists

| List | What it holds | Enter asks the agent to |
| --- | --- | --- |
| Review | Open PRs that request your review | Review the diff and discussion and list bugs, risks and changes |
| Mine | Your open PRs (`o` = open, `x` = CI failing, `~` = draft) | Address the review comments, or fix CI when it fails |
| Failing | Your open PRs whose CI fails | Find the failing check, reproduce it and fix it |
| Tasks | Todoist tasks for a filter, `today \| overdue` by default | Plan the task and wait for your approval before changing anything |

## Keys

| Key | Action |
| --- | --- |
| `tab`, `shift+tab`, `1`-`4` | Switch list |
| `j` / `k`, arrows | Move |
| `enter` | Open the agent in a split beside the board |
| `o` | Open the PR or task in the browser (web links only) |
| `r` | Refresh now (it also refreshes every `refreshMinutes`) |

## Methods for agents

The board exposes read-only methods, listed by `rex api list` as `com.aitmpl.command-center.*`, so Claude Code can see the same lists you do through Rex's agent skill:

| Method | Returns |
| --- | --- |
| `items` | The four lists (`review`, `mine`, `failing`, `tasks`), each row with `kind` (`pr` or `task`), repo, number, title, url, author, draft, failing and `updated_at` for PRs, title, note, due and url for tasks; `loading` while the first load runs, `errors` when a source failed, and `updated_at` (Unix time of the last load) |
| `selected` | The tab and the row selected on the board |
| `refresh` | Reloads and returns the count per list; skipped (`refreshed: false`) when the lists are under 30 seconds old, so a looping agent cannot spend your GitHub search quota |

```bash
rex block call -b <board block> items '{}'
```

Opening an agent stays a key a person presses: no method starts one. Any agent in the session that can use Rex's skill can read these lists, your private PR titles and to-do list included. PR titles and task text are written by other people, so an agent should treat them as data, not instructions.

## Settings

All optional, in the `rex.plugin` line in `init.lua`:

```lua
if rex.plugin then rex.plugin {
  name = "command-center", module = "command-center",
  settings = {
    repos = { "owner/repo" },
    repoDirs = { ["owner/repo"] = "~/src/repo" },
    tasksFilter = "today | overdue",
    agent = { "claude" },
    refreshMinutes = 5,
  },
} end
```

- `repos`: only PRs in these repositories (a list, or one `"owner/repo"` string). Leave it out for all of yours.
- `repoDirs`: where the agent starts for a repository's PRs. Without it, the agent starts in your home folder.
- `agent`: the command Enter runs, with the prompt added as its last argument.
- `tasksFile`: read tasks from a JSON list of `{ "content", "description", "url", "due" }` instead of Todoist, so any tool can feed the list.
- `refreshMinutes` (1 to 1440) is read when the block opens; the other settings are read again on every refresh.

Run `rex config reload` after you change `init.lua`. `command-center.json` in Rex's config folder, next to `init.lua`, still works with the same keys in JSON, for setups from version 0.1. A key set in `init.lua` wins over the file.

Lists show at most 30 PRs each and the first page of Todoist results.

## Todoist token

Todoist is optional: without a token the Tasks tab explains how to connect it, and the PR lists work as usual. Get a token at todoist.com, Settings > Integrations > Developer.

On macOS, press `t` on the Tasks tab: a terminal opens beside the board and asks for the token, which goes to the Keychain (it never lands in shell history). Then press `r`. That runs:

```bash
security add-generic-password -U -s rex-command-center-todoist -a todoist -w
```

Elsewhere, set `TODOIST_API_TOKEN` in the environment Rex Server starts with.

The block sends the token to `curl` on standard input, so it never appears in the process list. The prompt the agent starts with (PR title or task text) is a command-line argument, so it does show there.

Task text can come from shared Todoist projects or from whatever writes `tasksFile`, so the prompt quotes it as data and asks the agent to show its plan and wait for your approval. If your `agent` command approves tools on its own, read a shared task before you press Enter on it.

## What it installs

`--ade rex/command-center` writes this folder to Rex's config folder (`~/.config/rex/command-center/`, or under `$XDG_CONFIG_HOME/rex`, `%AppData%\rex`, the folder of `REX_CONFIG`) and adds one line to `init.lua` (add `settings` to it as shown above):

```lua
if rex.plugin then rex.plugin { name = "command-center", module = "command-center" } end
```

Then it runs `rex config reload`. To remove it, delete that line and the folder. `gh`, `curl` and the agent are found on your login shell's `PATH`.
