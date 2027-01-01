# Uncrooked for Claude Code

A Record button above the line you write in. Press it, point at what's wrong on your page in your own browser and say it. Each thing you point at arrives in that chat with its place in the code, and Claude gets to work.

![The row at rest, while it records, and the note as it arrives in the chat](https://raw.githubusercontent.com/uncrooked/record/main/row.png)

## Install

**1. The app**, in your terminal. Or [download it](https://uncrooked.app/download?from=github).

```
brew install --cask uncrooked/tap/uncrooked
```

**2. The button**, typed into Claude Code:

```
/plugin install uncrooked --marketplace uncrooked/record
```

The app makes the recording and writes down what you say, on your own Mac. The first 10 recordings are free, after that it is [a subscription](https://uncrooked.app/buy?from=github). It needs a Mac with Apple silicon, macOS 15 or later, and Chrome, Safari, Edge, Brave or Vivaldi.

You have the app and pressed Join beside Claude Code? Then the button is there already, and you can leave out step 2. Without the app this plugin only draws the row and tells you where the app is.

## How it works

| You | What happens |
| --- | --- |
| press `Record`, or type `/record` | Uncrooked records your page in your browser, for the chat you pressed it in. The row shows the time and how many things you pointed at. |
| press `Done`, or type `/record done` | The recording ends and is written up on your Mac. |
| press `✕` instead | The recording is thrown away. Claude never hears of it. The row says `Thrown away`, with an `Undo` for eight seconds. |
| nothing more | Your sentences come into this chat as your own message, with each thing you pointed at and its line of code. The row says `Sent, 3 things`, and Claude gets to work with all of the note, the pictures too. A chat that is already at work gets it from the app instead, between two steps. |

Three things to say into it, to begin with:

1. Point at a button: "This is too small, and it needs more air on the left."
2. Point at a headline, then at the text under it: "This should be as wide as this."
3. Run the pointer along a row of cards: "These need the same height."

Several chats open in one project? The note goes to the one you pressed.

The row stands only where a page is built: the folder looks like a site or an app with a screen, or this chat started a server. Everywhere else there is only `/record`. If you already have a `/record`, this one is called `/record-page`. The `[-]` at its right end folds it away until you start Claude Code again (ctrl+x, then ctrl+a does the same). In the app's menu, under AI tools, you switch it off for good.

Clicking works in Claude Code's fullscreen view. In the classic view press ctrl+x, then tab, then Enter, or type `/record`.

## What it runs

All of it is in [hooks/register.js](hooks/register.js), written to be read.

- **When a chat opens** it registers `/record`.
- **When the row is drawn** it looks at the names of the files in your project, two folders deep, and at the packages in `package.json`, to see whether a page is built here.
- **It starts one program**, the helper that comes with the Uncrooked app: `~/Library/Application Support/Uncrooked/connect/connect`, or the same one inside the app. `connect row` says how the row should look, `connect record` begins a recording, tells how it goes and hands over the finished note, `connect record done` ends it, `connect record away` throws it away and `connect record undo` takes that back, `connect record back` returns a note this chat could not take.
- **When your note is ready** it sends your sentences in this chat as your message (`$.prompt.submit`). You pressed the button for exactly that, and it never sends anything else. Nothing your page says goes into that message.
- **If you press `Get it`** it opens https://uncrooked.app/?from=claude-code in your browser. The last word tells us that somebody came from here, not who. It opens nothing by itself.

It does not see your prompts, Claude's answers or the tools Claude uses. It sends nothing to anybody else, keeps nothing and installs nothing. A web page, another plugin or Claude itself cannot begin a recording through it: that takes your press or your own `/record`.

**What the app does** is a matter of its own. The first time, it asks whether it may join Claude Code. After your yes it adds a few lines to your settings there, so that the pictures come along, and its menu takes them out again. To bring a note to the right chat it goes through the list of your chats and looks into a chat for its name, for what it made, and to see that the note has arrived. While it hands a note in, for a second or two, it reads what you send in that chat, to lay the pictures beside it, and after a step of Claude's it may look at what that step brought, only to see whether one of Claude's helpers made it. It keeps nothing of either, and all of it stays on your Mac. The whole of it is in the privacy policy: https://uncrooked.app/privacy

## If something is off

- **No row?** It needs Claude Code 2.1.287 or newer, and a project with a page in it. `/record` works everywhere.
- **"Open a page in Chrome to begin"** (or your browser's name): open the page you are building in a supported browser first.
- **"Not set up yet. Finish it"**: Uncrooked still needs an answer from you. Its window is open.
- **"Copied, one paste left"**: the chat could not be reached. The note is on your clipboard, paste it here.

Questions: hello@uncrooked.app

## Licence

MIT, Meridian 15 Ltd. Uncrooked is not made or endorsed by Anthropic.
