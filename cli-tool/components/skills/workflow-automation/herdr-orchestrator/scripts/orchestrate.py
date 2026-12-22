#!/usr/bin/env python3
"""Run other coding agents as sub-agents in the Herdr app. Python 3.8+, standard library only.

  orchestrate.py init --orchestrator claude [--agent NAME[=USE FOR]]... [--force]
  orchestrate.py agents                         who can take work, for what, and their limits
  orchestrate.py start AGENT NAME FOLDER [TASK] start a sub-agent (TASK from stdin if left out)
  orchestrate.py wait ID... [--answered]        until each one finishes or needs a person
  orchestrate.py send ID [TEXT]                 a follow-up for an idle sub-agent
  orchestrate.py result ID [--lines N]          what is on its screen
  orchestrate.py close ID...                    end it and its tab

Exit codes: 0 fine, 1 error, 3 a sub-agent needs a person, 4 still working (wait again).
"""
import argparse
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import time

# command, the name Herdr reports, arguments per permission level (first is the default), use.
# "own" means the program has no option to make it ask, so its own settings decide.
# "skip" turns approvals off, and the sandbox in Codex. Only a person writes it in the settings.
KNOWN = {
    "claude": (["claude"], "claude-code",
               {"ask": ["--permission-mode", "manual"], "edit": ["--permission-mode", "acceptEdits"],
                "skip": ["--dangerously-skip-permissions"]},
               "planning, reviews, careful multi-file changes"),
    "codex": (["codex", "--no-daemon"], "codex",
              {"ask": ["--sandbox", "read-only", "--ask-for-approval", "on-request"],
               "edit": ["--sandbox", "workspace-write", "--ask-for-approval", "on-request"],
               "skip": ["--dangerously-bypass-approvals-and-sandbox"]},
              "focused code changes, UI work"),
    "gemini": (["agy"], "antigravity",
               {"own": [], "edit": ["--mode", "accept-edits"],
                "skip": ["--dangerously-skip-permissions"]},
               "long documents, whole repositories, research"),
    "grok": (["grok"], "grok",
             {"ask": ["--permission-mode", "default"], "edit": ["--permission-mode", "acceptEdits"],
              "skip": ["--always-approve"]},
             "refactors, tests, second opinions"),
    "opencode": (["opencode", "--standalone"], "opencode", {"own": [], "skip": ["--auto"]},
                 "small tasks on the model you configured"),
}
READY_SECONDS = 60


def fail(message):
    sys.exit("orchestrate.py: " + message)


def config_path():
    base = os.environ.get("XDG_CONFIG_HOME") or os.path.expanduser("~/.config")
    return os.path.join(base, "herdr-orchestrator", "config.json")


def cache_dir():
    return os.environ.get("XDG_CACHE_HOME") or os.path.expanduser("~/.cache")


def load_config():
    # Only the user's own folder: a cloned repository must not choose commands to run.
    try:
        with open(config_path(), encoding="utf-8") as f:
            config = json.load(f)
    except FileNotFoundError:
        fail("no settings yet. Ask the person who leads and who helps, then run: init")
    except ValueError as e:
        fail("%s is not valid JSON: %s" % (config_path(), e))
    if not isinstance(config, dict) or not isinstance(config.get("agents"), dict):
        fail('%s needs an "agents" object' % config_path())
    return config


def command_for(name, agent):
    """The program and arguments for an agent, from the settings."""
    command, _, levels, _ = KNOWN.get(name, (None, None, {"own": []}, ""))
    command = agent.get("command") or command
    if not isinstance(command, list) or not command:
        fail('%s is not a built-in agent: give it a "command" list in the settings' % name)
    level = agent.get("permissions") or next(iter(levels))
    if level not in levels:
        fail('%s: "permissions" must be one of: %s' % (name, ", ".join(levels)))
    model = ["--model", agent["model"]] if agent.get("model") else []
    return command + levels[level] + model + list(agent.get("args") or []), level


