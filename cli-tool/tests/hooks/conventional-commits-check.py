#!/usr/bin/env python3
"""Self-check for the conventional-commits hook: each command goes in on stdin, as Claude Code sends it."""
import json
import os
from pathlib import Path
import subprocess
import sys

hook = Path(__file__).resolve().parents[2] / 'components/hooks/git/conventional-commits.py'


def denied(command):
    data = json.dumps({'tool_name': 'Bash', 'tool_input': {'command': command}})
    run = subprocess.run([sys.executable, str(hook)], input=data, capture_output=True, encoding='utf-8', env={**os.environ, 'PYTHONIOENCODING': 'utf-8'})
    assert run.returncode == 0, run
    return bool(run.stdout) and json.loads(run.stdout)['hookSpecificOutput']['permissionDecision'] == 'deny'


def heredoc(message, marker="'EOF'"):
    return f'git commit -m "$(cat <<{marker}\n{message}\nEOF\n)"'


# Quoted messages.
assert not denied('git commit -m "feat: add login"')
assert not denied("git commit -m 'fix(api): handle null responses'")
assert denied('git commit -m "Added new feature"')
assert denied('git commit -m "feat:add feature"')

# Heredoc messages: the message is checked, not the $(cat <<'EOF' around it.
assert not denied(heredoc('fix: handle empty input\n\nExplains why.'))
assert not denied(heredoc('fix(ui): keep "quoted" words', 'EOF'))
assert not denied('git add -A && ' + heredoc('docs: update README'))
assert denied(heredoc('Added new feature'))

# Other ways to write the delimiter.
for start, end in (('<< EOF', 'EOF'), ("<< 'EOF'", 'EOF'), ('<<-EOF', '\tEOF'), ('<<"MSG"', 'MSG')):
    command = 'git commit -m "$(cat %s\n%s\n%s\n)"'
    assert not denied(command % (start, 'fix: handle empty input', end)), start
    assert denied(command % (start, 'Added new feature', end)), start

# A command split over lines with a backslash.
for split in ('git commit \\\n  -m %s', 'git commit --no-verify \\\n  --signoff \\\n  -m %s', 'git commit -m \\\n  %s'):
    assert denied(split % '"Added new feature"'), split
    assert not denied(split % '"feat: add login"'), split
    assert denied(split % heredoc('Added new feature').removeprefix('git commit -m ')), split
# Without the backslash, the next line is another command.
assert not denied('git commit --amend --no-edit\ngit tag v1 -m "Version 1"')

# In a chained command, the first commit is the one checked, not a later one.
assert denied('git commit -m "Added new feature" && ' + heredoc('fix: handle empty input'))

# Only the first -m is the subject: the next ones are body paragraphs, in any format.
body = heredoc('Plain words about the change.').removeprefix('git commit')
assert not denied('git commit -m "fix: keep the subject"' + body)
assert denied('git commit -m "Added new feature"' + heredoc('fix: not the subject').removeprefix('git commit'))
assert not denied(heredoc('fix: keep the subject') + ' -m "Plain words about the change."')

# Breaking changes.
assert not denied('git commit -m "feat!: drop Node 16"')
assert not denied(heredoc('refactor(api)!: rename the client'))
assert denied('git commit -m "feature!: add login"')

# Nothing to check.
assert not denied('git commit --amend --no-edit')
assert not denied('git status')

print('conventional-commits: all checks passed')
