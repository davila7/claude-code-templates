<img src=".claude-plugin/icon.svg" width="72" alt="Info+ icon">

# Info+ for Claude

[![Listed on ClaudePluginHub](https://www.claudepluginhub.com/badge/liminality-visions-info-plus)](https://www.claudepluginhub.com/plugins/liminality-visions-info-plus?ref=badge)
[![reach](https://raw.githubusercontent.com/karanb192/awesome-claude-code-mods/main/badges/Liminality-Visions--Info-Plus-for-Claude--info-plus-reach.svg)](https://mods.aidojo.si/mods/Liminality-Visions--Info-Plus-for-Claude--info-plus/)
[![validates](https://raw.githubusercontent.com/karanb192/awesome-claude-code-mods/main/badges/Liminality-Visions--Info-Plus-for-Claude--info-plus-validates.svg)](https://mods.aidojo.si/mods/Liminality-Visions--Info-Plus-for-Claude--info-plus/)


A Claude Code mod that puts two things a press away, in one quiet line above the message box: your **usage**, live, and the **prompts** you type again and again. A prompt can also [**repeat**](#repeat-a-prompt): it goes to Claude again each time Claude finishes, as many times as you set or until you stop it. When a chat gets long, [**New chat**](#new-chat) carries on in a fresh one, so that each message uses less.

![Info+ sending a prompt three times by itself, with the run count above the message box](assets/repeat-demo.gif)

*A real recording: the prompt is sent once and runs three times.* [Watch the full demo on YouTube](https://www.youtube.com/watch?v=qaRZUhdSBFQ) (3½ minutes, no sound).

![Info+ as a line above the message box with New chat in green, then with a prompt repeating, and with the Prompts page, a prompt's blanks and the Usage & Code page open](assets/pane.png)

*Drawn from the mod's own layout with sample figures.*

**New here?** [Install it](#install), then take the [first steps](#first-steps). **Have it already?** See [how to update](#update).

It used to be called Usage Panel and then Usage Dial, and it now includes Prompt Keeper. If you have one of those, [remove it first](#moving-from-an-older-version): the new name doesn't replace the old one.

**In the desktop app** it is one line above the message box: context, session and week, with circles where there is room, and the cost. A circle turns yellow at 75%, or sooner when a limit is on pace to run out before it resets, and red at 90%. **Usage & Code** and **Prompts** open in the same place, and **Close** folds them up again. Pick a prompt and it goes in the message box, and the line folds up by itself. **New chat** is there too. If you'd rather have a page beside the conversation, **Side panel** puts it there, under a tab that the app labels as a plugin's.

**In a terminal** it is a pane beside the conversation, with both pages at its top. A pane fits its room: one column when docked, or up to four side by side in the full window.

## Usage and Code

- **Context window**: how full it is, measured against the size you have Claude Code compact at (**Auto**, 400K, 1M and so on), and at how many tokens it will. Pick another size and it follows at once.
- **Plan usage**: your current-session (5-hour) and weekly limits, when each resets, and where each is heading at the pace so far. It warns you when a limit would run out before it resets.
- **Usage credits**: an estimated balance that counts down while a plan limit is used up, plus your monthly spend limit if you have one.
- **Cost**: this session and all time. These are Claude Code's own estimates at API rates, not a bill.
- **Tokens**: input, output, cache read and cache write, for this session and all time.
- **Lines of code**: what Claude added and removed, by language (JavaScript, Python and about 30 more), for this session and all time. Below that, how many lines of code the whole project has.
- **Details**, behind a button: the model, when the session started, your messages, Claude's replies, sessions, the average cost per reply and per session, and the version of Info+.

**Customize**, at the top of the page, sets how each widget looks: small, medium or large, and a bar or a circle. Your choices are kept for every session. The terminal can't draw circles, so there it sets the size only.

It is live: every figure is checked once a second and shows as soon as it changes, and the time until a limit resets counts down by the second. When nothing else has changed, only the countdown is redrawn; where the app can't draw it by itself, the page is redrawn with it. The figures wait while you scroll. In the small widget, in VS Code and in the mobile apps, that time goes by the minute.

Claude Code learns how much of a plan limit is used from Claude's replies. So between replies those percentages stand still, and what you use in another chat shows after the next reply in this one.

Lines of code are counted from the first session with the mod (or with Usage Dial 0.4.0 or newer): what Claude's file tools write, and what its shell commands write where Claude Code reports it. That is in the project's git folder, and not in every kind of session. Commands that bring in existing code, such as `git pull` or switching branches, aren't counted, nor are Markdown, JSON and other text or data files.

**Whole project** is all the code in the project's folder, whoever wrote it, in the same languages. Git counts it, blank lines and comments too, and leaves out what `.gitignore` names, `node_modules` and minified files. It is counted again as Claude works. A project that isn't a Git repository is counted too, but your home folder isn't. The row only shows where Git is installed.

Claude Code gives mods the session limit and the weekly limit for all models, but not a weekly limit for one model, such as Fable. If it starts to, the page shows that limit under its own name.

Subagent tokens are counted in the totals but not as replies. `/clear` starts a new session; a resumed session carries on from its own counts.

## New chat

Claude gets the whole conversation again at every step it takes, so in a long chat even a short message uses a lot. **New chat** carries on in a fresh one:

1. Claude sums the chat up: what you want, what is done, what you decided, which files matter and what comes next.
2. The chat is cleared, as `/clear` does it. Your files stay as they are.
3. The summary goes in as the first message. Claude says in a sentence or two where things stand, and waits for you.

The button is quiet at first and turns **green after 25 of your messages**, which is when it starts to pay. Prompts that Info+ sends for you, with **Send** or **Repeat**, don't count. You can press it before that, or leave it. It is in the line above the message box and under **Context window** on the usage page, and `/handoff` does the same.

- **Cancel** stops it while Claude writes the summary. So does sending a message, as the summary would leave that out.
- The chat is only cleared once the whole summary is there. If Claude can't be reached, everything stays as it is.
- It waits for its turn: while Claude or an agent is at work, or a prompt repeats, it says so and does nothing.
- After you press Stop, Claude Code may let only you clear the chat. Then it asks you to send `/clear`, and the summary goes into the new chat.
- The new chat knows only what the summary says. In a terminal, `/resume` brings the old one back.
- Writing the summary is one request over the whole chat. It counts toward your usage, and costs least while the chat is fresh: after a long break, Claude has to read it all anew.

## Prompts

Save a prompt under a short name, and leave blanks in it for the parts that change:

```
/p-save review #quality Review {{file}} for bugs. List the worst first.
```

Then use it any of these ways:

| You do | What happens |
| --- | --- |
| `/p review src/app.ts` | The prompt goes in the message box with the blank filled, ready to change or send |
| `/p-review src/app.ts` | The same; each prompt gets its own command |
| `/p-send review src/app.ts` | It is sent right away |
| `Before we merge: ;;clean-up` | `;;clean-up` is swapped for that prompt as you send the message |
| **Prompts**, or `/prompts` | The page opens: find one, press **Use**, fill in its blanks |
| Right-click selected text (desktop app) | Save it as a prompt, or use a prompt on it |

Short names work: `/p rev` finds `review` when nothing else starts that way. An empty library offers six starter prompts to try.

### Blanks

| Write | You get |
| --- | --- |
| `{{file}}` | A blank to fill in |
| `{{file: path to the file}}` | The same, with a hint |
| `{{tone=friendly}}` | A blank that is "friendly" if you leave it empty |
| `{{size: small \| medium \| large}}` | A choice, starting on the first |
| `{{prompt:style-rules}}` | Another of your saved prompts, put in here |
| `{{cursor}}` | Where the caret goes in the message box |
| `$ARGUMENTS` | All the text after the command, as in Claude Code's own command files |
| `\{{` | Two braces, not a blank (`\\{{file}}` is a backslash and then a blank) |

These fill themselves when they can: `{{date}}`, `{{time}}`, `{{folder}}`, `{{path}}`, `{{branch}}`, `{{selection}}` (the text you have selected), `{{draft}}` (what is in the message box) and `{{reply}}` (Claude's last answer).

After a command, words fill the blanks in order. Use quotes for a value with spaces, or name the blank: `/p review file="my file.ts"`. Words that no blank takes go under the prompt.

### Repeat a prompt

Any prompt can go to Claude again each time Claude finishes, for work that takes many rounds, such as "Fix the next failing test".

1. Press **Edit** on a prompt and pick a number under **Repeat**, or **no limit**. The list then marks it with ↻.
2. Use or send it as always. From the message box, it starts to repeat when you press Enter, with any changes you made.
3. About a second after each answer, the same message goes again. The line above the message box shows how far it is, with a button to stop it. `/p-stop` does the same.

The number counts every run, the first one too. It stops by itself when:

- it has run that many times
- you interrupt Claude
- an answer ends in an error, or Claude declines
- your session, weekly or monthly spend limit is 95% used, so that it doesn't run on into credits while you're away
- you turn **Repeat** off for that prompt, or delete it
- the chat is closed, cleared or started again

**Every run counts toward your usage**, so start with a small number. A message you send in between is answered first, and the repeating goes on after it. If you send a repeating prompt while Claude is still answering something else and interrupt that answer, the prompt runs once and then waits for your next message before it goes on. It also waits for agents that Claude left at work. It is one prompt at a time: starting another takes the place of the first.

A command, such as `/compact`, can't repeat, and neither can a project's prompt: save a copy of that one first. A file you mention with `@` is attached only the first time; after that, Claude reads the file itself.

### On the page

- **Search** by name, text or `#tag`, and sort by name, last used, most used or newest. Each row tells what the list is sorted by, such as how often you used the prompt.
- **Tags** have a color each. Press one to see its prompts. The bar above them shows which kinds you use most, as the bars on the usage page do for tokens and code.
- **Pin** prompts to the top. A setting puts the pinned ones above the message box as buttons.
- **History** keeps up to 10 earlier versions of a prompt's text, fewer when they are very long. Bring one back with a press.
- **Trash** keeps the prompts you deleted for 30 days. Bring back one, or all of them at once.
- **Reset**, under **Settings**, starts over with the six starter prompts. Yours go to the trash first, so you can bring them back.
- **Unsaved edits** wait at the top of the list if you open something else halfway, each on a row of its own.
- **Improve with Claude** suggests a clearer wording. Nothing changes until you take it. It makes one request to a Sonnet model on your own account.

### Share prompts with a project

Put Markdown files in `.claude/prompts/` in a repository, and everyone who works on it with this mod sees them under **From this project**:

```markdown
---
description: Get a release ready
tags: [release]
---

Prepare release {{version}}. Update the changelog first.
```

The file's name is the prompt's name. A project's prompts only ever go in the message box, never straight to Claude, so you see the text first. `/p-export .claude/prompts` writes your own prompts in this form.

### Good to know

- A prompt that starts with `/` or `!`, or mentions an `@file`, goes in the message box even when you ask to send it. Claude Code only runs those when you press Enter yourself.
- Lines like `` !`git status` `` in an imported command file don't run from a saved prompt. The import tells you when it finds one.
- If another plugin already has a command such as `/p-review`, that one keeps it. `/p review` still works. In the same way, a `/handoff` of your own stays yours, and the **New chat** button still works.
- The 100 prompts you use most get a command of their own. Settings can limit that to pinned prompts, or turn it off.

## Install

Where you use Claude Code decides where to install it. For every chat, do both: once on your account, and once on each computer.

| Where you chat | Where to install it |
| --- | --- |
| Cloud chats in Claude Code | [On your Claude account](#on-your-claude-account) |
| Chats the desktop app runs on your computer (**Local**) | [On that computer](#on-your-computer) |
| Claude Code in a terminal | Either one |
| Ordinary Claude chats | Not possible: only Claude Code runs mods |

It needs Claude Code 2.1.339 or newer. In the desktop app, keep the app up to date; in a terminal, check with `claude --version`.

### On your Claude account

1. Open [claude.ai/customize/plugins](https://claude.ai/customize/plugins). Check that you're signed in with the account you use for Claude Code.
2. Choose **Add → Add marketplace → Add from a repository**, and enter `Liminality-Visions/Info-Plus-for-Claude`.
3. Under **Discover**, open **Info+ for Claude** and choose **Add** there. Step 2 only makes it available; this step installs it.
4. Turn on **Sync automatically** for the marketplace, so new versions reach your account by themselves.
5. Start a new cloud chat. Chats that are already open don't change.

### On your computer

Claude Code downloads Info+ with [Git](https://git-scm.com/downloads), so the computer needs Git too. Many have it already. With the desktop app, the message below checks for it and helps you install it. In a terminal, `git --version` tells you. If it isn't there, install it with the line for your system, then close and reopen the terminal:

| System | Command |
| --- | --- |
| Windows | `winget install --id Git.Git -e` |
| Mac | `xcode-select --install` |
| Ubuntu or Debian | `sudo apt install git` |

**With the desktop app** (no terminal needed):

1. Start a new chat in **Code** and choose **Local**, not a cloud environment. Any folder will do.
2. Paste this message and send it. Claude does the rest, and asks before it runs anything if your settings say so:

   ```
   Set up the Claude Code plugin Info+ on this computer. Use the `claude` command, or if it isn't found, the program named by the environment variable CLAUDE_CODE_EXECPATH.

   First run `git --version`. If Git isn't installed, tell me, offer to install it for me, and stop there: I have to quit and reopen the app before you can go on.

   1. Run `claude plugin marketplace list` and `claude plugin list`. If the marketplaces claude-usage-panel or usage-dial are there, remove them with `claude plugin marketplace remove`: they hold older versions of Info+. If prompt-keeper is installed, run `claude plugin uninstall prompt-keeper@prompt-keeper`: it is part of Info+ now. Remove nothing else, and leave the files in .claude/plugins/store alone.
   2. If info-plus isn't installed, run `claude plugin install info-plus --marketplace Liminality-Visions/Info-Plus-for-Claude`. If it is, run `claude plugin marketplace update info-plus` and then `claude plugin update info-plus@info-plus`.
   3. Run `claude plugin list` again, and tell me which version of info-plus is there and whether it is enabled.
   ```

3. Start another new chat. Info+ is above the message box.

The same message updates Info+ later, and moves you over from an older version.

**With Claude Code in a terminal:**

```bash
claude plugin install info-plus --marketplace Liminality-Visions/Info-Plus-for-Claude
```

If the terminal says that `claude` is not recognized or not found, you have the desktop app only, which doesn't add that command. Use the message above.

Where a computer has this copy and the one from your account, this one runs.

## First steps

1. **Find it.** In the desktop app it is the line above the message box. In a terminal, run `/info`: it opens by itself only in the fullscreen layout, at least 144 columns wide, and where there is no room beside the conversation it shows a short version above the prompt.
2. **Send a message.** The plan limits show after Claude's first reply.
3. **Add your credit balance**, if you use usage credits: press **Usage & Code → Add balance**, or run `/info 12.78` with your own figure.
4. **Try a prompt.** Press **Prompts**, add one of the starters, and press **Use**. It goes in the message box for you to change or send. **New prompt** saves your own.
5. **Make it yours.** **Customize**, on the usage page, sets the size and shape of each widget.

Each computer keeps its own totals, balance and prompts. Each cloud chat starts on a fresh machine, so there "All time" covers that chat alone, and your balance and saved prompts aren't there. Prompts in a project's `.claude/prompts` are.

## Update

The copy on your account and the copy on each computer update separately. The newest version is at the top of the [changelog](CHANGELOG.md). Yours is at the end of **Usage & Code → Show details**. If they differ, update the copy that chat uses. An older version keeps working until you do.

| Copy | By hand, after a new version | By itself |
| --- | --- | --- |
| On your Claude account (cloud chats) | On [claude.ai/customize/plugins](https://claude.ai/customize/plugins), choose **Check for updates** for the marketplace | Turn on **Sync automatically** for the marketplace, once. If a new chat still has the old version, choose **Check for updates** |
| On a computer, with the desktop app | Send [the setup message](#on-your-computer) again in a **Local** chat | – |
| On a computer, with a terminal | Run the two commands below | In a terminal session, run `/plugin`, open **Marketplaces → info-plus** and turn on auto-update, once |

```bash
claude plugin marketplace update info-plus
```

```bash
claude plugin update info-plus@info-plus
```

Then start a new chat, as open ones keep the version they started with. Your totals, balance, prompts and settings stay.

### Moving from an older version

Usage Panel, Usage Dial and Prompt Keeper stay installed under their own names, so they have to be removed. In the desktop app, [the setup message](#on-your-computer) does that for you.

In a terminal, close your other Claude Code sessions, then run the lines for what you have. A line for one you don't have only says that it wasn't found.

**Usage Panel** (0.3 and older):

```bash
claude plugin marketplace remove claude-usage-panel
```

**Usage Dial** (0.4 and 0.5):

```bash
claude plugin marketplace remove usage-dial
```

**Prompt Keeper**, which uses the same commands as Info+:

```bash
claude plugin uninstall prompt-keeper@prompt-keeper
```

Then [install Info+](#on-your-computer). Your totals, credit balance, saved prompts and settings stay on your computer, and Info+ takes them over the first time it runs.

### Remove it

Run `/p-export` first if you want a backup of your prompts. On a computer, run `claude plugin uninstall info-plus@info-plus` in a terminal, or ask Claude to run it in a **Local** chat. On your account, remove it on the page where you added it.

## Commands

| Command | What it does |
| --- | --- |
| `/info` | Opens the usage page; above the message box, it closes it too. Where nothing can be shown, it prints the main figures instead |
| `/info 12.78` | Sets your usage-credit balance (copy it from Settings → Usage → Current balance). `/info credits 12.78` does the same |
| `/info credits` | Shows the estimated balance left |
| `/handoff` | Sums this chat up and carries on in a [new one](#new-chat) |
| `/prompts [search]` | Opens the prompts page |
| `/p [name] [text]` | Puts a prompt in the message box. With no name, lists them |
| `/p-send <name> [text]` | Sends a prompt right away |
| `/p-stop` | Stops the prompt that is [repeating](#repeat-a-prompt) |
| `/p-save <name> [#tag] [prompt]` | Saves a prompt. With no prompt, saves the last message you sent |
| `/p-del <name>` | Moves a prompt to the trash |
| `/p-export [file.json or folder]` | Writes a backup, or one Markdown file per prompt |
| `/p-import <path>` | Adds prompts from a backup, a Markdown file or a folder |
| `/p-import commands` | Adds copies of your Claude Code command files |

The answers to these commands aren't sent to Claude, so checking your usage doesn't add to it.

Claude Code doesn't give mods the credit balance, so you enter it once and the page counts down from there. **Add balance** opens the page that shows it, [Settings → Usage](https://claude.ai/settings/usage); type the figure in the field below the link. Auto-reload top-ups aren't seen, so re-enter the balance after one.

## Troubleshooting

- **Nothing shows.** Run `/info`. If Claude Code doesn't know the command, Info+ isn't installed where that chat runs, or Claude Code is older than 2.1.339. In the desktop app, update the app and send [the setup message](#on-your-computer) in a **Local** chat. In a terminal, check `claude --version` and `claude plugin list`, which should show info-plus as enabled. Then start a new chat.
- **The terminal says `claude` is not recognized, or not found.** The desktop app doesn't add that command. Use [the setup message](#on-your-computer) in the app instead.
- **The install stops with `Executable not found in $PATH: "git"`.** Git isn't installed on that computer, or Claude Code was open while you installed it. Install it as [On your computer](#on-your-computer) says, quit Claude Code fully, and open it again.
- **It shows in cloud chats but not on your computer, or the other way round.** They are separate installs. See [Install](#install) for the one that is missing.
- **A new chat still opens Usage Panel or Usage Dial.** The old version is still installed on that computer. See [Moving from an older version](#moving-from-an-older-version).
- **Cloud chats don't have it.** On [claude.ai/customize/plugins](https://claude.ai/customize/plugins), check that Info+ itself is added, not only its marketplace, and that you're signed in with the same account. If they still start without it, put this in **Setup script** in your cloud environment's settings, and start a new chat:

  ```bash
  timeout 60 claude plugin install info-plus --marketplace Liminality-Visions/Info-Plus-for-Claude || true
  ```

- **A chat has an older version.** Its copy hasn't been updated yet. See [Update](#update).
- **It says "No limit reading yet" or "Waiting for the first reply".** Claude Code passes those figures on with Claude's replies, so they come with the first one. An API key has no plan limits to show.
- **The credit balance is off.** It is an estimate. Press **Update balance** and type in the current figure.
- **`/prompts` or `/p` opens something else.** Another plugin has that command, such as Prompt Keeper if it is still installed. Remove it and start a new session.
- **The totals or prompts on two machines differ.** Each machine keeps its own. `/p-export` and `/p-import` carry prompts across.

For anything else, [open an issue](https://github.com/Liminality-Visions/Info-Plus-for-Claude/issues) with your Info+ version, at the end of **Show details**. For a security problem, see [SECURITY.md](SECURITY.md).

## Your data

Everything stays in Claude Code's own plugin storage, on the machine it runs on: the files that start with `info-plus` in `~/.claude/plugins/store`. Uninstalling leaves them there, so delete them if you want the data gone. A cloud session runs on a machine of its own, so what is kept there is separate from your computer's.

- **Usage**: totals, each session's cost and counts, how you set the widgets, and the balance you typed in. Of a file Claude edits, it keeps only the language and the number of lines, never your code.
- **Prompts**: the ones you save, their earlier versions and the trash, as **plain text**, so don't save passwords or keys in them. The mod warns you when you save one that looks like it holds one. The last message you sent is held in memory for `/p-save`, and saved only if you use it. So is the message of a prompt that is repeating, until it stops.
- **Your chat**: it reads Claude's last reply only to fill in `{{reply}}` in a prompt you use, and the text you have selected, or a code block you right-click, only for `{{selection}}` and its rows in the right-click menu. It reads the message box when you put a prompt in it, start a new prompt from it or use `{{draft}}`, and the messages you send to find `;;name`. Nothing of this is saved unless you save it as a prompt. For **New chat**, Claude itself sums up the conversation it already has; the mod passes the summary on to the new chat and keeps no copy.
- **Files**: it reads `.claude/prompts` in your project, and what you import. It has Git count the lines of the project's code, and gets back only each file's name and number of lines. It writes files only when you export, and never over one that is already there. It reads what Usage Dial, Usage Panel and Prompt Keeper saved once, to bring it over.
- **Network**: it has no server and no analytics. It makes a request only to Claude, on your own account, and only when you press **Improve with Claude** or **New chat** (or run `/handoff`).

Two sessions can save at the same moment without losing either change. If another session changed the prompt you are editing, you are told before you save over it.

## Starting totals

The first time the mod runs, the all-time totals start from `baseline.json`, which ships as zeros. It is read only that once, so to include history from before you installed the mod, fork this repository, put your numbers in `baseline.json`, and install from your fork.

## Development

| Where | What |
| --- | --- |
| `hooks/register.tsx` | Every place the mod hooks in, the counting, and the usage page |
| `hooks/handoff.ts` | New chat: the summary, clearing the chat, and passing the summary on |
| `hooks/project.ts` | Counts the lines of code of the whole project |
| `hooks/languages.ts` | Which files are code, and in which language |
| `hooks/place.tsx` | Where the mod shows, which page is open there, and the header both pages share |
| `hooks/prompts/` | The prompts page (`view.tsx`), its commands, and the rules of blanks, library and files |
| `hooks/saved.ts` | Finds what the mod saved under an earlier name |
| `types/index.d.ts` | State types |
| `tests/` | Tests |

Run it from a clone with `claude --plugin-dir .`, and check a change with:

```bash
claude plugin validate . --profile directory
```

```bash
claude plugin test .
```

The version lives in `.claude-plugin/plugin.json`. Raise it with every release, or installed copies won't update, and say what changed in `CHANGELOG.md`. [CONTRIBUTING.md](CONTRIBUTING.md) has all the steps of a release, and how to send in a change.

## License

[MIT](LICENSE), by [Liminality Visions](https://github.com/Liminality-Visions). This is a community project, not made or endorsed by Anthropic.