def usage(name):
    """Highest used percentage among current limits, or None when unknown.

    Read from the cache of the agent-quota-statusline component, when installed."""
    try:
        with open(os.path.join(cache_dir(), "agent-quota", "quota.json"), encoding="utf-8") as f:
            readings = json.load(f)["agents"][name]["readings"]
        now = time.time()
        used = [r["used"] for r in readings
                if r.get("used") is not None and (r.get("resets_at") or 0) > now]
        return max(used) if used else None
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return None


def run(args):
    try:
        done = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                              encoding="utf-8", errors="replace", timeout=90)
    except FileNotFoundError:
        fail("%s was not found. This skill needs the Herdr app." % args[0])
    except subprocess.TimeoutExpired:
        fail("%s %s did not answer" % (args[0], args[1]))
    return done.returncode, done.stdout, done.stderr.strip()


def hc(*args):
    code, out, err = run(["hc"] + list(args))
    if code:
        fail("hc %s failed: %s" % (args[0], err or out.strip()))
    return out


def get(terminal):
    code, out, _ = run(["hc", "get", terminal])
    return json.loads(out) if code == 0 else None


def state(info):
    """(state, message): starting, blocked, working, idle, done, error or ended."""
    if not info or info.get("state") != "live":
        return "ended", ""
    reports = [info.get("status") or {}] + list((info.get("records") or {}).values())
    for report in reports:
        if report.get("state") == "blocked":
            return "blocked", report.get("msg") or report.get("kind") or ""
    return reports[0].get("state") or "starting", reports[0].get("msg") or ""


# One small file per sub-agent, so only terminals started here are ever closed.
def note_path(terminal):
    if not re.match(r"^t[0-9a-z]+$", terminal):
        fail("%s is not a sub-agent ID (they look like t7)" % terminal)
    return os.path.join(cache_dir(), "herdr-orchestrator", terminal + ".json")


def read_note(terminal, info=None):
    try:
        with open(note_path(terminal), encoding="utf-8") as f:
            note = json.load(f)
    except (OSError, ValueError):
        fail("%s was not started by this skill" % terminal)
    # Herdr can use an ID again: check it is still the same terminal.
    if info and info.get("created_ms") != note["created_ms"]:
        fail("%s is now a different terminal" % terminal)
    return note


def write_note(terminal, note):
    path = note_path(terminal)
    os.makedirs(os.path.dirname(path), mode=0o700, exist_ok=True)
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as f:
        json.dump(note, f)


def deliver(terminal, note, info):
    """Send the pending text. Only call this when the agent is ready for it."""
    note["turn"] = info["turn"]
    code, out, err = run(["hc", "send", terminal, note["pending"]])
    if code:
        fail("%s: sending failed: %s" % (terminal, err or out.strip()))
    note["pending"] = None
    write_note(terminal, note)


def step(terminal):
    """Move one sub-agent forward. Returns (state, message)."""
    info = get(terminal)
    now, message = state(info)
    if now == "ended":
        return now, message
    note = read_note(terminal, info)
    if note["pending"]:
        # Text typed into a start-up question is lost, so it waits for a ready agent.
        if now in ("idle", "done"):
            deliver(terminal, note, info)
            return "working", ""
        return (now if now in ("blocked", "error") else "starting"), message
    if now in ("idle", "done"):
        return ("done", message) if info["turn"] > note["turn"] else ("working", "")
    return now, message


def is_new_question(terminal):
    """Whether the open question differs from the last one reported. Remembers it."""
    info = get(terminal) or {}
    note = read_note(terminal)
    question = [info.get("status_ms"), info.get("status"), info.get("records")]
    if question == note.get("question"):
        return False
    note["question"] = question
    write_note(terminal, note)
    return True


def report(terminal, now, message):
    print(json.dumps({"id": terminal, "state": now, "message": message}, ensure_ascii=False))


