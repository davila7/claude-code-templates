# wrapped

Your year with Claude Code, as a carousel of animated slides.

`/wrapped` opens the slides over the whole window. Each slide has its own background, a row of progress segments on top, and its own animation: numbers count up, bars grow, the calendar fills week by week.

1. Welcome: the year, big
2. Your year in numbers: sessions, messages, tool calls, active days
3. The calendar: every day you used Claude Code, and your longest streak
4. Month by month, with your biggest month
5. Your busiest day
6. Your hour: when your sessions start, and whether you are an early bird or a night owl
7. Your favorite model and how your tokens split between models
8. Tokens through Claude, in novels
9. Your top tools
10. Where you spent your time: your top projects
11. Your records: longest streak and longest session
12. Your Claude Code personality: Operator, Builder, Explorer, Delegator, Researcher or Thinker
13. Thanks for using Claude Code and aitmpl.com

Slides without data are skipped.

## Controls

| Key or click | Does |
| --- | --- |
| Click on the right two thirds, `→`, space, enter | Next slide |
| Click on the left third, `←`, backspace | Previous slide |
| `Esc` | Close |
| Enter on the last slide, `q` | Close |

| Command | Does |
| --- | --- |
| `/wrapped` | This year, full window |
| `/wrapped side` | In the side pane, beside the conversation (needs the fullscreen layout, `/tui fullscreen`) |
| `/wrapped 2025` | Another year |
| `/wrapped stop` | Close |

In the side pane, click the slides to give them the keyboard.

## Where the numbers come from

Everything is read on your machine and nothing is sent anywhere.

- `~/.claude/stats-cache.json` (or `$CLAUDE_CONFIG_DIR`): what `/stats` computes and keeps. It holds every day up to the last time `/stats` ran, even after old transcripts are cleaned up (`cleanupPeriodDays`, 30 days by default), so it is the record of most of the year. Run `/stats` once before `/wrapped` if you never have.
- `~/.claude/projects/*/*.jsonl` changed this year: the days since `/stats` last ran, plus tools by name and projects. Tools and projects therefore cover only the transcripts still on the machine. A git worktree counts as its repository (read from its `.git` file, or from paths such as `<repo>/.claude/worktrees/<name>` once the worktree is gone).
- `stats-cache.json` only holds the days `/stats` saved while their transcripts still existed: a stretch of 30+ empty days between active ones is shown on the calendar as missing data, not as days off. Open `/stats` at least once a month to keep the record complete.
- "Novels" count only what Claude wrote: each model's tokens this year times its output share in `/stats`' all-time `modelUsage` (cache reads are most of the tokens and are the same context read again).

Days are counted the way `/stats` counts them. The first run reads every transcript of the year in 4 MiB ranges; the result is kept in the plugin's data folder by file size and modification time, so later runs read only the sessions that changed.

## Options

Set in `~/.claude/settings.json` under `pluginConfigs["wrapped@skills-dir"].options`:

| Option | Default | Description |
| --- | --- | --- |
| `language` | `en` | `en` or `es` |
| `seat` | `full` | `full` for the whole window, `side` for the side pane |

## Install

```bash
npx claude-code-templates@latest --mod ui/wrapped
```

Needs Claude Code 2.1.337 or later (full-window panes and `Client` surface modules). Works in the terminal and in Claude Desktop; the VS Code extension and the mobile apps keep their own pane.
