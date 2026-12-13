#!/usr/bin/env python3
"""Self-check for the subagent-report-verify hook: parser cases plus one run against a throwaway git repo."""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from datetime import datetime, timedelta, timezone

hook = Path(__file__).resolve().parents[2] / 'components/hooks/quality-gates/subagent-report-verify.py'
spec = importlib.util.spec_from_file_location('srv', hook)
srv = importlib.util.module_from_spec(spec)
spec.loader.exec_module(srv)
claimed = srv.claimed

# A bad SUBAGENT_REPORT_HEADING falls back to the default instead of crashing at import.
assert srv.heading('(').pattern == srv.heading(srv.DEFAULT_HEADING).pattern
run = subprocess.run([sys.executable, str(hook)], input=b'{}', capture_output=True, env={**os.environ, 'SUBAGENT_REPORT_HEADING': '('})
assert (run.returncode, run.stdout, run.stderr) == (0, b'', b''), run

# Heading: word boundary and line start.
assert claimed('Unchanged files:\n- a.py\n') == set()
assert claimed('No files changed in docs/x.md, as asked.\n\n## Changed files\n- b.py\n') == {'b.py'}
assert claimed('**Files modified:**\n* a.py\n* b.py\n') == {'a.py', 'b.py'}

# Extensionless names, :line suffixes, comma/space-separated backtick paths; plain words stay words.
assert claimed('Changed files:\n- `Dockerfile`\n- `.gitignore`\n- `bin/run`\n- Makefile: new target\n') == {'Dockerfile', '.gitignore', 'bin/run', 'Makefile'}
assert claimed('Changed files:\n- `none`\n') == set()
assert claimed('Changed files:\n- `src/a.py:12`, `b.py:3-9`\n- `c.py, d/e.py`\n- `f.py g.py`\n3. h.py:7\n') == {'src/a.py', 'b.py', 'c.py', 'd/e.py', 'f.py', 'g.py', 'h.py'}

# Only list items count, and only their first path: prose and descriptions are not claims.
assert claimed('Changed files:\n- a.py\n\nSee docs/README.md for details.\n') == {'a.py'}
assert claimed('Changed files:\n- `a.py`: now calls `util.parse` as README.md says\n') == {'a.py'}
assert claimed('Changed files: a.py, b.py\n') == set()

# Matching: suffix only at a path boundary; case follows os.path.normcase (ignored on Windows only).
assert srv.matches('/r/src/a.py', 'a.py') and not srv.matches('/r/xa.py', 'a.py')
assert srv.matches('/r/src/Foo.py', 'src/foo.py') == (os.path.normcase('A') == 'a')
assert srv.matches('/r/src/Foo.py', 'src/Foo.py')

# End to end: the report claims b.py, git shows a.py changed.
with tempfile.TemporaryDirectory(prefix='srv-check-') as repo:
    git = lambda *a: subprocess.run(['git', '-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', *a], check=True, capture_output=True)
    git('init', '-q')
    for name in ('a.py', 'b.py'):
        Path(repo, name).write_text('x\n')
    git('add', '.')
    old = '2020-01-01T00:00:00Z'  # the setup commit must predate the subagent start
    subprocess.run(['git', '-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init', '--date', old],
                   check=True, capture_output=True, env={**os.environ, 'GIT_COMMITTER_DATE': old})
    start = datetime.now(timezone.utc) - timedelta(seconds=1)
    Path(repo, 'a.py').write_text('y\n')
    transcript = Path(repo, '.t.jsonl')
    transcript.write_text(json.dumps({'type': 'user', 'timestamp': start.isoformat()}) + '\n')
    Path(repo, '.git/info/exclude').write_text('.t.jsonl\n')
    event = {'agent_transcript_path': str(transcript), 'cwd': repo, 'agent_type': 'dev',
             'last_assistant_message': 'Done.\n\nChanged files:\n- `b.py`\n'}
    out = subprocess.run([sys.executable, str(hook)], input=json.dumps(event).encode(), capture_output=True)
    assert out.returncode == 0, out
    msg = json.loads(out.stdout)['systemMessage']
    assert 'unchanged in git: b.py' in msg and 'missing from the report: a.py' in msg, msg

print('subagent-report-verify: all checks passed')
