# Changelog

## 0.8.0

New:

- **New chat** carries on in a fresh chat, so that each message uses less. Claude sums this one up, it is cleared, and the summary goes in as the first message. The button is in the line above the message box and on the usage page, and turns green after 25 of your messages. `/handoff` does the same.

Changes:

- The **Usage & code** page is now called **Usage & Code**.
- In the line above the message box, only the circle changes color as something fills up or runs short; the words stay as they are. Where there is no room for circles, the words still do.
- In a narrow window the line leaves out its circles first, and keeps the cost and the time until a limit resets for longer.

## 0.7.2

New:

- **Context window** is measured against the size you have Claude Code compact at, not against the model's whole window: with 400K picked, 330K tokens is 83%, not 33%. It also says at how many tokens Claude Code compacts, and follows as soon as you pick another size.
- **Whole project**, under Lines of code, says how many lines of code the project you are working on has, and follows as Claude works.
- The **Usage** page is now called **Usage & code**.
- **Reset**, under Prompts → **Settings**, starts over with the six starter prompts. Yours go to the trash first, and the trash can bring them all back at once.

Fixes:

- **Send** works in the desktop app. It said "this run has no conversation", so a prompt only went out from the message box. When Claude Code takes a message only from you, as after you pressed Stop, the prompt is put in the message box for you to press Enter.
- A prompt that repeats shows in the line itself, not in a row of its own above it, so nothing overlaps or moves when it starts and stops. What does not fit a narrow window is left out, not cut off or drawn over.
- It shows the moment you press Enter. Before, it waited until Claude had the message.
- A repeating prompt goes again about a second after Claude finishes, not after 5 to 6 seconds.
- In the desktop app, how often a prompt repeats is a row of buttons at the top of the editor, and so are the choices of a blank. The app's own drop-down menu could take seconds to open.
- **New**, **Save**, **Use** and **Reset** answer at once in the desktop app. Each took a full second.
- The message about a repeating prompt says "3 times in all", as the count includes the first time. It said "again, up to 3 times".
- **Use** no longer waits up to 5 seconds when the app is slow to say what is in the message box.
- A prompt sent while Claude is busy says that it goes as soon as Claude is done.
- The trash keeps every deleted prompt for its 30 days, not only the last 50.

## 0.7.1

Fixes for Repeat:

- A short prompt such as `continue` no longer starts to repeat because its words turn up in another message, and a short one with blanks now repeats when you fill them in the message box.
- Turning Repeat off, or deleting the prompt, stops it if it is repeating. A new name or number of runs counts at once.
- Interrupting the answer before it no longer ends a repeating prompt that waits behind it. That one runs, and the next goes after your next message, since Claude Code lets no mod send anything between Esc and then.
- `/p-stop` works even when the library can't be read, and says so when one last run is already on its way.
- In the desktop app, parts of a page could be left out while a prompt repeats.

Other fixes:

- What you typed in the editor, a form or the search box is still there after you close the page, turn to Usage or move to the side panel.
- Each unsaved edit is kept, not only the last one.
- A prompt that had to wait for Claude no longer closes the page you have gone on to.
- Pressing **Save** twice on a new name makes one prompt, not two.
- A choice starts on its default when the prompt names that somewhere else.
- A prompt put in front of other text in the message box gets an empty line after it.
- `/p-export` takes a folder with a dot in its name, such as `/home/joe.smith`.
- On the usage page, "Costs since" is now "Counting cost since": it is the day the count began. The total is under **Cost**, as **All time**.

## 0.7.0

- **Repeat**: any saved prompt can be sent again each time Claude finishes, 3 to 50 times or until you stop it. Set it under **Edit**. A row above the message box shows how far it is, with a button to stop it, and `/p-stop` does the same. It stops by itself when you interrupt Claude, when an answer fails, and when a plan limit is 95% used.
- The README says that installing on a computer needs Git, and the setup message checks for it.

## 0.6.1.2

- The README has a way to install Info+, update it and move over from an older version with the desktop app alone: one message to paste in a Local chat. It also has first steps, and says how the copy on your account and the copy on each computer are updated. The mod itself is the same as in 0.6.1.

## 0.6.1

- Info+ is now published by Liminality Visions, at [Liminality-Visions/Info-Plus-for-Claude](https://github.com/Liminality-Visions/Info-Plus-for-Claude). The old addresses lead there.
- The README says how to have Info+ in every chat, and what it reads from your chat to fill in a prompt.

## 0.6.0

- The mod is now called **Info+ for Claude**, and its command is `/info`. Totals, the credit balance and the look of the widgets saved by Usage Dial come along; the README says how to move.
- **Prompts**: everything Prompt Keeper did is in here now, in the same style. Save prompts with blanks, and use them from `/p`, a command of their own, `;;name` in a message, a right-click or the new Prompts page. What Prompt Keeper saved comes along too.
- Usage and Prompts are two pages in one place, built from the same parts: above the message box in the desktop app, or in the pane.
- On the usage page, the details open from the top where there is room, and fill the empty space instead of a column of their own.
- In the desktop app a prompt you pick goes in the message box, and the line folds up again.
- Needs Claude Code 2.1.339 or newer.

## 0.5.0

- In the desktop app, Usage Dial is now a line above the message box instead of a side panel, so it no longer sits under a "Plugin" tab. **Usage** opens everything in the same place. The side panel is still there, behind a button in the opened view.
- With room for two columns, the Tokens and Lines of code tables stand side by side.

## 0.4.3

- The time until a limit resets counts down by the second. It is drawn on its own where the app allows that, so the rest of the pane isn't redrawn for it.
- Every figure shows within a second of changing, where it could take five. The figures wait while you scroll.

## 0.4.2

- `/usage-dial 12.78` sets the credit balance; the word `credits` can be left out.

## 0.4.1

- The pane is steady. It is redrawn only when a figure in it changes, not twice a second, and countdowns go by the minute.
- Scrolling to the end of the pane no longer makes it jump.
- The figures of the Tokens and Lines of code tables show in the desktop app again, with more room between the rows.
- Where a limit is heading keeps to one short line, such as "Lasts ~2h 10m".
- The desktop app opens the pane as a small widget, with circles for the context window and the limits.

## 0.4.0

- The mod is now called Usage Dial, and its command is `/usage-dial`. Totals and the credit balance saved by Usage Panel come along; the README says how to move.
- **Customize** sets the size of each widget, and draws it as a bar or a circle.
- An expanded pane sets its widgets side by side.
- Lines of code that Claude added and removed, by language, in files it edits and, where Claude Code reports them, by shell commands.
- `/usage-dial` opens the pane without a reply in the chat.
- **Add balance** links to the page that shows your balance, with the field to type it in right below.
- An icon.
- A `/clear` at the wrong moment no longer counts a session's cost twice.

## 0.3.0

- A new look in Claude's own style, with a ring for the context window.
- Figures and countdowns move on every second, and tokens climb during a reply.
- Where each limit is heading by its reset, and a warning when one would run out early.

## 0.2.5

- The balance, totals and session counts stay right across `/clear` and a resumed session.
- MIT license.
