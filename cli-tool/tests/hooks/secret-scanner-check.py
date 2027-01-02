#!/usr/bin/env python3
"""
Checks that the secret-scanner hook looks at every file that a commit will contain.
Run it with: python cli-tool/tests/hooks/secret-scanner-check.py
"""

import json
import subprocess
import sys
import tempfile
from pathlib import Path

HOOK = Path(__file__).resolve().parents[2] / 'components' / 'hooks' / 'security' / 'secret-scanner.py'
GIT = ['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'core.autocrlf=false']

SAFE = ''.join(f'value_{i} = {i}\n' for i in range(20))
# The example key from the AWS docs, in two parts so that the hook lets this file be committed
SECRET = SAFE + 'key = "AKIA' + 'IOSFODNN7EXAMPLE"\n'

# Name, files in the last commit, staged changes, unstaged changes (None deletes the file), command, folder
BLOCKED = [
    ('staged file', {}, {'plain.py': SECRET}, {}, 'git commit -m x'),
    ('staged file, Korean name', {}, {'설정.py': SECRET}, {}, 'git commit -m x'),
    ('staged file, accent in the name', {}, {'café.py': SECRET}, {}, 'git commit -m x'),
    ('staged file, run from a subfolder', {}, {'pkg/app.py': SECRET}, {}, 'git commit -m x', 'pkg'),
    ('staged rename', {'old.py': SAFE}, {'old.py': None, 'new.py': SECRET}, {}, 'git commit -m x'),
    ('commit -am, Korean name', {'설정.py': SAFE}, {}, {'설정.py': SECRET}, 'git commit -am x'),
    ('commit -am, other file staged', {'a.py': SAFE}, {'b.py': SAFE}, {'a.py': SECRET}, 'git commit -am x'),
    ('add ., Korean name', {}, {}, {'설정.py': SECRET}, 'git add . && git commit -m x'),
    ('add ., space in the name', {}, {}, {'my config.py': SECRET}, 'git add . && git commit -m x'),
    ('add ., new folder', {}, {}, {'src/app.py': SECRET}, 'git add . && git commit -m x'),
    ('add -A, new folder', {}, {}, {'src/app.py': SECRET}, 'git add -A && git commit -m x'),
    ('add of a folder', {}, {}, {'src/app.py': SECRET}, 'git add src/ && git commit -m x'),
    ('add of a quoted name', {}, {}, {'my config.py': SECRET}, 'git add "my config.py" && git commit -m x'),
    ('add of one file, other file staged', {}, {'a.py': SAFE}, {'b.py': SECRET}, 'git add b.py && git commit -m x'),
    ('add -f of an ignored file', {'.gitignore': '.env\n'}, {}, {'.env': SECRET}, 'git add -f .env && git commit -m x'),
    ('add -f of an ignored folder', {'.gitignore': 'conf/\n'}, {}, {'conf/app.py': SECRET}, 'git add -vf conf && git commit -m x'),
    ('add -u', {'설정.py': SAFE}, {}, {'설정.py': SECRET}, 'git add -u && git commit -m x'),
    ('commands on separate lines', {}, {}, {'src/app.py': SECRET}, 'git status\ngit add .\ngit commit -m x'),
    ('add for the second commit', {'a.py': SAFE}, {'b.py': SAFE}, {'c.py': SECRET}, 'git commit -m x; git add c.py; git commit -m y'),
    ('add over two lines', {}, {'a.py': SAFE}, {'b.py': SECRET}, 'git add a.py \\\n  b.py && git commit -m x'),
    ('commit -a after a message with a semicolon', {'a.py': SAFE}, {}, {'a.py': SECRET}, 'git commit -m "x; y" -a'),
]
ALLOWED = [
    ('no key', {}, {'설정.py': SAFE}, {}, 'git commit -m x'),
    ('key in an ignored file', {'.gitignore': '.env\n'}, {}, {'.env': SECRET}, 'git add . && git commit -m x'),
    ('file with a key deleted', {'a.py': SECRET}, {}, {'a.py': None}, 'git add . && git commit -m x'),
    ('add -u, key in an untracked file', {'a.py': SAFE}, {}, {'b.py': SECRET}, 'git add -u && git commit -m x'),
    ('--amend, key not staged', {'a.py': SAFE}, {}, {'a.py': SECRET}, 'git commit --amend --no-edit'),
    ('"-agent" in the message, key not staged', {'a.py': SAFE}, {'b.py': SAFE}, {'a.py': SECRET}, 'git commit -m "multi-agent"'),
    ('" -a" in the message, key not staged', {'a.py': SAFE}, {'b.py': SAFE}, {'a.py': SECRET}, 'git commit -m "add -a flag"'),
    ('add after the commit', {'a.py': SAFE}, {'b.py': SAFE}, {'c.py': SECRET}, 'git commit -m x && git add c.py'),
    ('--all of the next command, key not staged', {'a.py': SAFE}, {'b.py': SAFE}, {'a.py': SECRET}, 'git commit -m x && git push --all'),
]


def git(repo, *args):
    subprocess.run([*GIT, *args], cwd=repo, capture_output=True, check=True)


def write(repo, files):
    for name, text in files.items():
        path = repo / name
        if text is None:
            path.unlink()
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding='utf-8')


def is_blocked(repo, committed, staged, unstaged, command, folder='.'):
    git(repo, 'init', '--quiet')
    if committed:
        write(repo, committed)
        git(repo, 'add', '-A')
        git(repo, 'commit', '--quiet', '-m', 'init')
    write(repo, staged)
    git(repo, 'add', '-A')
    write(repo, unstaged)
    call = json.dumps({'tool_input': {'command': command}}).encode()
    result = subprocess.run([sys.executable, str(HOOK)], input=call, cwd=repo / folder, capture_output=True)
    if result.returncode not in (0, 2):
        raise RuntimeError(result.stderr.decode(errors='replace'))
    return result.returncode == 2


failed = 0
for cases, expected in ((BLOCKED, True), (ALLOWED, False)):
    for name, *case in cases:
        with tempfile.TemporaryDirectory() as folder:
            if is_blocked(Path(folder), *case) != expected:
                failed += 1
                print(f'FAIL: {name} ({"let through" if expected else "blocked"})')
print(f'{len(BLOCKED) + len(ALLOWED) - failed} passed, {failed} failed')
sys.exit(1 if failed else 0)
