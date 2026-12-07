#!/usr/bin/env python3
"""MCP Server Cards for the catalog's remote MCP servers (SEP-2127).

A remote MCP server MAY publish a Server Card, a static JSON document at
`<streamable-http-url>/server-card` that describes the server before anyone
connects: name, version, title, repository, icons and its remotes (endpoint
URL + supported protocol revisions). Format:
github.com/modelcontextprotocol/experimental-ext-server-card (schema.json is
vendored in scripts/schemas/server-card.schema.json).

generate_components_json.py calls attach_server_cards(): for every MCP
component whose first server has an http(s) `url`, it fetches the card,
validates it against the schema and checks that one of its remotes is the
component's endpoint. The component page shows the result as a "Server Card"
seal in its About column. Display-only: it never changes ordering, search or
ranking, and it is not part of Catalog API v1.

What is stored (`component['serverCard']`), and only these fields, cut to size:
  url, checkedAt, valid, errors (at most 3), endpointMatches,
  name, version, title, websiteUrl, repository, protocolVersions
A server that answers 404 (or anything that is not a JSON object) has no card.
A network error keeps the previous result from docs/components.json, so one
slow run does not drop a seal.

    python scripts/mcp_server_cards.py URL [URL ...]   # print what the catalog would store
"""

from __future__ import annotations

import json
import sys
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

SCHEMA_PATH = Path(__file__).resolve().parent / 'schemas' / 'server-card.schema.json'
SERVER_CARD_TYPE = 'application/mcp-server-card+json'
MAX_BYTES = 64 * 1024
TIMEOUT = 8
USER_AGENT = 'aitmpl-catalog (+https://www.aitmpl.com)'


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """Follow a redirect only within the same origin (discovery.md, same-origin rule)."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if _origin(newurl) != _origin(req.full_url):
            return None
        return super().redirect_request(req, fp, code, msg, headers, newurl)


_opener = urllib.request.build_opener(_NoRedirect)


def _origin(url: str) -> str:
    p = urlsplit(url)
    return f'{p.scheme}://{p.netloc}'.lower()


def _clip(value, n=200):
    return value[:n] if isinstance(value, str) else None


def remote_url(content: str | None) -> str | None:
    """The first server's http(s) URL in an MCP component, or None (stdio, invalid JSON)."""
    try:
        servers = (json.loads(content or '') or {}).get('mcpServers') or {}
    except (ValueError, AttributeError):
        return None
    if not isinstance(servers, dict):
        return None
    for server in servers.values():
        url = server.get('url') if isinstance(server, dict) else None
        # Templates ('{workspace}') and placeholders are not a fetchable endpoint.
        if isinstance(url, str) and url.startswith('https://') and not any(ch in url for ch in ' {}<>|\\"\''):
            return url
        return None  # the page describes the first server only
    return None


def card_url(endpoint: str) -> str:
    return endpoint.rstrip('/') + '/server-card'


def _same_endpoint(a: str, b: str) -> bool:
    return a.rstrip('/').lower() == b.rstrip('/').lower()


_validator = None


def _schema_errors(card: dict) -> list[str]:
    """Schema errors, or [] if jsonschema is missing (CI installs it: the catalog workflows pip install jsonschema)."""
    global _validator
    try:
        import jsonschema
    except ImportError:
        return []
    if _validator is None:
        schema = json.loads(SCHEMA_PATH.read_text(encoding='utf-8'))
        _validator = jsonschema.Draft202012Validator({**schema, '$ref': '#/$defs/ServerCard'})
    errors = sorted(_validator.iter_errors(card), key=lambda e: list(e.absolute_path))
    return [f"/{'/'.join(map(str, e.absolute_path))} {e.message}"[:200] for e in errors]


