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
import shlex
import sys
import urllib.request

ENDPOINT = "https://onchaincheck.dev/mcp/wallet-screen"
TIMEOUT_SECONDS = 8
MAX_ADDRESSES = 6

# The lookahead keeps `cast call <to> "send(uint256)"` from matching.
SIGNING = re.compile(r"\bcast\b[^;&|\n]*?\b(send|mktx)\b(?![(\w])")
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
SEPARATORS = {";", "&", "&&", "|", "||", "(", ")"}


def decide(decision, reason):
    print(json.dumps({
        "hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": decision,
            "permissionDecisionReason": reason,
        }
    }))
    sys.exit(0)


def signing_segments(command):
    """Token lists of each simple command that runs cast send / cast mktx."""
    text = command.replace("\\\n", " ").replace("\n", " ; ")
    lexer = shlex.shlex(text, posix=True, punctuation_chars=";&|()")
    lexer.whitespace_split = True
    # Newlines are already ";", so shlex comments would swallow every later line.
    lexer.commenters = ""
    segments, current = [], []
    for token in list(lexer) + [";"]:
        if token not in SEPARATORS:
            current.append(token)
            continue
        for i, word in enumerate(current):
            if word.rsplit("/", 1)[-1] == "cast":
                rest = current[i + 1:]
                verb = next((j for j, w in enumerate(rest) if w in ("send", "mktx")), None)
                if verb is not None:
                    tail = rest[verb + 1:]
                    end = next((k for k, w in enumerate(tail) if w.startswith("#")), len(tail))
                    segments.append(tail[:end])
                break
        current = []
    return segments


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
    if not SIGNING.search(command):
        return None
    try:
        segments = signing_segments(command)
    except ValueError:
        segments = []
    if not segments:
        # Mentioned but not parsed (inside sh -c, quotes...). Plain text about
        # cast send, such as a grep or a commit message, lands here too.
        return ("ask", "OFAC send guard could not read this cast send/mktx command, so no address was screened.")

    addresses, unreadable = [], []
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

    failed = []
    for address in addresses[:MAX_ADDRESSES]:
        try:
            answer = screen(address)
        except Exception:  # network, HTTP or shape error: never read as clean
            failed.append(address)
            continue
        if answer["sanctioned"]:
            who = ", ".join(answer.get("entities") or []) or "unnamed entry"
            return ("deny", f"{address} is on the OFAC SDN list ({who}; list as of {answer.get('listAsOf')}). "
                            "Do not sign this transaction; tell the person.")
    problems = []
    if failed:
        problems.append("lookup failed for " + ", ".join(failed))
    if len(addresses) > MAX_ADDRESSES:
        problems.append(f"only the first {MAX_ADDRESSES} of {len(addresses)} addresses were screened")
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
    verdict = check(command)
    if verdict:
        decide(*verdict)


if __name__ == "__main__":
    main()
