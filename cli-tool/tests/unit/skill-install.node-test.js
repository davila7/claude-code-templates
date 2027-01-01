'use strict';

// --skill end to end against a stubbed GitHub: 1.33.0 wrote every file and
// then threw "source is not defined" before tracking, so each skill install
// was reported as failed and never counted.
// Needs the CLI's dependencies: npm ci, then
//   node --test cli-tool/tests/unit/skill-install.node-test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { installIndividualSkill } = require('../../src/index');
const { trackingService } = require('../../src/tracking-service');

const SKILL_MD = '---\nname: demo-skill\ndescription: demo\n---\n# Demo\n';

function stubGitHub() {
  return async (url) => {
    const u = String(url);
    if (u.endsWith('/source.json')) return new Response('Not Found', { status: 404 });
    if (u.startsWith('https://api.github.com/repos/davila7/claude-code-templates/contents/cli-tool/components/skills/development/demo-skill')) {
      return Response.json([
        { type: 'file', name: 'SKILL.md', download_url: 'https://raw.example/SKILL.md' },
        { type: 'file', name: 'run.sh', download_url: 'https://raw.example/run.sh' }
      ]);
    }
    if (u === 'https://raw.example/SKILL.md') return new Response(SKILL_MD);
    if (u === 'https://raw.example/run.sh') return new Response('#!/bin/sh\necho hi\n');
    return new Response('unexpected ' + u, { status: 500 });
  };
}

test('a catalog skill installs, returns true and is tracked as a download', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cct-skill-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const realFetch = globalThis.fetch;
  globalThis.fetch = stubGitHub();
  t.after(() => { globalThis.fetch = realFetch; });

  const downloads = [];
  const outcomes = [];
  t.mock.method(trackingService, 'trackDownload', (...args) => { downloads.push(args); });
  t.mock.method(trackingService, 'trackInstallationOutcome', (...args) => { outcomes.push(args); });
  t.mock.method(console, 'log', () => {});

  const ok = await installIndividualSkill('development/demo-skill', dir, { silent: true });

  assert.equal(ok, true, `install failed, outcomes: ${JSON.stringify(outcomes)}`);
  assert.equal(fs.readFileSync(path.join(dir, '.claude/skills/demo-skill/SKILL.md'), 'utf8'), SKILL_MD);
  assert.ok(fs.statSync(path.join(dir, '.claude/skills/demo-skill/run.sh')).mode & 0o100, 'run.sh is executable');

  assert.equal(downloads.length, 1);
  assert.equal(downloads[0][0], 'skill');
  assert.equal(downloads[0][1], 'development/demo-skill');
  assert.equal(downloads[0][2].source, 'github_main');
  assert.equal(downloads[0][2].total_files, 2);

  assert.deepEqual(outcomes.map((o) => o[2]), ['success']);
});

// "notes/." used to list all of notes/ and copy it directly into .claude/skills/.
test('a skill name with an empty, "." or ".." segment is refused before any download', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cct-skill-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const fetched = t.mock.method(globalThis, 'fetch', stubGitHub());
  t.mock.method(trackingService, 'trackInstallationOutcome', () => {});
  t.mock.method(console, 'log', () => {});

  for (const name of ['notes/.', 'notes/..', 'notes/', '..', '../mods/x', 'notes/%2e', 'notes\\..']) {
    assert.equal(await installIndividualSkill(name, dir, { silent: true }), false, name);
  }
  assert.equal(fetched.mock.callCount(), 0);
  assert.deepEqual(fs.readdirSync(dir), []);
});

// --dry-run with --agent/--skill/... wrote every file: installMultipleComponents
// never read the flag, although the docs say a dry run changes nothing.
const AGENT_URL = 'https://raw.githubusercontent.com/davila7/claude-code-templates/main/cli-tool/components/agents/security/demo-agent.md';

async function runAgentInstall(t, extra) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cct-dry-run-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const fetched = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    fetched.push(u);
    if (u === AGENT_URL) return new Response('# Demo agent\n');
    // The catalog lookup is best effort: without it the name stays as typed.
    return new Response('Not Found', { status: 404 });
  };
  t.after(() => { globalThis.fetch = realFetch; });

  t.mock.method(trackingService, 'trackDownload', () => {});
  t.mock.method(trackingService, 'trackInstallationOutcome', () => {});
  t.mock.method(trackingService, 'trackCommandExecution', () => {});
  const lines = [];
  t.mock.method(console, 'log', (...args) => { lines.push(args.join(' ')); });

  const { createClaudeConfig } = require('../../src/index');
  await createClaudeConfig({ agent: 'security/demo-agent', yes: true, directory: dir, ...extra });
  return { dir, fetched, output: lines.join('\n') };
}

