#!/usr/bin/env python3
"""
Agent Quota Statusline for Claude Code

The first line is this session: model, folder, context, and Claude's 5-hour and
weekly limits. Below it is what you have left with the other AI services you
use, so you can see which one still has room before handing it work.

  Opus 5.5 | my-app | ctx 42% | 5h 31% (2h) | wk 12% (4d)
  codex 5h 8% wk 1% | gemini 5h 0% wk 2% | grok wk 16% | deepseek $12.40

Percentages are how much is used. Amounts are the balance left. Only services
set up on this machine are shown:

  Service     Shown when                     Read from
  codex       ~/.codex/sessions exists       last rate_limits in the local logs
  gemini      agy (Antigravity CLI) on PATH  agy usage --json
  grok        grok on PATH                   grok usage --json
  minimax     MINIMAX_API_KEY is set         api.minimax.io    (M Plan usage)
  deepseek    DEEPSEEK_API_KEY is set        api.deepseek.com  (balance)
  kimi        MOONSHOT_API_KEY is set        api.moonshot.ai   (balance)
  openrouter  OPENROUTER_API_KEY is set      openrouter.ai     (key limit or balance)

Network and secrets: each API key is read from the environment and sent only to
its own provider's HTTPS address above, in one GET request (two for OpenRouter
keys without a limit). Redirects are refused. Keys are never printed or saved.
The agy and grok commands use your existing sign-in and don't receive the keys. To skip a service, so it
is neither contacted nor shown: AGENT_QUOTA_HIDE=openrouter,deepseek

The status line never waits for any of this. It prints from a cache holding
only percentages, balances and times (~/.cache/agent-quota/quota.json), which a
background process refreshes when it is older than 5 minutes.

A "?" means the number is not confirmed: "0%?" is a window that has reset since
the last reading, and a "?" after the service is a reading that could not be
refreshed for 30 minutes (dropped after a day) or a Codex log over a day old.

Python 3.8+, no dependencies. Set NO_COLOR=1 to turn colors off.
"""

import json
import os
import shutil
import subprocess
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path

CACHE_DIR = Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache") / "agent-quota"
CACHE = CACHE_DIR / "quota.json"
LOCK = CACHE_DIR / "lock"
REFRESH_AFTER = 5 * 60
STALE_AFTER = 30 * 60
DROP_AFTER = 24 * 60 * 60
LOCK_EXPIRES = 120
COMMAND_TIMEOUT = 40
REQUEST_TIMEOUT = 10
TAIL_BYTES = 1024 * 1024
PER_LINE = 4
KEY_NAMES = ("MINIMAX_API_KEY", "DEEPSEEK_API_KEY", "MOONSHOT_API_KEY", "OPENROUTER_API_KEY")


# ---- reading each agent's usage ------------------------------------------
# Each reader returns None or a list of readings. A reading is either
# {"label", "used", "resets_at"} for a limit or {"balance", "currency"}.
# Codex adds "logged", the time of the log file it came from.

def number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def epoch(value):
    """Epoch seconds from a number or an ISO 8601 string."""
    if number(value):
        return value
    if isinstance(value, str) and value:
        try:
            return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
        except ValueError:
            return None
    return None


def find_key(node, key):
    """First dict stored under `key`, at any depth."""
    stack = [node]
    while stack:
        item = stack.pop()
        if isinstance(item, dict):
            if isinstance(item.get(key), dict):
                return item[key]
            stack.extend(item.values())
        elif isinstance(item, list):
            stack.extend(item)
    return None


def window_label(minutes):
    if not number(minutes):
        return "used"
    if minutes == 10080:
        return "wk"
    return f"{minutes / 60:.0f}h" if minutes < 1440 else f"{minutes / 1440:.0f}d"


def codex_sessions():
    return Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex") / "sessions"