def own_terminal():
    terminal = os.environ.get("HC_TERMINAL_ID")
    if not terminal:
        fail("run this from an agent inside the Herdr app")
    return terminal


def check_leader(config, info):
    labels = info.get("labels") or {}
    if labels.get("orchestrator.role") == "sub-agent":
        fail("sub-agents do not start other agents")
    leader = config.get("orchestrator")
    app = (info.get("status") or {}).get("app")
    expected = KNOWN[leader][1] if leader in KNOWN else None
    if app and expected and app != expected:
        fail("the settings say %s leads, and this is %s. Ask the person before changing it."
             % (leader, app))


def cmd_init(args):
    path = config_path()
    if os.path.exists(path) and not args.force:
        fail("%s already exists. Edit it, or use --force to replace it" % path)
    agents = {}
    if args.agent:
        for item in args.agent:
            name, _, use_for = item.partition("=")
            if name not in KNOWN:
                fail("%s is not built in. Known: %s" % (name, ", ".join(KNOWN)))
            agents[name] = {"use_for": use_for or KNOWN[name][3],
                            "permissions": next(iter(KNOWN[name][2]))}
    else:
        for name, (command, _, levels, use_for) in KNOWN.items():
            if name != args.orchestrator and shutil.which(command[0]):
                agents[name] = {"use_for": use_for, "permissions": next(iter(levels))}
    if not agents:
        fail("no other agent is installed")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump({"orchestrator": args.orchestrator, "switch_above": 90, "show": "tab",
                   "agents": agents}, f, indent=2, ensure_ascii=False)
        f.write("\n")
    print(path)


def cmd_agents(args):
    config = load_config()
    limit = config.get("switch_above", 90)
    rows = []
    for name, agent in config["agents"].items():
        used = usage(name)
        command, level = command_for(name, agent)
        program = command[0]
        available = "yes"
        if not shutil.which(program):
            available = "no: %s is not installed" % program
        elif used is not None and used >= limit:
            available = "no: near its limit"
        rows.append({"agent": name, "available": available,
                     "used": "unknown" if used is None else "%d%%" % round(used),
                     "permissions": level,
                     "use_for": agent.get("use_for", "")})
    print(json.dumps({"orchestrator": config.get("orchestrator"), "agents": rows},
                     indent=2, ensure_ascii=False))


def cmd_start(args):
    config = load_config()
    parent = own_terminal()
    me = get(parent) or fail("Herdr does not know this terminal")
    check_leader(config, me)
    if args.agent not in config["agents"]:
        fail("%s is not in the settings. Configured: %s" % (args.agent, ", ".join(config["agents"])))
    agent = config["agents"][args.agent]
    command, _ = command_for(args.agent, agent)
    if not shutil.which(command[0]):
        fail("%s is not installed" % command[0])
    used, limit = usage(args.agent), config.get("switch_above", 90)
    if used is not None and used >= limit and not args.ignore_limit:
        fail("%s has used %d%% of a limit. Pick another agent, or add --ignore-limit if the "
             "person agrees" % (args.agent, round(used)))
    folder = os.path.abspath(os.path.expanduser(args.folder))
    if not os.path.isdir(folder):
        fail("folder not found: " + folder)
    task = (args.task if args.task is not None else sys.stdin.read()).strip()
    if not task:
        fail("the task is empty")

    slug = re.sub(r"[^a-z0-9]+", "-", args.name.lower()).strip("-")[:24] or args.agent
    labels = ["orchestrator.role=sub-agent"]
    tab = None
    space = (me.get("labels") or {}).get("herdr.space")
    if config.get("show", "tab") == "tab" and space:
        # A tab ID Herdr has not seen makes it open a tab for this terminal.
        tab = "tborch" + secrets.token_hex(8)
        labels += ["herdr.space=" + space, "herdr.tab=" + tab]
    launch = ["run", "--bg", "--json", "--name", "%s-%s" % (slug, secrets.token_hex(2)),
              "--cwd", folder]
    for label in labels:
        launch += ["--label", label]
    terminal = json.loads(hc(*(launch + ["--"] + command)))["address"]
    write_note(terminal, {
        "agent": args.agent, "name": args.name, "turn": 0, "created_ms": get(terminal)["created_ms"],
        "pending": task + "\n\nWork only on this task and only in this folder. Do not start other "
                   "agents. Finish with a short summary: what you changed, what you checked, and "
                   "anything left open."})

    deadline = time.time() + READY_SECONDS
    renamed = tab is None
    now, message = "starting", ""
    while time.time() < deadline:
        if not renamed:
            renamed = run(["herdr-app", "do", "tab.rename", "--id", tab, "--name", args.name])[0] == 0
        now, message = step(terminal)
        if now not in ("starting",) and renamed:
            break
        time.sleep(1)
    report(terminal, now, message)
    if now == "blocked":
        is_new_question(terminal)
        print("%s needs the person before it can start. Its task is saved and goes out on the "
              "next wait." % args.name, file=sys.stderr)
        return 3
    return 1 if now in ("ended", "error") else 0


