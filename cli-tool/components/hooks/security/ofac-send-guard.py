#!/usr/bin/env python3
"""
OFAC Send Guard (PreToolUse)

Before Claude signs a transaction with Foundry (cast send, cast mktx), screens
the literal EVM addresses in that command against the US Treasury OFAC SDN list.

  listed address                      -> deny
  nothing to screen, recipient behind
  a variable or ENS name, command it
  cannot read, or lookup failed       -> ask the person
  all literal addresses not listed    -> say nothing (normal permissions apply)

Lookup: the free `ofac_check` tool on the OnchainCheck MCP server
(https://onchaincheck.dev/mcp/wallet-screen). No API key, wallet or payment.
Only the addresses are sent, never the command, keys or RPC URL.

Not caught: addresses packed inside raw calldata, scripts (forge script, viem,
web3.py), other wallets' CLIs and deliberately obfuscated commands. It reads
command text, so it is a guard against mistakes, not a sandbox or a compliance
program.
"""

import json
import re
import sys
import time
import urllib.request

ENDPOINT = "https://onchaincheck.dev/mcp/wallet-screen"
TIMEOUT_SECONDS = 8
# All lookups together; kept under the hook's own 60 s timeout.
BUDGET_SECONDS = 40

CAST = re.compile(r"\bcast\b")
# Raw-text form of cast send/mktx, used only for text the parser can't split
# (a quoted `sh -c "..."`, an open quote). `s` and `m` are cast's aliases for
# send and mktx and may follow cast's own options (`cast -v s`, `cast --json m`).
# The lookahead keeps `cast call <to> "send(uint256)"` from matching.
SIGNING = re.compile(r"""\bcast\b(?:[^;&|\n]*?\s['"]?(?:send|mktx)|(?:\s+-\S+(?:\s+[^\s;&|]+)?)*?\s+['"]?[sm]['"]?)(?=\s|$|['"])""")
VERBS = {"send", "mktx"}
ALIASES = {"s", "m"}
# Exactly 40 hex digits: a 64-digit private key or hash never matches.
ADDRESS = re.compile(r"(?<![0-9A-Za-z])0x[0-9a-fA-F]{40}(?![0-9A-Za-z])")
# Options whose value is not a recipient or call argument, so a variable there is fine.
VALUE_FLAGS = {
    "--rpc-url", "-r", "--private-key", "--account", "--keystore", "--password",
    "--password-file", "--mnemonic", "--mnemonic-passphrase", "--mnemonic-index",
    "--mnemonic-derivation-path", "--from", "-f", "--etherscan-api-key", "-e",
    "--chain", "-c", "--gas-limit", "--gas-price", "--priority-gas-price",
    "--nonce", "--value", "--confirmations", "--timeout", "--jwt-secret",
    "--rpc-headers",
}
# One lexical piece of a shell command; quoted text never acts as an operator.
PIECE = re.compile(r"""
    (?P<space>[ \t\r]+)
  | (?P<operator>[;&|()\n])
  | '(?P<single>[^']*)'
  | "(?P<double>(?:\\.|[^"\\])*)"
  | \\(?P<escaped>.)
  | (?P<plain>[^ \t\r\n;&|()'"\\]+)
""", re.X | re.S)


def decide(decision, reason):
    print(json.dumps({
        "hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": decision,
            "permissionDecisionReason": reason,
        }
    }))
    sys.exit(0)


def simple_commands(command):
    """The words of each simple command. Raises ValueError on an open quote."""
    commands, words, word, position, comment = [], [], None, 0, False
    while position < len(command):
        if comment:
            end = command.find("\n", position)
            position = len(command) if end < 0 else end
            comment = False
            continue
        piece = PIECE.match(command, position)
        if not piece:
            raise ValueError("unterminated quote or escape")
        position = piece.end()
        kind = piece.lastgroup
        if kind == "plain" and word is None and piece[kind].startswith("#"):
            comment = True
        elif kind in ("space", "operator"):
            if word is not None:
                words.append(word)
                word = None
            if kind == "operator" and words:
                commands.append(words)
                words = []
        else:
            word = (word or "") + piece[kind]
    if word is not None:
        words.append(word)
    if words:
        commands.append(words)
    return commands


def signing_verb(rest):
    """Index of send/mktx (or its alias s/m) among the words after `cast`, or None.

    The verb counts only where cast's subcommand can stand: after nothing but
    options and their values, and not as the value of a known option
    (`cast --account s call`). Any other word right after an option is taken
    as a possible value, so an unknown option with a value can't hide the verb.
    """
    prefix_ok, after_option = True, False
    for j, word in enumerate(rest):
        is_value = j > 0 and rest[j - 1] in VALUE_FLAGS
        if (word in VERBS or word in ALIASES) and prefix_ok and not is_value:
            return j
        if word.startswith("-"):
            after_option = "=" not in word
        elif after_option:
            after_option = False
        else:
            prefix_ok = False
    return None


