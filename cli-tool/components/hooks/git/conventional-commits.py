#!/usr/bin/env python3
import json
import sys
import re

try:
    input_data = json.load(sys.stdin)
except json.JSONDecodeError as e:
    print(f"Error: Invalid JSON input: {e}", file=sys.stderr)
    sys.exit(1)

tool_name = input_data.get("tool_name", "")
tool_input = input_data.get("tool_input", {})
command = tool_input.get("command", "")

# Only validate git commit commands
if tool_name != "Bash" or "git commit" not in command:
    sys.exit(0)

# Extract commit message from the first -m flag (later ones are body paragraphs)
# Formats: -m "$(cat <<'EOF' ... EOF)" with any delimiter, then -m "message" or -m 'message'
# A command can go on after a backslash at the end of a line, but the next line alone is another command
# The heredoc goes first because its opening quote also matches the quoted format
match = re.search(
    r'git commit(?:\\\r?\n|.)*?-m(?:\\\r?\n|\s)+(?:'
    r'"?\$\(cat\s*<<-?\s*(?P<quote>["\']?)(?P<end>\w+)(?P=quote)\s*\n(?P<heredoc>[\s\S]+?)\n\t*(?P=end)\b'
    r'|["\'](?P<quoted>[^"\']+)["\'])',
    command
)
if not match:
    sys.exit(0)  # Can't extract message, allow it
commit_msg = (match['heredoc'] or match['quoted']).strip()

# Check if message follows Conventional Commits format
# Format: type(scope)?!?: description (the ! marks a breaking change)
# Types: feat, fix, docs, style, refactor, perf, test, chore, ci, build, revert
conventional_pattern = r'^(feat|fix|docs|style|refactor|perf|test|chore|ci|build|revert)(\(.+\))?!?:\s.+'

if not re.match(conventional_pattern, commit_msg):
    reason = f"""❌ Invalid commit message format

Your message: {commit_msg}

Commit messages must follow Conventional Commits:
  type(scope): description

Types:
  feat:     New feature
  fix:      Bug fix
  docs:     Documentation changes
  style:    Code style changes (formatting)
  refactor: Code refactoring
  perf:     Performance improvements
  test:     Adding or updating tests
  chore:    Maintenance tasks
  ci:       CI/CD changes
  build:    Build system changes
  revert:   Revert previous commit

Examples:
  ✅ feat: add user authentication
  ✅ feat(auth): implement JWT tokens
  ✅ fix: resolve memory leak in parser
  ✅ fix(api): handle null responses
  ✅ docs: update API documentation
  ✅ feat(api)!: remove v1 endpoints (breaking change)

Invalid:
  ❌ Added new feature (no type)
  ❌ feat:add feature (missing space after colon)
  ❌ feature: add login (wrong type, use 'feat')

💡 Tip: Start your message with one of the types above followed by a colon and space."""

    output = {
        "hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": "deny",
            "permissionDecisionReason": reason
        }
    }
    print(json.dumps(output))
    sys.exit(0)

# Allow the command
sys.exit(0)
