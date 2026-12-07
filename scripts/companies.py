#!/usr/bin/env python3
"""Company pages (/companies/{slug}/): which catalog components belong to a company.

Each company is a curated manifest, scripts/companies/{slug}.json. A component
belongs to a company in one of two ways:

- official: published by the company, proven by a signal in the catalog
  (an external source.json repo in one of its GitHub orgs, its `author`, an MCP
  package under its npm scope, an MCP endpoint on its host) or by an `upstream`
  entry that links the company's own repo where the component comes from.
  Never by name.
- community: listed by the manifest's `include` globs (minus `exclude`). Nothing
  joins by a name match: `suggest` prints candidates for a maintainer to review.

The pages are editorial: membership and order come from provenance and installs,
never from payment, and the output carries no sponsored data.

Usage:
  python scripts/companies.py check            # validate manifests + print who is listed
  python scripts/companies.py suggest SLUG     # name matches not yet in the manifest
"""
from __future__ import annotations

import fnmatch
import json
import os
import re
import sys
from urllib.parse import urlparse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MANIFEST_DIR = os.path.join(ROOT, 'scripts', 'companies')
COMPONENTS_DIR = os.path.join(ROOT, 'cli-tool', 'components')

# Types a company page can show. Templates are retired; sandbox entries are not installable.
TYPES = ['skills', 'agents', 'commands', 'mcps', 'settings', 'hooks', 'mods', 'loops', 'plugins']

# A company is listed (page, index, sitemap, home) only above this bar.
MIN_COMPONENTS = 5
MIN_OFFICIAL = 1
MIN_INSTALLS = 1000

SLUG_RE = re.compile(r'^[a-z0-9]+(?:-[a-z0-9]+)*$')
HEX_RE = re.compile(r'^#[0-9a-fA-F]{6}$')
RELATIONSHIPS = {None, 'sponsor', 'oss-program'}
MANIFEST_KEYS = {
    'slug', 'name', 'description', 'website', 'github', 'authors', 'npmScopes', 'mcpHosts',
    'upstream', 'include', 'exclude', 'accent', 'logo', 'relationship', 'aliases', 'listedBy',
}


def component_key(type_plural: str, path: str) -> str:
    """'mcps/database/supabase' for ('mcps', 'database/supabase.json')."""
    clean = re.sub(r'\.(md|json)$', '', (path or '').strip('/'))
    return f'{type_plural}/{clean}'


def load_manifests(directory: str = MANIFEST_DIR) -> list[dict]:
    out = []
    if not os.path.isdir(directory):
        return out
    for name in sorted(os.listdir(directory)):
        if name.endswith('.json'):
            with open(os.path.join(directory, name), encoding='utf-8') as f:
                m = json.load(f)
            m['_file'] = name
            out.append(m)
    return out


def validate_manifest(m: dict) -> list[str]:
    errs = []
    slug = m.get('slug')
    if not isinstance(slug, str) or not SLUG_RE.match(slug):
        errs.append('slug must be kebab-case')
    elif m.get('_file') and m['_file'] != f'{slug}.json':
        errs.append(f"file name must be {slug}.json")
    for key in ('name', 'description'):
        if not isinstance(m.get(key), str) or not m[key].strip():
            errs.append(f'{key} is required')
    if isinstance(m.get('description'), str) and len(m['description']) > 200:
        errs.append('description must be at most 200 characters')
    website = m.get('website')
    if website is not None and (not isinstance(website, str) or not website.startswith('https://')):
        errs.append('website must be an https URL')
    for key in ('github', 'authors', 'npmScopes', 'mcpHosts', 'include', 'exclude', 'aliases'):
        v = m.get(key, [])
        if not isinstance(v, list) or not all(isinstance(x, str) and x for x in v):
            errs.append(f'{key} must be a list of strings')
    for scope in m.get('npmScopes', []) or []:
        if isinstance(scope, str) and not re.match(r'^@[a-z0-9][a-z0-9._-]*/?$|^[a-z0-9][a-z0-9._-]*$', scope):
            errs.append(f'npmScopes: bad entry {scope!r}')
    for up in m.get('upstream', []) or []:
        if not isinstance(up, dict) or not isinstance(up.get('path'), str) or not str(up.get('evidence', '')).startswith('https://'):
            errs.append('upstream entries need path and an https evidence URL')
    accent = m.get('accent')
    if accent is not None and (not isinstance(accent, str) or not HEX_RE.match(accent)):
        errs.append('accent must be #rrggbb')
    logo = m.get('logo')
    if logo is not None and (not isinstance(logo, str) or not re.match(r'^[a-z0-9-]+\.(svg|png)$', logo)):
        errs.append('logo must be a file name like slug.svg')
    if m.get('relationship') not in RELATIONSHIPS:
        errs.append('relationship must be sponsor, oss-program or null')
    listed_by = m.get('listedBy')
    if listed_by is not None and (not isinstance(listed_by, str) or not listed_by.strip()):
        errs.append('listedBy must say who decided to list it below the bar, and when')
    extra = set(m) - MANIFEST_KEYS - {'_file'}
    if extra:
        errs.append(f"unknown keys: {', '.join(sorted(extra))}")
    return errs


