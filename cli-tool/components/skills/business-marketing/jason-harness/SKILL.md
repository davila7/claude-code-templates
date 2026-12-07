---
name: jason-harness
description: Sets up Jason Harness, an open-source AI SDR by Reply.io that runs inside Claude Code, and hands over to Jason's own quick-start for a first campaign. Jason is free and MIT-licensed; sending goes through the user's own provider account. Use when the user wants to find prospects and run cold email or LinkedIn outreach with follow-ups from Claude Code, asks for an AI SDR, or mentions Jason Harness.
---

# Jason Harness

Jason Harness is an open-source AI SDR by Reply.io that runs inside the AI agent the user already uses, such as Claude Code or Codex. This skill checks whether Jason is installed, installs it from Jason's own install page on the user's yes, and hands over to Jason's own `quick-start` skill. It carries no install steps of its own: the install page decides them. Source: https://github.com/reply-team/jason-ai

## 1. Check whether Jason is installed

Run `jason status` and read `ready` in its JSON body. Branch on the body, never on the exit code.

- `ready` is true: go to step 4.
- `jason` is not found: go to step 2.
- `jason` is found but `ready` is not true: tell the user Jason is installed but not ready and which checks failed, and on their yes go to step 3; the install page repairs an installation that is already there.

## 2. Say what Jason is, and ask

Tell the user, in a few short lines:

- **What it does.** Jason finds prospects, plans a line of contact for each person, writes and sends cold email and LinkedIn messages through the user's provider, reads the replies and follows up. Until the user chooses otherwise, every message waits for their approval. It is alpha software: approve real sends only in a provider account kept for testing, not the one the user's own company sells from.
- **Where it comes from, and what it places.** The install follows Jason's install page, https://get.jasonharness.ai/install, and makes one installation, with no admin rights on macOS and Windows:
  - the Jason Desktop application, which carries the `jason` command line, and `jason` in the terminal. On a Mac (Apple silicon only) the application goes to `/Applications` if the account may place it there, otherwise `~/Applications`; on Windows everything goes under the user's own account; on Linux it is a deb where there is apt, installed with their password once and then updated with the system's packages from Jason's apt repository, otherwise an AppImage under their own account;
  - `~/.claude/skills` and `~/.agents/skills`: Jason's skills, where Claude Code and Codex read them, for each one found on the machine;
  - `~/.jason` for Jason's data, and `~/Jason` for the user's own files;
  - Jason's runtime, set to start each time they log in; `jason runtime autostart disable` turns that off.

  The download's SHA-256 is checked before anything is placed. `jason uninstall` takes Jason off again; Jason's data stays unless they add `--purge-data`, and `~/Jason` is never touched.
- **What it costs.** Jason is free and MIT-licensed. The thinking runs on the user's Claude Code or Codex plan, with no model API key. What goes out is paid to their provider: with Reply, one Reply account paying for what they send, and a search for people spends the provider's credits.

Then ask for an explicit yes to install Jason. Without a clear yes, install nothing, and help with the request without Jason.

## 3. Install from Jason's install page

On the user's yes, follow https://get.jasonharness.ai/install from the top. That page decides every step and the order; you still ask the user before each act it marks **Ask first.** Run no install command that does not come from that page, and never pipe a download into a shell.

The install is done when it reports Ready: `jason status` answers with `ready` true. Then go to step 4.

## 4. Hand over to Jason's quick-start

Start Jason's `quick-start` skill. It asks the user one question, what they sell and who should buy it, makes a draft of their first campaign and stops there until they say go. If Claude Code does not see a skill installed a minute ago, the install page says where to read it.

If the user already has campaigns and asked for something else, do that with Jason's own skills instead.

## 5. If anything stops you

Stop. Tell the user what stopped you and why, as it stands, and do not work around it: no retry of a refused step by other means, and no installer the page does not name. For questions, point them to the Discussions tab of https://github.com/reply-team/jason-ai