def cmd_wait(args):
    left = list(dict.fromkeys(args.id))
    for terminal in left:
        read_note(terminal)
    result = 0
    deadline = time.time() + args.timeout
    while left:
        for terminal in list(left):
            now, message = step(terminal)
            if now == "blocked" and not is_new_question(terminal) and args.answered:
                continue
            if now in ("done", "blocked", "error", "ended"):
                report(terminal, now, message)
                left.remove(terminal)
                result = max(result, {"done": 0, "blocked": 3}.get(now, 1))
        if left and time.time() >= deadline:
            for terminal in left:
                report(terminal, *step(terminal))
            return result or 4  # a question or an error matters more than "still working"
        if left:
            time.sleep(1)
    return result


def cmd_send(args):
    info = get(args.id)
    note = read_note(args.id, info)
    now, message = step(args.id)
    if now != "done":
        fail("%s is %s%s. Nothing was sent." % (args.id, now, ": " + message if message else ""))
    note["pending"] = (args.text if args.text is not None else sys.stdin.read()).strip()
    if not note["pending"]:
        fail("the message is empty")
    deliver(args.id, note, info)
    report(args.id, "working", "")


def cmd_result(args):
    read_note(args.id, get(args.id))
    print(hc("read", "--lines", str(args.lines), args.id).rstrip())


def cmd_close(args):
    for terminal in args.id:
        info = get(terminal)
        read_note(terminal, info)
        if info and info.get("state") == "live":
            hc("kill", terminal)
        run(["hc", "rm", terminal])
        os.remove(note_path(terminal))
        report(terminal, "closed", "")


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    p = commands.add_parser("init")
    p.add_argument("--orchestrator", required=True, choices=list(KNOWN))
    p.add_argument("--agent", action="append", metavar="NAME[=USE FOR]")
    p.add_argument("--force", action="store_true")
    commands.add_parser("agents")
    p = commands.add_parser("start")
    for name in ("agent", "name", "folder"):
        p.add_argument(name)
    p.add_argument("task", nargs="?")
    p.add_argument("--ignore-limit", action="store_true")
    p = commands.add_parser("wait")
    p.add_argument("id", nargs="+")
    p.add_argument("--answered", action="store_true",
                   help="the person was told: skip questions already reported, still report new ones")
    p.add_argument("--timeout", type=float, default=100)
    p = commands.add_parser("send")
    p.add_argument("id")
    p.add_argument("text", nargs="?")
    p = commands.add_parser("result")
    p.add_argument("id")
    p.add_argument("--lines", type=int, default=60)
    p = commands.add_parser("close")
    p.add_argument("id", nargs="+")
    args = parser.parse_args()
    sys.exit(globals()["cmd_" + args.command](args) or 0)


if __name__ == "__main__":
    main()