# ---- official signals -------------------------------------------------------

def _host(url: str) -> str:
    try:
        return (urlparse(url).hostname or '').lower()
    except ValueError:
        return ''


def _host_matches(host: str, hosts: list[str]) -> bool:
    return any(host == h.lower() or host.endswith('.' + h.lower()) for h in hosts)


def mcp_sources(config: dict | None) -> tuple[list[str], list[str]]:
    """(package names, endpoint hosts) of an MCP component's first server."""
    if not config:
        return [], []
    servers = config.get('mcpServers') or {}
    if not servers:
        return [], []
    server = next(iter(servers.values())) or {}
    packages, hosts = [], []
    if isinstance(server.get('url'), str):
        hosts.append(_host(server['url']))
    command = os.path.basename(str(server.get('command') or ''))
    args = [a for a in (server.get('args') or []) if isinstance(a, str)]
    for a in args:
        if a.startswith('https://') or a.startswith('http://'):
            hosts.append(_host(a))
    if command in ('npx', 'pnpx', 'bunx', 'uvx', 'pipx', 'docker'):
        rest = [a for a in args if not a.startswith('-') and a not in ('run', 'exec')]
        if rest:
            pkg = rest[0]
            # @scope/name@1.2.3 / name@1.2.3 / name==1.2.3 / org/image:tag
            pkg = re.sub(r'==.*$', '', pkg)
            pkg = re.sub(r'(?<=.)@[^/@]*$', '', pkg)
            pkg = re.sub(r':[^/:]*$', '', pkg)
            packages.append(pkg.lower())
    return packages, [h for h in hosts if h]


def official_signal(m: dict, entry: dict, key: str, mcp_config: dict | None) -> str | None:
    repo = str(entry.get('repo') or '')
    if repo:
        parts = urlparse(repo).path.strip('/').split('/')
        if _host(repo) == 'github.com' and parts and parts[0].lower() in [g.lower() for g in m.get('github', [])]:
            return f"repo github.com/{'/'.join(parts[:2])}"
    author = str(entry.get('author') or '').strip().lower()
    if author and author in [a.lower() for a in m.get('authors', [])]:
        return f"author {entry.get('author').strip()}"
    if key.startswith('mcps/'):
        packages, hosts = mcp_sources(mcp_config)
        for pkg in packages:
            for scope in m.get('npmScopes', []):
                s = scope.lower()
                if (s.startswith('@') and (pkg.startswith(s.rstrip('/') + '/'))) or pkg == s:
                    return f'package {pkg}'
        for h in hosts:
            if _host_matches(h, m.get('mcpHosts', [])):
                return f'endpoint {h}'
    for up in m.get('upstream', []) or []:
        if fnmatch.fnmatchcase(key, up['path']):
            return f"upstream {up['evidence']}"
    return None


