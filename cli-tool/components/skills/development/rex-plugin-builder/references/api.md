# Lua block API

What a block can use, checked on Rex 1.1.0-preview.4. The API is in preview and can
change. Lua is 5.1, so there is no `goto`, no integer division and no `utf8` library.

## Contents

- Block
- Keys and input
- Drawing
- State
- Timers and time
- Running commands
- The session
- Events
- Methods
- Settings
- Mistakes that cost time

## Block

```lua
local Board = rex.block_type{ name = "com.example.thing.board", title = "Thing" }

function Board:create() end        -- once when the block opens, and again after a reload
function Board:draw(frame) end     -- after every key, timer and event
```

`self.id` is the block's ID. Any other field you set on `self` lives until the plugin
restarts.

## Keys and input

```lua
function Board.keys:j() self.sel = self.sel + 1 end
Board.keys.down = Board.keys.j
Board.keys.enter = function(self) end

local text = self:input{ title = "New task" }   -- nil when the user cancels
```

`G` and `shift+g` are the same key: define only one of them.

## Drawing

Columns and rows start at 1.

```lua
function Board:draw(screen)
  local frame, footer = screen:cut_bottom(1)        -- the rest, then the bottom rows
  footer:hints{ { key = "g", label = "refresh" } }
  frame:print(1, 1, accent("Title"), "  ", "plain") -- column, row, pieces
  frame:print_right(1, dim("3 items"))              -- row, piece
end
```

- `frame.width` and `frame.height` give the size.
- A style is a function that wraps text: `rex.tui.style{ fg = "#d57455", bold = true }`.
  It takes `fg` (a hex color or a name such as `bright_black`, `bright_red`,
  `bright_green`, `bright_blue`), `bold` and `reverse`.
- `rex.text.width(s)` measures columns, and `rex.text.truncate(s, n)` cuts to `n`. Use
  them instead of `#s` and `s:sub`, which count bytes.
- `rex.text.wrap(s, n)` returns a table of lines.
- Rows past `frame.height` are not scrolled for you. The git-glance template keeps the
  first visible row in `self.top` and moves it with the selection: copy that.

## State

`self.state` is saved by Rex. It survives a reload and a server restart. Keep
plain data in it: strings, numbers, booleans and tables of those.

```lua
function Board:create()
  self.state.tasks = self.state.tasks or {}
end
```

## Timers and time

```lua
self:every(5, function() refresh(self) end)
self:after(4, function() self.flash = nil end)
```

Seconds. The block redraws after each one. `rex.time.now()` is the current time in
seconds and `rex.time.parse("2026-01-31T10:00:00Z")` turns a timestamp into the same unit,
so an age is one minus the other. Format dates with `os.date`.

## Running commands

```lua
local r, err = rex.exec({ "gh", "api", path }, { timeout = 20 })
if r and r.ok then local ok, data = pcall(rex.json.decode, r.stdout) end
```

- `r` has `ok`, `stdout` and `stderr`.
- If a program installed by the user is not found, pass their login `PATH`:
  `env = { PATH = rex.exec.login_path() }`.
- A process does not outlive the callback that started it. Run something long in a
  terminal instead.

## The session

```lua
local session = rex.block(self.id).session_id
local listed = rex.session.list_blocks{ session_id = session }
for _, b in ipairs(listed and listed.blocks or {}) do
  -- b.block_id, b.flavor, b.label, b.placement ("placed" or "detached")
end

local p = rex.block(block_id):process{}
local cwd = p and p.foreground and p.foreground.cwd
```

Terminals have a flavor that starts with `com.superlogical.terminal`.

Open a terminal beside the block:

```lua
rex.session.new_split{
  session_id = session, anchor_id = self.id,
  direction = "horizontal", side = "after", ratio = 0.5, focus = true,
  layout = rex.layout.block{
    flavor = "com.superlogical.terminal.shell",
    options = { command = { "claude" }, cwd = cwd, interactive = true },
  },
}
```

Leave out `command` for a plain shell. With a `command`, set `interactive = true`, or
programs that only `~/.zshrc` puts on `PATH` (often `claude` and `npm`) are not found.
The terminal closes when the command ends.

Read a terminal's text, or type into it. Typing is only for a key the person pressed:

```lua
local h = rex.block(block_id)
local r = h:format{ format = "text", area = { to = "cursor" }, trim = true, unwrap = true }
local text = type(r) == "table" and (r.text or r.data or r.content) or r
h:input{ parts = { { paste = "hello" }, { key = "enter" } } }
```

`{ key = "enter" }` submits, so send it only with text the person wrote or approved.
Check the terminal's state again just before you send: it may have changed.

Rename a pane with
`rex.session.set_block_label{ session_id = session, block_id = id, label = "NEEDS YOU" }`.
An empty label does not bring the old one back: read `b.label` from `list_blocks` first and
set it again later.

Focus a terminal with
`rex.session.focus_block{ session_id = session, block_id = id }`. It fails when
`placement` is `"detached"` (its pane was closed and the program kept running). Bring
it back first:

```lua
rex.session.move_block{ session_id = session, block_id = id, anchor_block_id = self.id, side = "before" }
```

These calls return `nil, err` when they fail. Do not wrap them in `pcall`.

## Events

```lua
Board.on["terminal.program_status_changed"] = function(self, ev) end
```

Programs report what they are doing here. Claude Code does it by itself since 2.1.295.
The record is `ev.record or (ev.payload and ev.payload.record)`, with `state`
(`working`, `blocked`, `done`, `error`), `kind` (`permission` when it waits for approval),
`msg`, and `effective_app` or `app`.

Also `terminal.program_status_removed`, `terminal.desktop_notification`
(`ev.title`, `ev.body`), `terminal.ports_changed` and `terminal.bell`. They arrive from
every terminal, with `ev.block_id`.

## Methods

```lua
Board.methods = {
  open = {
    description = "List the tasks that are not done yet.",
    run = function(self) return { tasks = self.tasks } end,
  },
}
```

`rex api list` shows them, and `rex block call -b <block> open '{}'` returns JSON.
Say in the description what comes back, because that is what an agent reads. They get
no arguments, and an empty table comes back as `{}`.

## Settings

```lua
-- Rex's init.lua
if rex.plugin then rex.plugin { name = "thing", module = "thing", settings = { refreshSeconds = 5 } } end

-- the plugin
local s = type(rex.settings) == "table" and rex.settings or {}
local seconds = math.max(1, tonumber(s.refreshSeconds) or 5)
```

Settings are for the whole plugin. For one block, pass JSON when you open it,
`rex block new <type> '{"dir":"/path"}'`, and read `self.options.dir`.

## Mistakes that cost time

- `draw` only draws. `rex.exec`, `rex.session.*` and `rex.block` fail inside it. Call
  them from `create`, a key, a timer or an event, keep the result in `self`, and draw that.
- A draw can happen while `rex.exec` waits. Build the new value first and assign it at
  the end, instead of emptying the old one before the call.
- Keep the selection inside the list after every change: `math.max(1, math.min(sel, #rows))`.
