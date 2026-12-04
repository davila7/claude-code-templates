# gallery

`/gallery` opens a side pane of **picture cards** for the
[aitmpl.com](https://www.aitmpl.com) catalog. Each card is one button that
holds the component's share card (the picture its page on aitmpl.com uses),
its name and type, how many people installed it this week and the change from
last week. Press a card anywhere to open it.

```
aitmpl gallery                                    refresh  close
▸ Rising  This week  Skills  Agents  Commands  MCPs  Hooks  …
╭──────────────────────────────────╮ ╭──────────────────────────────────╮
│ ┌──────────────────────────────┐ │ │ ┌──────────────────────────────┐ │
│ │  creative-design/            │ │ │ │  creative-design/            │ │
│ │  frontend-design      [▣]    │ │ │ │  ui-ux-pro-max        [▣]    │ │
│ │  (the component's share card)│ │ │ │                              │ │
│ └──────────────────────────────┘ │ │ └──────────────────────────────┘ │
│ frontend-design            skill │ │ ui-ux-pro-max              skill │
│ 859 installers · +84%     open ⏎ │ │ 590 installers · +75%     open ⏎ │
╰──────────────────────────────────╯ ╰──────────────────────────────────╯
```

- **Tabs**: Rising (the site's rising list), This week (most installed
  across types) and one per type (Skills, Agents, Commands, MCPs, Hooks,
  Settings, Mods, Loops), ordered by unique installers this week. The order
  comes only from the site's public `trending-data.json`: nothing paid is
  ever shown or promoted here.
- **Grid**: one to three cards per row, depending on the pane's width. The
  grid scrolls in its own box under the header and tabs (mouse wheel, or the
  arrows while the pane has focus).
- **Detail**: a bigger picture, installers and downloads, the install command,
  and three buttons. **Install here** (`i`) runs
  `npx claude-code-templates@latest --{type} {path} --yes` as a fixed argv
  (validated path, no shell) and shows a spinner until it finishes. **Put in
  prompt** (`c`) writes the request into the prompt without sending it.
  **aitmpl.com ↗** (`o`) opens the page in your browser. `b` goes back.

```
/gallery            Rising
/gallery week       This week
/gallery skills     one type's tab
/gallery stop       close
```

## Pictures

Pictures show in terminals that can draw them: kitty, Ghostty, iTerm2 3.5 or
later in fullscreen mode (`/tui fullscreen`), and tmux with
`allow-passthrough` and `focus-events` on. Each share card (about 55 KB) is
downloaded once per session with `curl` (https only, at most 1 MiB, checked to
be a PNG) into the session's own scratchpad folder, and the terminal reads it
from there; at most four downloads run at once. A session without a scratchpad
gets text cards. The data and pictures come from `siteUrl`, which must be an
https origin (http only for localhost).

Everywhere else the cards have no picture: in Terminal.app or a terminal that
cannot draw pictures (the mod notices after the first card and switches),
and always in Claude Desktop and VS Code, which do not draw pictures for mods.
Those text cards show the category where the picture would be.

## Options

Set them in your user settings under
`pluginConfigs["gallery@skills-dir"].options`:

| Option | Default | What it does |
|---|---|---|
| `siteUrl` | `https://www.aitmpl.com` | The site whose `trending-data.json` and share cards are shown |
| `columns` | `72` | Width asked for the docked pane (40-160) |
| `pictures` | `true` | `false` keeps text cards and downloads nothing |

## Requirements

- Claude Code **2.1.337** or later (picture cards, scrolling boxes and the
  progress spinner are new in that release).
- `curl` on the PATH for pictures (macOS, Linux and Windows 10+ ship it), and
  `npx` (Node.js) for Install here.
- Install: `npx claude-code-templates@latest --mod ui/gallery`, then open
  `claude` in a trusted project, or copy the folder to `~/.claude/skills/gallery/`.

## Tests

```
cd cli-tool/components/mods && claude plugin test ui/gallery
```