def _matches(key: str, globs: list[str]) -> bool:
    return any(fnmatch.fnmatchcase(key, g) for g in globs)


def _read_mcp_config(path: str, components_dir: str) -> dict | None:
    full = os.path.join(components_dir, 'mcps', path)
    if not full.endswith('.json'):
        full += '.json'
    try:
        with open(full, encoding='utf-8') as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def build_companies(manifests: list[dict], index: dict, *, mcp_configs: dict | None = None,
                    added_at: dict | None = None, components_dir: str = COMPONENTS_DIR) -> dict:
    """Returns {'companies': [...listed, by installs], 'details': {slug: {...}}, 'unlisted': [...]}.

    index: {type_plural: [catalog entry]}; mcp_configs: {key: parsed MCP json}
    (read from disk when missing); added_at: {key: 'YYYY-MM-DD'}.
    """
    added_at = added_at or {}
    mcp_configs = dict(mcp_configs or {})
    entries = []
    for t in TYPES:
        for e in index.get(t) or []:
            key = component_key(t, e.get('path', ''))
            if t == 'mcps' and key not in mcp_configs:
                mcp_configs[key] = _read_mcp_config(e.get('path', ''), components_dir)
            entries.append((t, key, e))

    listed, unlisted, details = [], [], {}
    for m in manifests:
        members = []
        for t, key, e in entries:
            if _matches(key, m.get('exclude', [])):
                continue
            signal = official_signal(m, e, key, mcp_configs.get(key))
            if signal is None and not _matches(key, m.get('include', [])):
                continue
            members.append({
                'type': t,
                'path': re.sub(r'\.(md|json)$', '', e.get('path', '')),
                'name': e.get('name', ''),
                'description': e.get('description', ''),
                'installs': int(e.get('downloads') or 0),
                'official': signal is not None,
                'signal': signal,
                'addedAt': added_at.get(key),
            })
        # Official first, then installs, then name: no other input orders a page.
        members.sort(key=lambda c: (not c['official'], -c['installs'], c['name']))
        counts = {}
        for c in members:
            counts[c['type']] = counts.get(c['type'], 0) + 1
        official = sum(1 for c in members if c['official'])
        installs = sum(c['installs'] for c in members)
        dates = [c['addedAt'] for c in members if c['addedAt']]
        summary = {
            'slug': m['slug'],
            'name': m['name'],
            'description': m['description'],
            'website': m.get('website'),
            'github': (m.get('github') or [None])[0],
            'accent': m.get('accent'),
            'logo': f"/companies/logos/{m['logo']}" if m.get('logo') else None,
            'relationship': m.get('relationship'),
            'listedBy': m.get('listedBy'),
            'components': len(members),
            'official': official,
            'installs': installs,
            'counts': dict(sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))),
            'lastAdded': max(dates) if dates else None,
        }
        reasons = []
        if len(members) < MIN_COMPONENTS:
            reasons.append(f'{len(members)} components < {MIN_COMPONENTS}')
        if official < MIN_OFFICIAL:
            reasons.append(f'{official} official < {MIN_OFFICIAL}')
        if installs < MIN_INSTALLS:
            reasons.append(f'{installs} installs < {MIN_INSTALLS}')
        # `listedBy`: a maintainer's recorded decision to list a company below the
        # bar. It never lists an empty page, and never changes membership or order.
        if reasons and not (m.get('listedBy') and members):
            unlisted.append({**summary, 'reasons': reasons})
            continue
        listed.append(summary)
        details[m['slug']] = {**summary, 'members': members}
    listed.sort(key=lambda c: (-c['installs'], c['slug']))
    return {'companies': listed, 'details': details, 'unlisted': unlisted}


