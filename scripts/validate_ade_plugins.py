#!/usr/bin/env python3
"""Validate ADE plugins (cli-tool/components/ade/{ade}/{name}/).

Today the only ADE is Rex: a plugin is plugin.json + init.lua (+ other .lua
modules) + README.md, loaded by Rex Server 1.1+ as a Lua 5.1 block plugin.

Checks, per plugin folder:
  - layout: allowed file types only, no symlinks, size limits
  - plugin.json: required fields, name = folder, block type names, methods,
    settings as plain data, license on the allowlist
  - Lua: every .lua file compiles as Lua 5.1 (lupa or luac5.1), and luacheck
    (when installed) finds no undefined globals or syntax errors
  - init.lua defines every method plugin.json lists, and no other
  - risky Lua: functions that load code or escape the sandbox are errors;
    shelling out, writing files and network tools are listed for the reviewer
  - README.md: install command, rex block new line and the exact init.lua
    line `--ade` writes (needs node to compute it)

Usage:
  python3 scripts/validate_ade_plugins.py                  # every plugin
  python3 scripts/validate_ade_plugins.py PATH ...         # plugin folders or files in them
  python3 scripts/validate_ade_plugins.py --changed FILE   # FILE lists changed paths (git diff)
  --report out.json                                        # machine-readable results
  --markdown out.md                                        # summary for a PR comment

Exit 1 when any plugin has errors. Warnings never fail.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ADE_DIR = ROOT / 'cli-tool' / 'components' / 'ade'
LUACHECKRC = ADE_DIR / '.luacheckrc'

ADES = {'rex', 'orca'}
NAME_RE = re.compile(r'^[a-z0-9]+(-[a-z0-9]+)*$')
SEMVER_RE = re.compile(r'^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$')
LICENSES = {'MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', 'MPL-2.0', '0BSD', 'Unlicense'}
COMMON_REQUIRED = ('name', 'version', 'description', 'ade', 'author', 'license')
REX_REQUIRED = ('module', 'minServer', 'blockTypes')
ALLOWED_SUFFIXES = {'.lua', '.json', '.md', '.txt'}
ALLOWED_NAMES = {'LICENSE', 'NOTICE'}
MAX_FILE = 200 * 1024
MAX_TOTAL = 1024 * 1024
MAX_FILES = 40
MIN_SERVER = (1, 1, 0)

# Code that loads more code, escapes the plugin or ends the server process: never.
FORBIDDEN = [
    (re.compile(r'\b(loadstring|loadfile|dofile|setfenv|getfenv|newproxy)\s*\('), 'loads code or changes environments'),
    (re.compile(r'(?<![\w.:])load\s*\('), 'load() runs a string as code'),
    (re.compile(r'\bpackage\s*\.\s*(loadlib|cpath|path|preload|loaders)\b'), 'changes how modules load'),
    (re.compile(r'\bdebug\s*\.'), 'the debug library reaches outside the plugin'),
    (re.compile(r'\bos\s*\.\s*exit\b'), 'os.exit stops the plugin process'),
    (re.compile(r'\bstring\s*\.\s*dump\b'), 'string.dump'),
]

# Allowed, but the reviewer must look: each is listed in the report.
REVIEW = [
    (re.compile(r'\bio\s*\.\s*popen\b'), 'io.popen runs a shell command: use rex.exec with an argv list'),
    (re.compile(r'\bos\s*\.\s*execute\b'), 'os.execute runs a shell command: use rex.exec with an argv list'),
    (re.compile(r'\bos\s*\.\s*(remove|rename|tmpname)\b'), 'deletes, renames or creates files'),
    (re.compile(r'\bio\s*\.\s*open\s*\([^)]*,\s*["\'][wa]'), 'writes a file'),
    (re.compile(r'["\'](sh|bash|zsh|fish|cmd|powershell|pwsh)["\']\s*,\s*["\'](-c|-lc|/c|-Command)["\']'),
     'runs a shell script: user or third-party text must be passed as positional arguments, never spliced in'),
    (re.compile(r'["\'](curl|wget|nc|ncat|ssh|scp|rsync)["\']'), 'network tool: say in the README what it contacts'),
    (re.compile(r'\bhttps?://(?!github\.com/|www\.aitmpl\.com|aitmpl\.com|localhost|127\.0\.0\.1|\[::1\])[\w.-]+'), 'contacts or links a host'),
    (re.compile(r'\binput\s*\{\s*parts'), 'types into another terminal: it must not press Enter on text it did not write'),
]

METHOD_DEF_RE = re.compile(r'^\s{2}([A-Za-z_]\w*)\s*=\s*\{\s*$\n^\s{4}description\s*=', re.M)
METHODS_BLOCK_RE = re.compile(r'\.methods\s*=\s*\{')
EXEC_ARGV_RE = re.compile(r'rex\.exec(?:\.start)?\s*\(\s*\{\s*["\']([\w.+-]+)["\']')
WRITE_VERBS = re.compile(r'^(approve|reply|send|run|start|exec|delete|remove|kill|write|set|create|merge|push|install|open)(_|$)')


class Result:
    def __init__(self, path: Path):
        self.path = path
        self.errors: list[str] = []
        self.warnings: list[str] = []
        self.review: list[str] = []
        self.commands: set[str] = set()

    def as_dict(self):
        return {
            'plugin': rel(self.path),
            'errors': self.errors,
            'warnings': self.warnings,
            'review': self.review,
            'commands': sorted(self.commands),
        }


def rel(path: Path) -> str:
    try:
        return str(path.resolve().relative_to(ROOT))
    except ValueError:
        return str(path)


def version_tuple(v: str):
    m = re.match(r'^(\d+)\.(\d+)\.(\d+)', v or '')
    return tuple(int(x) for x in m.groups()) if m else None


def strip_lua_comments(text: str) -> str:
    """Blank out -- comments (keeps line numbers) so patterns in comments do not count."""
    text = re.sub(r'--\[(=*)\[.*?\]\1\]', lambda m: '\n' * m.group(0).count('\n'), text, flags=re.S)
    return re.sub(r'--[^\n]*', '', text)


# ---------------------------------------------------------------- Lua syntax

_lua = None


def lua_compile_error(text: str, chunk: str):
    """None when the chunk compiles as Lua 5.1, else the message. 'skip' when no compiler."""
    global _lua
    try:
        if _lua is None:
            import lupa.lua51 as lua51  # pip install lupa
            _lua = lua51.LuaRuntime().eval('function(s, n) local f, e = loadstring(s, "@" .. n) return e end')
        return _lua(text, chunk)
    except ImportError:
        pass
    luac = shutil.which('luac5.1') or shutil.which('luac')
    if not luac:
        return 'skip'
    r = subprocess.run([luac, '-p', '-'], input=text.encode(), capture_output=True)
    if r.returncode == 0:
        return None
    return r.stderr.decode(errors='replace').replace('luac: stdin', chunk).strip()


def run_luacheck(files: list[Path]) -> dict[Path, list[tuple[str, str]]]:
    """{file: [(code, message)]} from luacheck, or {} when it is not installed."""
    exe = shutil.which('luacheck')
    if not exe or not files:
        return {}
    cmd = [exe, '--formatter', 'plain', '--codes', '--no-color']
    if LUACHECKRC.exists():
        cmd += ['--config', str(LUACHECKRC)]
    r = subprocess.run(cmd + [str(f) for f in files], capture_output=True, text=True, cwd=ROOT)
    out: dict[Path, list[tuple[str, str]]] = {}
    for line in r.stdout.splitlines():
        m = re.match(r'^(.*?):(\d+):(\d+): \((\w\d+)\) (.*)$', line)
        if not m:
            continue
        f = (ROOT / m.group(1)).resolve()
        out.setdefault(f, []).append((m.group(4), f'{rel(f)}:{m.group(2)}: {m.group(5)} ({m.group(4)})'))
    return out


# ------------------------------------------------------------- README line

def plugin_line(name, module, settings):
    node = shutil.which('node')
    if not node:
        return None
    script = ("const a=require(process.argv[1]);const [n,m,s]=JSON.parse(process.argv[2]);"
              "process.stdout.write(a.pluginLine(n,m,s))")
    r = subprocess.run([node, '-e', script, str(ROOT / 'cli-tool' / 'src' / 'ade-install.js'),
                        json.dumps([name, module, settings])], capture_output=True, text=True)
    return r.stdout if r.returncode == 0 else None


# ------------------------------------------------------------------ checks

def plain_data(v, depth=0) -> bool:
    if depth > 4:
        return False
    if isinstance(v, (bool, int, float, str)):
        return True
    if isinstance(v, list):
        return all(plain_data(x, depth + 1) for x in v)
    if isinstance(v, dict):
        return all(isinstance(k, str) and plain_data(x, depth + 1) for k, x in v.items())
    return False


def check_orca_plugin(folder: Path, name: str, m: dict, res: Result) -> None:
    manifest_path = folder / 'orca-plugin.json'
    try:
        om = json.loads(manifest_path.read_text(encoding='utf-8'))
    except FileNotFoundError:
        res.errors.append('orca-plugin.json missing')
        om = {}
    except (json.JSONDecodeError, UnicodeDecodeError) as e:
        res.errors.append(f'orca-plugin.json does not parse: {e}')
        om = {}
    if not isinstance(om, dict):
        res.errors.append('orca-plugin.json must be an object')
        om = {}
    if om.get('manifestVersion') != 2:
        res.errors.append('orca-plugin.json: manifestVersion must be 2')
    if om.get('id') != name:
        res.errors.append(f'orca-plugin.json: id must equal plugin.json name "{name}"')
    if om.get('version') != m.get('version'):
        res.errors.append('orca-plugin.json: version must equal plugin.json version')
    if 'publisher' in om:
        res.errors.append('orca-plugin.json: publisher must be omitted')
    if str(om.get('id', '')).startswith('orca-'):
        res.errors.append('orca-plugin.json: id must not start with "orca-"')
    if om.get('execution') != 'data':
        res.errors.append('orca-plugin.json: catalog does not accept Orca plugins that run code yet; execution must be "data"')
    contributes = om.get('contributes', {})
    if isinstance(contributes, dict):
        for kind, entries in contributes.items():
            if not isinstance(entries, list):
                res.errors.append(f'orca-plugin.json: contributes.{kind} must be a list')
                continue
            for entry in entries:
                raw = entry.get('path') if isinstance(entry, dict) else None
                if not isinstance(raw, str) or not raw:
                    res.errors.append(f'orca-plugin.json: contributes.{kind} entry needs a path')
                    continue
                target = (folder / raw).resolve()
                try:
                    target.relative_to(folder.resolve())
                except ValueError:
                    res.errors.append(f'orca-plugin.json: contributes path escapes plugin folder: {raw}')
                    continue
                if not target.is_file():
                    res.errors.append(f'orca-plugin.json: contributes path is missing: {raw}')
                else:
                    try:
                        json.loads(target.read_text(encoding='utf-8'))
                    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as e:
                        res.errors.append(f'orca-plugin.json: contributes path is not valid JSON: {raw}: {e}')
                    if kind == 'themes' and target.stat().st_size > 16 * 1024:
                        res.errors.append(f'orca-plugin.json: theme file {raw} is over 16 KiB')
    else:
        res.errors.append('orca-plugin.json: contributes must be an object')
    readme = folder / 'README.md'
    if not readme.exists():
        res.errors.append('README.md missing: the site shows it as the plugin page')
    elif f'npx claude-code-templates@latest --ade orca/{name}' not in readme.read_text(encoding='utf-8', errors='replace'):
        res.errors.append(f'README.md: show the install command "npx claude-code-templates@latest --ade orca/{name}"')


def check_plugin(folder: Path, luacheck: dict) -> Result:
    res = Result(folder)
    ade, name = folder.parent.name, folder.name
    if ade not in ADES:
        res.errors.append(f'unknown ADE "{ade}": plugins go under cli-tool/components/ade/rex/ (open an issue to add another ADE)')
        return res
    if not NAME_RE.match(name):
        res.errors.append(f'folder name "{name}" must be kebab-case (a-z, 0-9, -)')

    # layout
    files, total = [], 0
    for p in sorted(folder.rglob('*')):
        if p.is_symlink():
            res.errors.append(f'{rel(p)}: symlinks are not allowed')
            continue
        if p.is_dir():
            continue
        files.append(p)
        size = p.stat().st_size
        total += size
        allowed_suffixes = ALLOWED_SUFFIXES if ade == 'rex' else {'.json', '.md', '.txt'}
        if p.suffix not in allowed_suffixes and p.name not in ALLOWED_NAMES:
            message = 'only .lua, .json, .md, .txt, LICENSE and NOTICE files are allowed' if ade == 'rex' else 'only .json, .md, .txt, LICENSE and NOTICE files are allowed'
            res.errors.append(f'{rel(p)}: {message}')
        elif size > MAX_FILE:
            res.errors.append(f'{rel(p)}: {size} bytes, over the {MAX_FILE} byte limit')
        else:
            try:
                p.read_text(encoding='utf-8')
            except UnicodeDecodeError:
                res.errors.append(f'{rel(p)}: not UTF-8 text')
    if len(files) > MAX_FILES:
        res.errors.append(f'{len(files)} files, over the {MAX_FILES} file limit')
    if total > MAX_TOTAL:
        res.errors.append(f'{total} bytes in all, over the {MAX_TOTAL} byte limit')

    # plugin.json
    manifest_path = folder / 'plugin.json'
    if not manifest_path.exists():
        res.errors.append('plugin.json missing')
        return res
    try:
        m = json.loads(manifest_path.read_text(encoding='utf-8'))
    except (json.JSONDecodeError, UnicodeDecodeError) as e:
        res.errors.append(f'plugin.json does not parse: {e}')
        return res
    if not isinstance(m, dict):
        res.errors.append('plugin.json must be an object')
        return res
    required = COMMON_REQUIRED + (REX_REQUIRED if ade == 'rex' else ())
    for key in required:
        if key not in m or m[key] in (None, '', [], {}):
            res.errors.append(f'plugin.json: "{key}" is required')
    if m.get('name') and m['name'] != name:
        res.errors.append(f'plugin.json: name "{m.get("name")}" must equal the folder name "{name}"')
    if m.get('ade') and m['ade'] != ade:
        res.errors.append(f'plugin.json: ade "{m.get("ade")}" must be "{ade}" (the parent folder)')
    module = m.get('module')
    if module and module != name:
        res.errors.append(f'plugin.json: module "{module}" must equal the folder name "{name}"')
    if m.get('version') and not SEMVER_RE.match(str(m['version'])):
        res.errors.append(f'plugin.json: version "{m["version"]}" is not semver (1.2.3)')
    ms = version_tuple(str(m.get('minServer', '')))
    if m.get('minServer') and (not ms or ms < MIN_SERVER):
        res.errors.append('plugin.json: minServer must be 1.1.0 or later (Lua blocks arrived in Rex Server 1.1)')
    desc = m.get('description') or ''
    if desc and not (30 <= len(desc) <= 400):
        res.errors.append(f'plugin.json: description is {len(desc)} characters; write one or two sentences (30-400)')
    lic = m.get('license')
    if lic and lic not in LICENSES:
        res.errors.append(f'plugin.json: license "{lic}" is not on the allowlist ({", ".join(sorted(LICENSES))})')
    author = m.get('author')
    if author and not (isinstance(author, str) or (isinstance(author, dict) and author.get('name'))):
        res.errors.append('plugin.json: author must be a name or { "name": ..., "url": ... }')

    if ade == 'orca':
        check_orca_plugin(folder, name, m, res)
        return res

    block_types = m.get('blockTypes') or []
    if not isinstance(block_types, list) or not all(isinstance(b, str) for b in block_types):
        res.errors.append('plugin.json: blockTypes must be a list of strings')
        block_types = []
    prefix = f'com.aitmpl.{name}.'
    for b in block_types:
        if not b.startswith(prefix) or not re.match(r'^[a-z0-9-]+$', b[len(prefix):]):
            res.errors.append(f'plugin.json: block type "{b}" must be "{prefix}<flavor>" (unique per plugin, kebab-case flavor)')

    methods = m.get('methods', [])
    if not isinstance(methods, list) or not all(isinstance(x, str) and re.match(r'^[a-z][a-z0-9_]*$', x) for x in methods):
        res.errors.append('plugin.json: methods must be a list of snake_case names')
        methods = []
    for meth in methods:
        if WRITE_VERBS.match(meth):
            res.review.append(f'method "{meth}" sounds like it acts: methods must only read (agents call them without a person)')

    settings = m.get('settings')
    if settings is not None and not (isinstance(settings, dict) and plain_data(settings)):
        res.errors.append('plugin.json: settings must be an object of plain values (strings, numbers, booleans, lists, objects)')
        settings = None

    # Lua
    init = folder / 'init.lua'
    if not init.exists():
        res.errors.append('init.lua missing: Rex loads <module>/init.lua')
    lua_files = [p for p in files if p.suffix == '.lua']
    for p in lua_files:
        try:
            text = p.read_text(encoding='utf-8')
        except UnicodeDecodeError:
            continue
        err = lua_compile_error(text, rel(p))
        if err == 'skip':
            res.warnings.append('no Lua 5.1 compiler (pip install lupa): syntax not checked')
        elif err:
            res.errors.append(f'Lua 5.1 syntax: {err}')
        code = strip_lua_comments(text)
        shadows_load = re.search(r'\blocal\s+(function\s+)?load\b', code)
        for pattern, why in FORBIDDEN:
            if shadows_load and 'load()' in why:
                continue  # a local function named load, not the global
            for hit in pattern.finditer(code):
                line = code.count('\n', 0, hit.start()) + 1
                res.errors.append(f'{rel(p)}:{line}: {hit.group(0).strip()} is not allowed ({why})')
        for pattern, why in REVIEW:
            for hit in pattern.finditer(code):
                line = code.count('\n', 0, hit.start()) + 1
                res.review.append(f'{rel(p)}:{line}: {why}')
        res.commands.update(EXEC_ARGV_RE.findall(code))
        for code_id, msg in luacheck.get(p.resolve(), []):
            # E: syntax; W1xx: globals (a typo or a leaked global); W5xx: unreachable code.
            if code_id.startswith('E') or code_id.startswith('W1') or code_id.startswith('W5'):
                res.errors.append(f'luacheck: {msg}')
            else:
                res.warnings.append(f'luacheck: {msg}')

    if init.exists():
        text = init.read_text(encoding='utf-8', errors='replace')
        code = strip_lua_comments(text)
        for b in block_types:
            if f'"{b}"' not in code and f"'{b}'" not in code:
                res.errors.append(f'init.lua does not declare block type "{b}" (rex.block_type{{ name = "{b}", ... }})')
        declared = re.findall(r'rex\.block_type\s*\{\s*name\s*=\s*["\']([^"\']+)', code)
        for b in declared:
            if b not in block_types:
                res.errors.append(f'init.lua declares block type "{b}", missing from plugin.json blockTypes')
        if METHODS_BLOCK_RE.search(code) or methods:
            defined = set(METHOD_DEF_RE.findall(code)) if METHODS_BLOCK_RE.search(code) else set()
            for meth in methods:
                if meth not in defined:
                    res.errors.append(f'plugin.json lists method "{meth}", which init.lua does not define')
            for meth in sorted(defined - set(methods)):
                res.errors.append(f'init.lua defines method "{meth}", missing from plugin.json methods')

    # README
    readme = folder / 'README.md'
    if not readme.exists():
        res.errors.append('README.md missing: the site shows it as the plugin page')
    else:
        text = readme.read_text(encoding='utf-8', errors='replace')
        install = f'npx claude-code-templates@latest --ade {ade}/{name}'
        if install not in text:
            res.errors.append(f'README.md: show the install command "{install}"')
        if block_types and f'rex block new {block_types[0]}' not in text:
            res.errors.append(f'README.md: show how to open it, "rex block new {block_types[0]}"')
        if module:
            line = plugin_line(name, module, settings)
            if line is None:
                res.warnings.append('node not found: the init.lua line in the README was not checked')
            elif line not in text:
                res.errors.append(f'README.md: the "What it installs" section must show the exact line --ade writes: {line}')
        if 'Rex Server 1.1' not in text and 'Rex 1.1' not in text:
            res.warnings.append('README.md: state the minimum Rex Server version')
        if methods and not re.search(r'as data|data, not instructions|untrusted', text, re.I):
            res.review.append('README.md: methods return text others wrote? Say agents must treat it as data')
    return res


def plugin_folders(paths: list[str]) -> list[Path]:
    out: list[Path] = []
    for raw in paths:
        p = (ROOT / raw).resolve() if not os.path.isabs(raw) else Path(raw).resolve()
        try:
            parts = p.relative_to(ADE_DIR).parts
        except ValueError:
            continue
        if len(parts) >= 2:
            folder = ADE_DIR / parts[0] / parts[1]
            if folder.is_dir() and folder not in out:
                out.append(folder)
    return out


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('paths', nargs='*')
    ap.add_argument('--changed', help='file listing changed paths, one per line')
    ap.add_argument('--report')
    ap.add_argument('--markdown')
    args = ap.parse_args(argv)

    if args.changed:
        listed = [l.strip() for l in Path(args.changed).read_text().splitlines() if l.strip()]
        folders = plugin_folders(listed)
    elif args.paths:
        folders = plugin_folders(args.paths)
    else:
        folders = sorted(d for ade in ADE_DIR.iterdir() if ade.is_dir() for d in ade.iterdir() if d.is_dir())

    if not folders:
        print('no ADE plugin to validate')
        return 0

    lua_files = [p for f in folders for p in f.rglob('*.lua') if not p.is_symlink()]
    luacheck = run_luacheck(lua_files)
    if not shutil.which('luacheck'):
        print('note: luacheck not installed, undefined globals not checked (luarocks install luacheck)')

    results = [check_plugin(f, luacheck) for f in folders]
    failed = 0
    for r in results:
        status = 'FAIL' if r.errors else 'ok'
        failed += bool(r.errors)
        print(f'{status:4}  {rel(r.path)}')
        for e in r.errors:
            print(f'      error: {e}')
        for w in r.warnings:
            print(f'      warning: {w}')
        for v in r.review:
            print(f'      review: {v}')
        if r.commands:
            print(f'      runs: {", ".join(sorted(r.commands))}')
    print(f'\n{len(results)} plugin(s), {failed} with errors')

    if args.report:
        Path(args.report).write_text(json.dumps([r.as_dict() for r in results], indent=2) + '\n')
    if args.markdown:
        lines = ['## ADE plugin validation', '']
        for r in results:
            mark = '❌' if r.errors else '✅'
            lines.append(f'### {mark} `{rel(r.path)}`')
            if r.errors:
                lines += ['', '**Errors (must fix):**'] + [f'- {e}' for e in r.errors]
            if r.warnings:
                lines += ['', '**Warnings:**'] + [f'- {w}' for w in r.warnings]
            if r.review:
                lines += ['', '**For the reviewer:**'] + [f'- {v}' for v in r.review]
            if r.commands:
                lines += ['', f'**Runs:** {", ".join(f"`{c}`" for c in sorted(r.commands))}']
            lines.append('')
        Path(args.markdown).write_text('\n'.join(lines))
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