def signing_segments(command):
    """(arguments of each cast send/mktx, whether one is hidden inside a quoted string)."""
    segments, hidden = [], False
    for words in simple_commands(command):
        hidden = hidden or any(SIGNING.search(w) for w in words)
        for i, word in enumerate(words):
            if word.rsplit("/", 1)[-1] == "cast":
                rest = words[i + 1:]
                verb = signing_verb(rest)
                if verb is not None:
                    segments.append(rest[verb + 1:])
                break
    return segments, hidden


def call_arguments(tokens):
    """The tokens that can name a recipient: everything but option values."""
    kept, skip = [], False
    for token in tokens:
        if skip:
            skip = False
        elif token.startswith("-"):
            skip = token in VALUE_FLAGS
        else:
            kept.append(token)
    return kept


def lookup(address):
    """The ofac_check answer for one address. Raises if it cannot be had."""
    body = json.dumps({
        "jsonrpc": "2.0", "id": 1, "method": "tools/call",
        "params": {"name": "ofac_check", "arguments": {"address": address}},
    }).encode()
    request = urllib.request.Request(ENDPOINT, data=body, headers={
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
        "User-Agent": "ofac-send-guard",
    })
    with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
        result = json.load(response)["result"]
    if result.get("isError"):
        raise ValueError("ofac_check returned an error")
    answer = json.loads(result["content"][0]["text"])
    if not isinstance(answer.get("sanctioned"), bool):
        raise ValueError("ofac_check answer has no verdict")
    return answer


def check(command, screen=lookup):
    """(decision, reason), or None to leave the command to normal permissions."""
    command = command.replace("\\\r\n", "").replace("\\\n", "")
    if not CAST.search(command):
        return None
    try:
        segments, hidden = signing_segments(command)
    except ValueError:
        segments, hidden = [], bool(SIGNING.search(command))
    if not segments and not hidden:
        return None  # cast, but not send/mktx (cast call, cast balance...)
    if not segments:
        # Mentioned but not parsed (inside sh -c, quotes...). Plain text about
        # cast send, such as a grep or a commit message, lands here too.
        return ("ask", "OFAC send guard could not read this cast send/mktx command, so no address was screened.")

    addresses, unreadable = [], []
    if hidden:
        unreadable.append("a cast command inside a quoted string")
    for tokens in segments:
        arguments = call_arguments(tokens)
        if "--create" in tokens:
            arguments = [a for a in arguments if ADDRESS.search(a)]
        unreadable += [a for a in arguments if "$" in a or "`" in a or a.lower().endswith(".eth")]
        found = [m for a in arguments for m in ADDRESS.findall(a)]
        if not found and "--create" not in tokens:
            unreadable.append("a command with no literal address")
        addresses += found
    addresses = list(dict.fromkeys(addresses))

    failed, skipped, deadline = [], 0, time.monotonic() + BUDGET_SECONDS
    for address in addresses:
        if time.monotonic() >= deadline:
            skipped += 1
            continue
        try:
            answer = screen(address)
            listed = answer["sanctioned"]
            if listed:
                who = ", ".join(str(e) for e in answer.get("entities") or []) or "unnamed entry"
        except Exception:  # network, HTTP or shape error: never read as clean
            failed.append(address)
            continue
        if listed:
            return ("deny", f"{address} is on the OFAC SDN list ({who}; list as of {answer.get('listAsOf')}). "
                            "Do not sign this transaction; tell the person.")
    problems = []
    if failed:
        problems.append("lookup failed for " + ", ".join(failed))
    if skipped:
        problems.append(f"time ran out with {skipped} of {len(addresses)} addresses not screened")
    if unreadable:
        problems.append("not screened: " + ", ".join(dict.fromkeys(unreadable)))
    if problems:
        return ("ask", "OFAC send guard: " + "; ".join(problems) + ".")
    return None


def main():
    try:
        event = json.load(sys.stdin)
        command = event["tool_input"]["command"]
        if not isinstance(command, str):
            raise TypeError
    except Exception:
        decide("ask", "OFAC send guard could not read the hook input.")
    try:
        verdict = check(command)
    except Exception:
        decide("ask", "OFAC send guard failed, so no address was screened.")
    if verdict:
        decide(*verdict)


if __name__ == "__main__":
    main()