def write_companies(index: dict, public_dir: str, *, content_dir: str | None = None,
                    manifest_dir: str = MANIFEST_DIR, components_dir: str = COMPONENTS_DIR) -> dict:
    """Writes public_dir/companies.json and public_dir/companies/{slug}.json."""
    manifests = load_manifests(manifest_dir)
    for m in manifests:
        errs = validate_manifest(m)
        if errs:
            raise ValueError(f"{m.get('_file')}: {'; '.join(errs)}")
    added = {}
    if content_dir:
        for t in TYPES:
            d = os.path.join(content_dir, t)
            if not os.path.isdir(d):
                continue
            for dirpath, _, files in os.walk(d):
                for fn in files:
                    if not fn.endswith('.json'):
                        continue
                    rel = os.path.relpath(os.path.join(dirpath, fn), d).replace(os.sep, '/')[:-5]
                    try:
                        with open(os.path.join(dirpath, fn), encoding='utf-8') as f:
                            meta = (json.load(f) or {}).get('meta') or {}
                    except (OSError, ValueError):
                        continue
                    if meta.get('addedAt'):
                        added[f'{t}/{rel}'] = str(meta['addedAt'])[:10]
    result = build_companies(manifests, index, added_at=added, components_dir=components_dir)
    out_dir = os.path.join(public_dir, 'companies')
    os.makedirs(out_dir, exist_ok=True)
    keep = set()
    for slug, detail in result['details'].items():
        keep.add(f'{slug}.json')
        with open(os.path.join(out_dir, f'{slug}.json'), 'w', encoding='utf-8') as f:
            json.dump(detail, f, ensure_ascii=False, indent=1)
            f.write('\n')
    for fn in os.listdir(out_dir):
        if fn.endswith('.json') and fn not in keep:
            os.remove(os.path.join(out_dir, fn))
    with open(os.path.join(public_dir, 'companies.json'), 'w', encoding='utf-8') as f:
        json.dump({'companies': result['companies']}, f, ensure_ascii=False, indent=1)
        f.write('\n')
    return result


def _load_catalog() -> dict:
    with open(os.path.join(ROOT, 'docs', 'components.json'), encoding='utf-8') as f:
        return json.load(f)


def suggest(slug: str) -> list[str]:
    manifests = {m['slug']: m for m in load_manifests()}
    if slug not in manifests:
        raise SystemExit(f'no manifest scripts/companies/{slug}.json')
    m = manifests[slug]
    tokens = [slug.replace('-', '')] + [slug] + [a.lower() for a in m.get('aliases', [])]
    rx = re.compile(r'(^|[^a-z0-9])(' + '|'.join(re.escape(t) for t in tokens) + r')([^a-z0-9]|$)')
    catalog = _load_catalog()
    # Members as built today, listed or not (the bar is irrelevant here).
    have = set()
    for t in TYPES:
        for e in catalog.get(t) or []:
            key = component_key(t, e.get('path', ''))
            if _matches(key, m.get('include', [])) or official_signal(m, e, key, _read_mcp_config(e.get('path', ''), COMPONENTS_DIR) if t == 'mcps' else None):
                have.add(key)
    out = []
    for t in TYPES:
        for e in catalog.get(t) or []:
            key = component_key(t, e.get('path', ''))
            if key in have or _matches(key, m.get('exclude', [])):
                continue
            hay = f"{key} {e.get('name', '')}".lower()
            if rx.search(hay):
                out.append(f"{key}  ({e.get('downloads') or 0} installs)")
    return out


def main(argv: list[str]) -> int:
    if len(argv) >= 2 and argv[1] == 'suggest' and len(argv) == 3:
        for line in suggest(argv[2]):
            print(line)
        return 0
    if len(argv) == 2 and argv[1] == 'check':
        manifests = load_manifests()
        bad = 0
        for m in manifests:
            for err in validate_manifest(m):
                print(f"{m.get('_file')}: {err}")
                bad += 1
        if bad:
            return 1
        result = build_companies(manifests, _load_catalog())
        for c in result['companies']:
            print(f"listed   {c['slug']:14} {c['components']:3} components  {c['official']:2} official  {c['installs']:6} installs")
        for c in result['unlisted']:
            print(f"unlisted {c['slug']:14} {'; '.join(c['reasons'])}")
        return 0
    print(__doc__)
    return 2


if __name__ == '__main__':
    sys.exit(main(sys.argv))