def read_codex():
    logs = []
    for path in codex_sessions().glob("*/*/*/*.jsonl"):
        try:
            logs.append((path.stat().st_mtime, path))
        except OSError:
            continue
    for modified, path in sorted(logs, reverse=True)[:5]:
        try:
            with open(path, "rb") as handle:
                handle.seek(0, os.SEEK_END)
                handle.seek(max(0, handle.tell() - TAIL_BYTES))
                lines = handle.read().decode("utf-8", errors="replace").splitlines()
        except OSError:
            continue
        for line in reversed(lines):
            if '"rate_limits"' not in line:
                continue
            try:
                limits = find_key(json.loads(line), "rate_limits")
            except ValueError:
                continue
            if not limits or limits.get("limit_id") not in (None, "codex"):
                continue
            windows = []
            for name in ("primary", "secondary"):
                window = limits.get(name) or {}
                if number(window.get("used_percent")):
                    windows.append({
                        "label": window_label(window.get("window_minutes")),
                        "used": window["used_percent"],
                        "resets_at": epoch(window.get("resets_at")),
                        "logged": modified,
                    })
            if windows:
                return windows
    return None


def run_json(command, *args):
    program = shutil.which(command)
    if not program:
        return None
    # These commands have their own sign-in and don't need the other providers' keys.
    env = {name: value for name, value in os.environ.items() if name.upper() not in KEY_NAMES}
    try:
        result = subprocess.run(
            [program, *args], env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, timeout=COMMAND_TIMEOUT)
        return json.loads(result.stdout.decode("utf-8", errors="replace"))
    except (OSError, ValueError, subprocess.SubprocessError):
        return None


def read_gemini():
    reply = run_json("agy", "usage", "--json") or {}
    groups = ((reply.get("command") or {}).get("data") or {}).get("groups") or []
    windows = []
    for group in groups:
        if not str(group.get("name", "")).startswith("Gemini"):
            continue
        for bucket in group.get("buckets") or []:
            left = bucket.get("remaining_fraction")
            if number(left):
                window = str(bucket.get("window", ""))
                windows.append({
                    "label": "wk" if window == "weekly" else window or "used",
                    "used": (1 - left) * 100,
                    "resets_at": epoch(bucket.get("reset_time")),
                })
    return sorted(windows, key=lambda item: item["label"] == "wk") or None


def read_grok():
    reply = run_json("grok", "usage", "--json") or {}
    used = reply.get("usedPercent")
    if reply.get("status") != "ok" or not number(used):
        return None
    period = reply.get("period")
    return [{
        "label": "wk" if period == "weekly" else str(period or "used"),
        "used": used,
        "resets_at": epoch(reply.get("resetsAt")),
    }]


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """Refuse redirects, so a key can't be passed on to another address."""

    def redirect_request(self, *args, **kwargs):
        return None


def get_json(url, key_name):
    """GET with the key as a bearer token. None on any failure."""
    key = os.environ.get(key_name, "").strip()
    try:
        request = urllib.request.Request(url, headers={
            "Authorization": f"Bearer {key}",
            "Accept": "application/json",
            "User-Agent": "agent-quota-statusline",
        })
        opener = urllib.request.build_opener(NoRedirect)
        with opener.open(request, timeout=REQUEST_TIMEOUT) as response:
            reply = json.load(response)
        return reply if isinstance(reply, dict) else None
    except (OSError, ValueError):
        return None


def read_deepseek():
    # https://api-docs.deepseek.com/api/get-user-balance
    reply = get_json("https://api.deepseek.com/user/balance", "DEEPSEEK_API_KEY") or {}
    return [{"balance": float(item["total_balance"]), "currency": item["currency"]}
            for item in reply.get("balance_infos") or []] or None


def read_kimi():
    # https://platform.kimi.ai/docs/api/balance (international accounts, in USD)
    reply = get_json("https://api.moonshot.ai/v1/users/me/balance", "MOONSHOT_API_KEY") or {}
    balance = (reply.get("data") or {}).get("available_balance")
    return [{"balance": balance, "currency": "USD"}] if number(balance) else None


