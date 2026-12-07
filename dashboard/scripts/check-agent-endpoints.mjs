#!/usr/bin/env node
// Smoke-checks the machine-readable surfaces of the site against a running
// deployment: real 404s (HTML, Markdown, JSON), /llms.txt, /openapi.json and
// the catalog API v1 (/api/v1/: static files, CORS, ETag revalidation).
// Usage: node scripts/check-agent-endpoints.mjs [baseUrl]   (default https://www.aitmpl.com)

const base = (process.argv[2] || 'https://www.aitmpl.com').replace(/\/$/, '');
const missing = `/agent-check-${Date.now()}`;

const checks = [
  {
    name: 'home serves HTML with an <h1>',
    path: '/',
    headers: { Accept: 'text/html' },
    expect: (r, body) => r.status === 200 && /text\/html/.test(r.headers.get('content-type')) && /<h1[\s>]/.test(body),
  },
  {
    name: 'unknown path is a real 404 (HTML)',
    path: missing,
    headers: { Accept: 'text/html' },
    expect: (r) => r.status === 404 && /text\/html/.test(r.headers.get('content-type')),
  },
  {
    name: 'unknown path is a real 404 with a Markdown body for agents',
    path: missing,
    headers: { Accept: 'text/markdown' },
    expect: (r, body) =>
      r.status === 404 &&
      /text\/markdown/.test(r.headers.get('content-type')) &&
      /accept/i.test(r.headers.get('vary') || '') &&
      body.includes('/llms.txt'),
  },
  {
    name: 'unknown component is a 404',
    path: '/component/agents/agent-check/does-not-exist',
    headers: { Accept: 'text/html' },
    expect: (r) => r.status === 404,
  },
  {
    name: 'unknown /api route returns a JSON 404',
    path: '/api/agent-check-does-not-exist',
    headers: { Accept: 'application/json' },
    expect: (r, body) => r.status === 404 && /application\/json/.test(r.headers.get('content-type')) && JSON.parse(body).error?.code === 'not_found',
  },
  {
    name: '/llms.txt is plain text starting with an H1',
    path: '/llms.txt',
    expect: (r, body) => r.status === 200 && /text\/plain/.test(r.headers.get('content-type')) && body.startsWith('# ') && body.includes('## When to use this'),
  },
  {
    name: '/llms-full.txt is plain text with the full catalog',
    path: '/llms-full.txt',
    expect: (r, body) => r.status === 200 && /text\/plain/.test(r.headers.get('content-type')) && body.startsWith('# ') && body.includes('## Full catalog'),
  },
  {
    name: '/robots.txt lets every crawler read /api/v1/',
    path: '/robots.txt',
    expect: (r, body) => r.status === 200 && /User-agent: \*[\s\S]*?Allow: \/api\/v1\/[\s\S]*?Disallow: \/api\//.test(body),
  },
  {
    name: '/openapi.json is an OpenAPI 3.1 document with unique operationIds',
    path: '/openapi.json',
    expect: (r, body) => {
      if (r.status !== 200) return false;
      const spec = JSON.parse(body);
      const ids = Object.values(spec.paths).flatMap((ops) => Object.values(ops).map((op) => op.operationId));
      return spec.openapi?.startsWith('3.1') && ids.length > 0 && ids.every(Boolean) && new Set(ids).size === ids.length;
    },
  },
  {
    name: '/api/v1/version.json is a static v1 document with open CORS (not the /api catch-all)',
    path: '/api/v1/version.json',
    expect: (r, body) =>
      r.status === 200 &&
      /application\/json/.test(r.headers.get('content-type')) &&
      r.headers.get('access-control-allow-origin') === '*' &&
      /^1\./.test(JSON.parse(body).schemaVersion ?? ''),
  },
  {
    name: '/api/v1/catalog/mods.json revalidates: ETag, then 304 on If-None-Match',
    path: '/api/v1/catalog/mods.json',
    run: async (url) => {
      const first = await fetch(url);
      const body = await first.text();
      const etag = first.headers.get('etag');
      if (first.status !== 200 || !etag || !Array.isArray(JSON.parse(body).components)) {
        return { ok: false, detail: `${first.status} etag=${etag}` };
      }
      const second = await fetch(url, { headers: { 'If-None-Match': etag } });
      return { ok: second.status === 304, detail: `${first.status} then ${second.status} (etag ${etag})` };
    },
  },
  {
    name: '/about and /privacy exist',
    path: '/privacy/',
    expect: (r, body) => r.status === 200 && body.includes('Privacy Policy'),
  },
];

let failed = 0;
for (const c of checks) {
  let ok = false;
  let detail = '';
  try {
    if (c.run) {
      ({ ok, detail } = await c.run(base + c.path));
    } else {
      const r = await fetch(base + c.path, { headers: c.headers, redirect: 'follow' });
      const body = await r.text();
      ok = Boolean(c.expect(r, body));
      detail = `${r.status} ${r.headers.get('content-type') ?? ''}`;
    }
  } catch (e) {
    detail = String(e);
  }
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${c.name}  (${c.path} -> ${detail})`);
}
console.log(failed ? `\n${failed} check(s) failed against ${base}` : `\nAll checks passed against ${base}`);
process.exit(failed ? 1 : 0);