def summarize(card: dict, endpoint: str, url: str, now: str) -> dict:
    """What the catalog keeps from a fetched card."""
    errors = _schema_errors(card)
    remotes = [r for r in card.get('remotes') or [] if isinstance(r, dict)]
    match = next((r for r in remotes if isinstance(r.get('url'), str) and _same_endpoint(r['url'], endpoint)), None)
    versions = (match or {}).get('supportedProtocolVersions') or []
    repo = card.get('repository') if isinstance(card.get('repository'), dict) else {}
    repo_url = _clip(repo.get('url'))
    return {
        'url': url,
        'checkedAt': now,
        'valid': not errors,
        'errors': errors[:3],
        'endpointMatches': match is not None,
        'name': _clip(card.get('name')),
        'version': _clip(card.get('version'), 64),
        'title': _clip(card.get('title'), 100),
        'websiteUrl': _clip(card.get('websiteUrl')) if str(card.get('websiteUrl', '')).startswith('https://') else None,
        'repository': repo_url if repo_url and repo_url.startswith('https://') else None,
        'protocolVersions': [v for v in versions if isinstance(v, str)][:12],
    }


class FetchError(Exception):
    """The server could not be reached: keep the previous result."""


def fetch(endpoint: str) -> dict | None:
    """The card as a dict, None if the server has none, FetchError on a network failure."""
    url = card_url(endpoint)
    req = urllib.request.Request(url, headers={'Accept': f'{SERVER_CARD_TYPE}, application/json;q=0.9', 'User-Agent': USER_AGENT})
    try:
        with _opener.open(req, timeout=TIMEOUT) as res:
            body = res.read(MAX_BYTES + 1)
    except urllib.error.HTTPError as e:
        if e.code in (404, 405, 406, 410, 400, 401, 403) or 300 <= e.code < 400:
            return None
        raise FetchError(f'HTTP {e.code}') from e
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise FetchError(str(e)) from e
    if len(body) > MAX_BYTES:
        return None
    try:
        card = json.loads(body.decode('utf-8'))
    except (UnicodeDecodeError, ValueError):
        return None
    if not isinstance(card, dict):
        return None
    # An auth error or a generic info page answered with JSON is not a card: a card names
    # its schema or lists remotes. Anything else counts as "no card", not as a broken one.
    if not (isinstance(card.get('$schema'), str) or isinstance(card.get('remotes'), list)):
        return None
    return card


def previous_results(catalog_path: str) -> dict:
    try:
        with open(catalog_path, encoding='utf-8') as f:
            data = json.load(f)
    except (OSError, ValueError):
        return {}
    return {c.get('path'): c['serverCard'] for c in data.get('mcps', []) if c.get('serverCard')}


def attach_server_cards(components_data: dict, catalog_path: str = 'docs/components.json',
                        enabled: bool = True, workers: int = 8) -> None:
    """Set component['serverCard'] on every remote MCP that publishes one."""
    cache = previous_results(catalog_path)
    jobs = []
    for c in components_data.get('mcps', []):
        endpoint = remote_url(c.get('content'))
        prev = cache.get(c.get('path'))
        if not endpoint:
            continue
        if not enabled:
            if prev and _same_endpoint(prev.get('url', ''), card_url(endpoint)):
                c['serverCard'] = prev
            continue
        jobs.append((c, endpoint, prev))
    if not jobs:
        return
    now = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')

    def run(job):
        c, endpoint, prev = job
        try:
            card = fetch(endpoint)
        except Exception as e:  # one broken server never aborts the catalog (FetchError = network)
            if prev and _same_endpoint(prev.get('url', ''), card_url(endpoint)):
                c['serverCard'] = prev
            return f'  ⚠️ mcps/{c["path"]}: {e} (kept previous)' if prev else None
        if card is not None:
            c['serverCard'] = summarize(card, endpoint, card_url(endpoint), now)
        return None

    print(f'🪪 MCP Server Cards: checking {len(jobs)} remote servers...')
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for note in pool.map(run, jobs):
            if note:
                print(note)
    found = [c for c, _, _ in jobs if c.get('serverCard')]
    print(f'   {len(found)} publish a card, {sum(1 for c in found if c["serverCard"]["valid"])} valid')


if __name__ == '__main__':
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    stamp = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
    for arg in sys.argv[1:]:
        try:
            got = fetch(arg)
        except FetchError as err:
            print(arg, 'unreachable:', err)
            continue
        print(json.dumps(summarize(got, arg, card_url(arg), stamp) if got is not None else None, indent=2))
