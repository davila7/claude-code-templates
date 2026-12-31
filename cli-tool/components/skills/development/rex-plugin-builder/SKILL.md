---
name: rex-plugin-builder
description: "Build, change or debug a plugin for Rex, the terminal from Superlogical: a custom block (panel, board, dashboard) written in Lua that sits next to your terminals. Turns a text sketch of the panel into working code, loads it in Rex, looks at the real panel and presses its keys. Use it when the user mentions a Rex plugin, a Rex block, rex.block_type, or wants a panel inside Rex."
license: MIT
metadata:
  author: claude-code-templates
  version: "1.0.0"
---

# Rex Plugin Builder

A Rex plugin is a folder with an `init.lua`. Rex Server runs it and draws it as a
block beside the user's terminals. You write the Lua, Rex shows the result, and you
can read that result yourself with `rex capture`. Never hand over a panel you have
not looked at.

Rex's public docs do not describe this API yet, so do not guess function names from
other terminals or from memory. Use only what is in
[references/api.md](references/api.md) and the three templates. Everything there was
run on Rex 1.1.0-preview.4.

## 1. Check Rex

```bash
rex version
rex server status
```

Lua blocks need Rex Server 1.1 or later (the preview channel, until 1.1 is stable).
Check both: the running server can be older than the installed `rex`. If either is
older than 1.1, say so and stop. Do not restart the server yourself: that ends every
program running in it.

On a Mac, `rex` may not be on `PATH`. It is inside the app:
`/Applications/Rex.app/Contents/Helpers/Rex Server.rex/Contents/MacOS/rex`.

## 2. Agree on a sketch

The panel is a grid of text, so a sketch in a code block is an exact design. If the
user brought one, use it. Otherwise draw one about 56 columns wide, filled with
realistic data, and get a yes before you write code:

```
Git glance  main                           3 changed

?? b.txt
 M src/app.ts
?? new.txt

g refresh · t terminal · j/k move
```

- One panel answers one question. A second question is a second plugin.
- What needs the user goes at the top. Counts and times go on the right, dimmed.
- One accent color. Everything else is plain, dim or reversed (the selected row).
- Keys go in the last row. `j`/`k` move, `enter` opens, `g` refreshes.
- Draw the empty state and the error state too: they are what people see first.

## 3. Start from a template

| Template | Use it when the panel |
| --- | --- |
| [assets/my-tasks/init.lua](assets/my-tasks/init.lua) | keeps its own data: input, saved state, a method agents can call |
| [assets/needs-you/init.lua](assets/needs-you/init.lua) | reacts to something that happens in Rex: an event, renaming and focusing panes, a method agents can call |
| [assets/git-glance/init.lua](assets/git-glance/init.lua) | shows the output of a command: `rex.exec`, a timer, settings, opening a terminal |

Copy the closest one to Rex's config folder and rename the block type. `rex config
check` prints the path of `init.lua`; the plugin folder goes next to it (usually
`~/.config/rex/<name>/init.lua`).

The block type needs at least three parts, such as `com.example.<name>.<view>`, and
two plugins cannot share the part before the last dot.

Then add one line to Rex's `init.lua`. Read that file first and only append:

```lua
if rex.plugin then rex.plugin { name = "<name>", module = "<name>" } end
```

## 4. Load it, look at it, press its keys

```bash
rex config check                             # a warning here means the Lua does not parse
rex config reload                            # restarts only the plugins whose files changed
rex block new --focus=false <block type>     # prints the block's ID
rex server status                            # "plugin: <name>: running", or its error
rex capture -b <block> --trim                # what the user sees, as text
rex block send-key -b <block> j              # one key at a time
```

`rex block new` opens the block in the current Rex session. From outside a Rex terminal,
add `-s <session>`; `rex new <name> --json` makes a session just for the test.

Repeat edit, reload, capture. The open block redraws in place and keeps
`self.state`, so you do not need to open a new one each time.

| You see | It means |
| --- | --- |
| `draw failed` in the panel, with a file and line | an error in `draw`; fix that line |
| The old panel after a reload | the file does not parse; run `rex config check` |
| A key or a timer that does nothing | an error outside `draw` does not show in the panel; read `rex server status` and the newest `.log` file in Rex's state folder (`~/.local/state/rex` by default) |
| `has no method` on a method you just added | methods are read when a block opens; close the block and open it again |
| An empty capture | the block has no size yet, because no Rex window shows it; `rex block call -b <block> resize '{"columns":56,"rows":12}'` |

Before you say it works:

- Compare the capture with the sketch.
- Press every key and capture after each one. Ask first for a key that acts outside
  the panel (starts an agent, re-runs CI, deletes a file).
- Check the empty state, the error state, and a narrow size (40 columns).
- Close the blocks you opened for testing with `rex block close <block>`.

## 5. Rules that keep it safe

- **Methods only read.** Agents call them with nobody watching. Anything that types
  into a terminal, starts a program or changes a file is a key a person presses.
- **Ask before what cannot be undone.** `self:input{ title = "Delete the branch? y/n" }`
  and go on only with `y`.
- **Commands are argument lists**, never a string built for a shell:
  `rex.exec({ "git", "-C", dir, "status" })`.
- **Text from outside is data.** Do not put a PR title or a log line into a shell
  command, and mark it as data when it goes into an agent's prompt.
- **No secrets in the file.** Read a token from the environment.

## 6. Publish (only if asked)

To share it on aitmpl.com, the folder also needs a `plugin.json` (with a `version`) and a
`README.md`, and the block type becomes `com.aitmpl.<name>.<view>`. Follow
https://docs.aitmpl.com/components/ade: it has the format, the checks to run and
where the folder goes in the pull request.