def read_minimax():
    # https://platform.minimax.io/docs/m-plan/usage-rules
    reply = get_json("https://api.minimax.io/backend/account/token_plan/remains_percent",
                     "MINIMAX_API_KEY") or {}
    windows = []
    for pool in (reply.get("model_remains") or [])[:1]:
        for label, name, reset in (("5h", "current_interval", "end_time"),
                                   ("wk", "current_weekly", "weekly_end_time")):
            used = pool.get(f"{name}_used_percent")
            if used is None or pool.get(f"{name}_status") == 3:  # 3 = no limit
                continue
            total = float(str(pool.get(f"{name}_total_percent") or "100").rstrip("%"))
            resets_at = pool.get(reset)
            windows.append({
                "label": label,
                "used": float(str(used).rstrip("%")) / total * 100,
                "resets_at": resets_at / 1000 if number(resets_at) else None,
            })
    return windows or None


def read_openrouter():
    # https://openrouter.ai/docs/api-reference/limits
    key = (get_json("https://openrouter.ai/api/v1/key", "OPENROUTER_API_KEY") or {}).get("data")
    if not key:
        return None
    limit, left = key.get("limit"), key.get("limit_remaining")
    if number(limit) and limit > 0 and number(left):
        labels = {"daily": "day", "weekly": "wk", "monthly": "mo"}
        budget = key.get("effective_budget") or {}
        own_limit = budget.get("scope") == "key_limit"
        return [{
            "label": labels.get(key.get("limit_reset"), "limit"),
            "used": (1 - left / limit) * 100,
            "resets_at": epoch(budget.get("resets_at")) if own_limit else None,
        }]
    # No limit on this key: show the account balance if the key may read it.
    reply = get_json("https://openrouter.ai/api/v1/credits", "OPENROUTER_API_KEY") or {}
    credits = reply.get("data") or {}
    bought, spent = credits.get("total_credits"), credits.get("total_usage")
    if number(bought) and number(spent):
        return [{"balance": bought - spent, "currency": "USD"}]
    return None


def has_key(name):
    return lambda: bool(os.environ.get(name, "").strip())


# name, whether it is set up on this machine, how to read it
SERVICES = (
    ("codex", lambda: codex_sessions().is_dir(), read_codex),
    ("gemini", lambda: shutil.which("agy"), read_gemini),
    ("grok", lambda: shutil.which("grok"), read_grok),
    ("minimax", has_key("MINIMAX_API_KEY"), read_minimax),
    ("deepseek", has_key("DEEPSEEK_API_KEY"), read_deepseek),
    ("kimi", has_key("MOONSHOT_API_KEY"), read_kimi),
    ("openrouter", has_key("OPENROUTER_API_KEY"), read_openrouter),
)


def active_services():
    hidden = {name.strip().lower() for name in os.environ.get("AGENT_QUOTA_HIDE", "").split(",")}
    return [(name, read) for name, is_set_up, read in SERVICES
            if name not in hidden and is_set_up()]


# ---- cache ----------------------------------------------------------------

def load_cache():
    try:
        with open(CACHE, encoding="utf-8") as handle:
            cache = json.load(handle)
        return cache if isinstance(cache, dict) else {}
    except (OSError, ValueError):
        return {}


def take_lock():
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    try:
        if time.time() - LOCK.stat().st_mtime > LOCK_EXPIRES:
            LOCK.unlink()
    except OSError:
        pass
    try:
        os.close(os.open(str(LOCK), os.O_CREAT | os.O_EXCL | os.O_WRONLY))
        return True
    except OSError:
        return False


def safely(read):
    """Run one reader. An unexpected format must not lose the others."""
    try:
        return read()
    except Exception:
        return None


def refresh():
    if not take_lock():
        return
    try:
        agents = load_cache().get("agents")
        agents = agents if isinstance(agents, dict) else {}
        services = active_services()
        with ThreadPoolExecutor(max_workers=len(SERVICES)) as pool:
            readings = list(pool.map(safely, [read for _, read in services]))
        for (name, _), reading in zip(services, readings):
            if reading:
                agents[name] = {"checked": time.time(), "readings": reading}
        temporary = CACHE.with_suffix(".tmp")
        with open(temporary, "w", encoding="utf-8") as handle:
            json.dump({"updated": time.time(), "agents": agents}, handle)
        os.replace(temporary, CACHE)
    finally:
        try:
            LOCK.unlink()
        except OSError:
            pass


