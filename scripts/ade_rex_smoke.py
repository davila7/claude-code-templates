#!/usr/bin/env python3
"""Load ADE Rex plugins in a real Rex Server and exercise them.

For each plugin folder: copy it into a throwaway Rex config (its own HOME and
XDG folders, so it never touches the machine's Rex), add the init.lua line
`--ade` writes, start a server, and check that

  - `rex config check` reports no warning for the plugin,
  - the plugin is running in `rex server status`,
  - every block type in plugin.json opens, draws at 100x20 and survives the
    keys j, k and g (common navigation) without a Lua error,
  - every method in plugin.json answers JSON,
  - the server log has no warning or error from the plugin.

The plugin runs with no GitHub token and no network promise: it must show its
own error instead of crashing. Commands it runs (gh, git, curl...) are real.

Usage:
  python3 scripts/ade_rex_smoke.py --rex PATH_TO_REX FOLDER [FOLDER ...]
  python3 scripts/ade_rex_smoke.py --rex rex --changed changed.txt --markdown out.md
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import validate_ade_plugins as v  # noqa: E402

KEYS = ['j', 'k', 'g']


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('paths', nargs='*')
    ap.add_argument('--rex', default='rex')
    ap.add_argument('--changed')
    ap.add_argument('--markdown')
    ap.add_argument('--settle', type=float, default=4.0, help='seconds to let blocks load and draw')
    args = ap.parse_args(argv)

    if args.changed:
        folders = v.plugin_folders([l.strip() for l in Path(args.changed).read_text().splitlines() if l.strip()])
    else:
        folders = v.plugin_folders(args.paths)
    folders = [f for f in folders if f.parent.name == 'rex' and (f / 'plugin.json').exists()]
    if not folders:
        print('no Rex plugin to load')
        return 0

    rex = shutil.which(args.rex) or args.rex
    home = Path(tempfile.mkdtemp(prefix='ade-smoke-'))
    env = {
        'PATH': os.environ.get('PATH', ''), 'HOME': str(home), 'LANG': 'C.UTF-8', 'TERM': 'xterm-256color',
        'XDG_CONFIG_HOME': str(home / 'config'), 'XDG_STATE_HOME': str(home / 'state'),
        'XDG_DATA_HOME': str(home / 'data'), 'XDG_CACHE_HOME': str(home / 'cache'),
        'SHELL': '/bin/sh',
    }
    conf = home / 'config' / 'rex'
    conf.mkdir(parents=True)

    def run(*cmd, timeout=30):
        try:
            r = subprocess.run([rex, *cmd], env=env, capture_output=True, text=True, timeout=timeout)
            return r.returncode, r.stdout, r.stderr
        except subprocess.TimeoutExpired:
            return 124, '', f'timed out after {timeout}s'

    results: dict[str, list[str]] = {}
    manifests = {}
    lines = []
    for f in folders:
        m = json.loads((f / 'plugin.json').read_text())
        manifests[f.name] = m
        results[f.name] = []
        shutil.copytree(f, conf / f.name)
        lines.append(v.plugin_line(f.name, m.get('module', f.name), m.get('settings'))
                     or f'if rex.plugin then rex.plugin {{ name = "{f.name}", module = "{f.name}" }} end')
    (conf / 'init.lua').write_text('\n'.join(lines) + '\n')

    code, out, err = run('config', 'check')
    for line in (out + err).splitlines():
        for name in results:
            if name in line and re.search(r'warning|error|does not parse|ignored', line, re.I):
                results[name].append(f'rex config check: {line.strip()}')

    code, out, err = run('server', 'start', timeout=60)
    if code != 0:
        print(f'rex server start failed: {err or out}')
        return 1
    try:
        deadline = time.time() + 30
        status = ''
        while time.time() < deadline:
            _, status, _ = run('server', 'status')
            if all(re.search(rf'plugin: {re.escape(n)}: running', status) for n in results):
                break
            time.sleep(1)
        for name in results:
            if not re.search(rf'plugin: {re.escape(name)}: running', status):
                line = next((l for l in status.splitlines() if f'plugin: {name}:' in l), 'not listed')
                results[name].append(f'not running in rex server status: {line.strip()}')

        code, out, err = run('new', 'smoke', '--json')
        session = None
        try:
            data = json.loads(out)
            session = data.get('session_id') or data.get('id') or (data.get('session') or {}).get('session_id')
        except json.JSONDecodeError:
            m = re.search(r'session:[0-9a-f-]+', out)
            session = m.group(0) if m else None
        if not session:
            print(f'could not create a session: {out} {err}')
            return 1

        for name, m in manifests.items():
            if results[name]:
                continue
            for block_type in m.get('blockTypes', []):
                code, out, err = run('block', 'new', '-s', session, block_type, '--json')
                block = None
                try:
                    data = json.loads(out)
                    block = (data.get('block_ids') or [None])[0] or data.get('block_id') or (data.get('block') or {}).get('block_id')
                except json.JSONDecodeError:
                    pass
                if not block:
                    results[name].append(f'{block_type}: did not open ({(err or out).strip()[:300]})')
                    continue
                run('block', 'call', '-b', block, 'resize', '{"columns":100,"rows":20}')
                time.sleep(args.settle)
                for key in KEYS:
                    run('block', 'send-key', '-b', block, key)
                time.sleep(1)
                code, screen, err = run('capture', '-b', block)
                if code != 0:
                    results[name].append(f'{block_type}: capture failed ({err.strip()[:200]})')
                elif not screen.strip():
                    results[name].append(f'{block_type}: drew nothing at 100x20')
                for method in m.get('methods', []):
                    code, out, err = run('block', 'call', '-b', block, method, '{}', timeout=60)
                    if code != 0:
                        results[name].append(f'method {method}: {(err or out).strip()[:300]}')
                        continue
                    try:
                        json.loads(out)
                    except json.JSONDecodeError:
                        results[name].append(f'method {method}: did not return JSON: {out.strip()[:200]}')
                print(f'--- {name} ({block_type}) ---\n{screen.rstrip()}\n')
    finally:
        run('server', 'stop', timeout=30)

    logs = list((home / 'state').rglob('*.log'))
    for log in logs:
        for line in log.read_text(errors='replace').splitlines():
            m = re.search(r'plugin=([\w-]+)', line)
            if not m or m.group(1) not in results:
                continue
            if re.search(r'level=(WARN|ERROR)|draw failed|failed|panic|traceback', line, re.I):
                msg = re.sub(r'\s+command="rex server run".*$', '', line)
                results[m.group(1)].append(f'server log: {msg[:400]}')

    failed = 0
    md = ['## ADE plugins loaded in Rex Server', '']
    version = run('version')[1].splitlines()[:1] if shutil.which(rex) else []
    if version:
        md += [f'`{version[0]}`', '']
    for name, problems in results.items():
        problems = list(dict.fromkeys(problems))
        failed += bool(problems)
        print(f'{"FAIL" if problems else "ok":4}  rex/{name}')
        for p in problems:
            print(f'      {p}')
        md.append(f'- {"❌" if problems else "✅"} `rex/{name}`' + ('' if problems else ': loads, draws, methods answer'))
        md += [f'  - {p}' for p in problems]
    if args.markdown:
        Path(args.markdown).write_text('\n'.join(md) + '\n')
    shutil.rmtree(home, ignore_errors=True)
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