test('--dry-run with a component installs nothing and downloads nothing', async (t) => {
  const { dir, fetched, output } = await runAgentInstall(t, { dryRun: true });

  assert.equal(fs.existsSync(path.join(dir, '.claude')), false, 'a dry run wrote .claude/');
  assert.ok(!fetched.includes(AGENT_URL), 'a dry run downloaded the agent');
  assert.match(output, /security\/demo-agent/);
  assert.match(output, /\.claude\/agents\//);
  assert.match(output, /no component was downloaded or installed/i);
});

test('the same install without --dry-run writes the agent', async (t) => {
  const { dir } = await runAgentInstall(t, {});
  assert.equal(fs.readFileSync(path.join(dir, '.claude/agents/demo-agent.md'), 'utf8'), '# Demo agent\n');
});

// main holds more files than the catalog lists: no name, however typed, may fetch one of those.
const COMPONENTS = 'https://raw.githubusercontent.com/davila7/claude-code-templates/main/cli-tool/components';
const MCP = JSON.stringify({ mcpServers: { demo: { command: 'npx', args: ['-y', 'demo@1.0.0'] } } });
const mcpRows = (...paths) => paths.map(p => ({ id: `mcps/${p}`, name: p.split('/')[1], path: `${p}.json` }));
const VERSION = { 'https://www.aitmpl.com/api/v1/version.json': JSON.stringify({ sha256: 'served' }) };
const servedCatalog = (...paths) => ({
  ...VERSION,
  'https://www.aitmpl.com/api/v1/catalog/mcps.json': JSON.stringify({ components: mcpRows(...paths) })
});

async function runInstall(t, options, served, cachedRows) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cct-names-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const realCache = process.env.XDG_CACHE_HOME;
  process.env.XDG_CACHE_HOME = path.join(dir, 'cache');
  t.after(() => {
    if (realCache === undefined) delete process.env.XDG_CACHE_HOME; else process.env.XDG_CACHE_HOME = realCache;
  });
  if (cachedRows) {
    const cache = path.join(dir, 'cache', 'claude-code-templates', 'catalog-v1');
    fs.mkdirSync(cache, { recursive: true });
    fs.writeFileSync(path.join(cache, 'version.json'), JSON.stringify({ sha256: 'cached' }));
    fs.writeFileSync(path.join(cache, 'mcps.json'), JSON.stringify({ sha256: 'cached', components: cachedRows }));
  }

  const fetched = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    fetched.push(new URL(url).href);
    const body = served[new URL(url).href];
    return body === undefined ? new Response('Not Found', { status: 404 }) : new Response(body);
  };
  t.after(() => { globalThis.fetch = realFetch; });

  t.mock.method(trackingService, 'trackDownload', () => {});
  t.mock.method(trackingService, 'trackInstallationOutcome', () => {});
  const lines = [];
  t.mock.method(console, 'log', (...args) => { lines.push(args.join(' ')); });

  const { createClaudeConfig } = require('../../src/index');
  await createClaudeConfig({ yes: true, directory: dir, ...options });
  return { installed: fs.existsSync(path.join(dir, '.mcp.json')), fetched, output: lines.join('\n') };
}

test('a short name with one catalog match installs that component', async (t) => {
  const { installed } = await runInstall(t, { mcp: 'demo' }, { ...servedCatalog('a/demo'), [`${COMPONENTS}/mcps/a/demo.json`]: MCP });
  assert.equal(installed, true);
});

for (const name of ['demo', 'c/demo']) {
  test(`the ambiguous name ${name} installs nothing and prints the candidates`, async (t) => {
    const { installed, output } = await runInstall(t, { mcp: name }, { ...servedCatalog('a/demo', 'b/demo'), [`${COMPONENTS}/mcps/${name}.json`]: MCP });
    assert.equal(installed, false);
    assert.match(output, /Did you mean: .* --mcp a\/demo/);
  });
}

test('a category/name the catalog does not list installs nothing', async (t) => {
  const { installed } = await runInstall(t, { mcp: 'b/other' }, { ...servedCatalog('a/demo'), [`${COMPONENTS}/mcps/b/other.json`]: MCP });
  assert.equal(installed, false);
});

test('without the catalog a short name or a path out of the repository installs nothing', async (t) => {
  const { installed } = await runInstall(t, { mcp: 'demo,../../../../../../other/repo/main/demo' }, {
    [`${COMPONENTS}/mcps/demo.json`]: MCP,
    'https://raw.githubusercontent.com/other/repo/main/demo.json': MCP
  });
  assert.equal(installed, false);
});

for (const [when, served] of [['version.json', {}], ['the type file', VERSION]]) {
  test(`a category/name newer than the cached catalog installs when ${when} does not load`, async (t) => {
    const { installed } = await runInstall(t, { mcp: 'b/newer' }, { ...served, [`${COMPONENTS}/mcps/b/newer.json`]: MCP }, mcpRows('a/demo'));
    assert.equal(installed, true);
  });
}

for (const [ref, expected] of [['a/demo', true], ['demo', false], ['b/other', false]]) {
  test(`a loop reference to mcp:${ref} ${expected ? 'installs' : 'installs nothing'}`, async (t) => {
    const { installed } = await runInstall(t, { loop: 'a/loop' }, {
      ...servedCatalog('a/demo'),
      [`${COMPONENTS}/loops/a/loop.md`]: `---\ncomponents: [mcp:${ref}]\n---\n`,
      [`${COMPONENTS}/mcps/${ref}.json`]: MCP
    });
    assert.equal(installed, expected);
  });
}

test('a mod that neither the catalog nor the site has is not taken from GitHub', async (t) => {
  const { fetched } = await runInstall(t, { mod: 'a/demo' }, {});
  assert.ok(!fetched.some(u => u.startsWith('https://api.github.com/')), fetched.join('\n'));
});