def refresh_in_background():
    options = {"start_new_session": True}
    if os.name == "nt":
        options = {"creationflags": subprocess.CREATE_NO_WINDOW}
    try:
        subprocess.Popen(
            [sys.executable, os.path.abspath(__file__), "--refresh"],
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL, **options)
    except OSError:
        pass


# ---- display --------------------------------------------------------------

def paint(text, code):
    return text if os.environ.get("NO_COLOR") else f"\033[{code}m{text}\033[0m"


def percent(used):
    code = "31" if used >= 80 else "33" if used >= 50 else "32"
    return paint(f"{used:.0f}%", code)


def money(amount, currency):
    symbol = {"USD": "$", "CNY": "\u00a5"}.get(currency)
    text = f"{symbol}{amount:.2f}" if symbol else f"{amount:.2f} {currency}"
    return paint(text, "31" if amount < 1 else "32")


def time_left(resets_at, now):
    if not number(resets_at) or resets_at <= now:
        return ""
    minutes = int(resets_at - now) // 60
    if minutes >= 1440:
        text = f"{minutes // 1440}d"
    elif minutes >= 60:
        text = f"{minutes // 60}h"
    else:
        text = f"{minutes}m"
    return " " + paint(f"({text})", "2")


def session_line(data, now):
    parts = []
    model = (data.get("model") or {}).get("display_name")
    if model:
        parts.append(paint(model, "1;36"))
    folder = (data.get("workspace") or {}).get("current_dir") or data.get("cwd")
    if folder:
        parts.append(paint(os.path.basename(os.path.normpath(folder)), "34"))
    context = (data.get("context_window") or {}).get("used_percentage")
    if number(context):
        parts.append(f"ctx {percent(context)}")
    limits = data.get("rate_limits") or {}
    for key, label in (("five_hour", "5h"), ("seven_day", "wk")):
        window = limits.get(key) or {}
        used = window.get("used_percentage")
        if number(used):
            left = time_left(epoch(window.get("resets_at")), now)
            parts.append(f"{label} {percent(used)}{left}")
    return " | ".join(parts) or "Claude"


def service_text(name, entry, now):
    text = name
    old = now - entry["checked"] > STALE_AFTER
    for reading in entry["readings"]:
        old = old or now - reading.get("logged", now) > DROP_AFTER
        if "balance" in reading:
            text += f" {money(reading['balance'], reading['currency'])}"
            continue
        resets_at = reading.get("resets_at")
        if number(resets_at) and resets_at <= now:
            # The window started over. Use since then is not known.
            text += f" {reading['label']} {paint('0%?', '2')}"
        else:
            text += f" {reading['label']} {percent(reading['used'])}"
    if old:
        text += paint("?", "2")
    return text


def service_lines(cache, now):
    agents = cache.get("agents")
    agents = agents if isinstance(agents, dict) else {}
    parts = []
    for name, _ in active_services():
        try:
            if now - agents[name]["checked"] <= DROP_AFTER:
                parts.append(service_text(name, agents[name], now))
        except (KeyError, TypeError, ValueError):  # not read yet, or a damaged cache
            continue
    return [" | ".join(parts[i:i + PER_LINE]) for i in range(0, len(parts), PER_LINE)]


def main():
    if "--refresh" in sys.argv[1:]:
        refresh()
        return
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    try:
        data = json.load(sys.stdin)
    except ValueError:
        data = {}
    if not isinstance(data, dict):
        data = {}

    now = time.time()
    cache = load_cache()
    updated = cache.get("updated")
    if not number(updated) or now - updated > REFRESH_AFTER:
        refresh_in_background()

    print(session_line(data, now))
    for line in service_lines(cache, now):
        print(line)


if __name__ == "__main__":
    main()
