'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

// The skill registry (cma-skills.json) goes to a scratch folder, never the real ~/.cache.
const scratchCache = fs.mkdtempSync(path.join(os.tmpdir(), 'cct-cma-cache-'));
process.env.XDG_CACHE_HOME = scratchCache;
test.after(() => fs.rmSync(scratchCache, { recursive: true, force: true }));
const t = require('../../src/managed-agents-try');

const plainChalk = new Proxy({}, { get: () => Object.assign((s) => s, { bold: (s) => s }) });
plainChalk.bold = (s) => s;

test('parseFrontmatter reads flat keys and the body', () => {
  const { data, body } = t.parseFrontmatter('---\nname: ui-dev\ndescription: "Builds UIs"\ntools: Read, Bash\nmodel: opus\n---\nYou build UIs.\n');
  assert.deepEqual(data, { name: 'ui-dev', description: 'Builds UIs', tools: 'Read, Bash', model: 'opus' });
  assert.equal(body, 'You build UIs.\n');
  assert.deepEqual(t.parseFrontmatter('no frontmatter').data, {});
});

test('mapModel maps aliases and keeps full ids', () => {
  assert.equal(t.mapModel('opus'), 'claude-opus-5-5');
  assert.equal(t.mapModel('haiku'), 'claude-haiku-5-5');
  assert.equal(t.mapModel('inherit'), 'claude-sonnet-5-5');
  assert.equal(t.mapModel(''), 'claude-sonnet-5-5');
  assert.equal(t.mapModel('claude-opus-4-8'), 'claude-opus-4-8');
  assert.equal(t.mapModel('gpt-5'), 'claude-sonnet-5-5');
});

test('mapTools maps Claude Code tools, drops the rest, adds read for skills', () => {
  const all = t.mapTools(undefined);
  assert.deepEqual(all.enabled, ['bash', 'read', 'write', 'edit', 'glob', 'grep', 'web_fetch', 'web_search']);
  assert.equal(all.toolset.type, 'agent_toolset_20260401');
  assert.deepEqual(all.toolset.default_config, { enabled: false });

  const some = t.mapTools('Bash, Write, MultiEdit, Task, TodoWrite, WebSearch');
  assert.deepEqual(some.enabled, ['bash', 'write', 'edit', 'web_search']);
  assert.deepEqual(some.dropped, ['Task', 'TodoWrite']);
  assert.deepEqual(some.toolset.configs, some.enabled.map(name => ({ name, enabled: true })));

  assert.ok(t.mapTools('Bash', { needsRead: true }).enabled.includes('read'));
});

test('commandPrompt fills $ARGUMENTS and positional args, or appends the prompt', () => {
  assert.equal(t.commandPrompt('---\ndescription: x\n---\nReview $ARGUMENTS now', 'src/app.ts'), 'Review src/app.ts now');
  assert.equal(t.commandPrompt('Compare $1 with $2', 'a.ts b.ts'), 'Compare a.ts with b.ts');
  assert.equal(t.commandPrompt('Write tests.', 'for utils'), 'Write tests.\n\nfor utils');
  assert.equal(t.commandPrompt('Write tests.', ''), 'Write tests.');
});

test('agentDefinition builds the agents.create body with a stable hash', () => {
  const md = '---\nname: ui-dev\ndescription: Builds UIs\ntools: Read, Edit\nmodel: haiku\n---\nYou build UIs.';
  const a = t.agentDefinition({ id: 'development-team/ui-dev', markdown: md, skills: [{ skillId: 'skill_1' }] });
  const b = t.agentDefinition({ id: 'development-team/ui-dev', markdown: md, skills: [{ skillId: 'skill_1' }] });
  assert.equal(a.hash, b.hash);
  assert.equal(a.definition.model, 'claude-haiku-5-5');
  assert.equal(a.definition.name, 'aitmpl ui-dev');
  assert.match(a.definition.system, /^You build UIs\./);
  assert.match(a.definition.system, /\/mnt\/session\/outputs\//);
  assert.deepEqual(a.definition.skills, [{ type: 'custom', skill_id: 'skill_1', version: 'latest' }]);
  assert.deepEqual(a.definition.metadata, { aitmpl_id: 'development-team/ui-dev', aitmpl_hash: a.hash });
  assert.doesNotMatch(JSON.stringify(a.definition), /Claude Code/);
  const c = t.agentDefinition({ id: 'development-team/ui-dev', markdown: md, skills: [{ skillId: 'skill_2' }] });
  assert.notEqual(a.hash, c.hash);
  const d = t.agentDefinition({ id: 'aitmpl/default', markdown: null });
  assert.equal(d.definition.model, 'claude-sonnet-5-5');
});

test('skillUpload prefixes files with the skill name and refuses reserved names', () => {
  const files = {
    'SKILL.md': { content: Buffer.from('---\nname: xlsx-helper\ndescription: d\n---\nbody') },
    'scripts/run.py': { content: Buffer.from('print(1)') }
  };
  const up = t.skillUpload('data/xlsx-helper', files);
  assert.equal(up.name, 'xlsx-helper');
  assert.deepEqual(up.files.map(f => f.path), ['xlsx-helper/SKILL.md', 'xlsx-helper/scripts/run.py']);
  assert.equal(up.hash, t.skillUpload('data/xlsx-helper', files).hash);
  assert.throws(() => t.skillUpload('x/y', { 'SKILL.md': { content: Buffer.from('---\nname: claude-helper\n---\n') } }), /claude/);
  assert.throws(() => t.skillUpload('x/y', { 'README.md': { content: Buffer.from('') } }), /no SKILL\.md/);
});

test('safeOutputPath keeps outputs inside the run folder', () => {
  assert.equal(t.safeOutputPath('report.md'), 'report.md');
  assert.equal(t.safeOutputPath('/mnt/session/outputs/site/index.html'), 'site/index.html');
  assert.equal(t.safeOutputPath('a\\b.txt'), 'a/b.txt');
  assert.equal(t.safeOutputPath('../../etc/passwd'), null);
  assert.equal(t.safeOutputPath('a/../../b'), null);
  assert.equal(t.safeOutputPath(''), null);
});

test('parseBudget accepts dollars within range', () => {
  assert.equal(t.parseBudget(undefined), 1);
  assert.equal(t.parseBudget('2.5'), 2.5);
  assert.equal(t.parseBudget('$3'), 3);
  assert.throws(() => t.parseBudget('0.01'), /between/);
  assert.throws(() => t.parseBudget('500'), /between/);
  assert.throws(() => t.parseBudget('abc'), /between/);
  assert.equal(t.formatListCost({ amount: '42', currency: 'USD' }), 'USD 0.42');
});

test('apiBase only accepts https or loopback http', () => {
  assert.equal(t.apiBase(undefined), 'https://api.anthropic.com');
  assert.equal(t.apiBase('http://127.0.0.1:9999/x'), 'http://127.0.0.1:9999');
  assert.equal(t.apiBase('https://proxy.example.com'), 'https://proxy.example.com');
  assert.throws(() => t.apiBase('http://evil.example.com'), /https/);
});

test('resolveAuth order: API key, auth token, ant, else a sign-in message', () => {
  const never = () => { throw new Error('should not spawn'); };
  assert.deepEqual(t.resolveAuth({ env: { ANTHROPIC_API_KEY: 'k' }, spawn: never }).headers, { 'x-api-key': 'k' });
  assert.deepEqual(t.resolveAuth({ env: { ANTHROPIC_AUTH_TOKEN: 'tok' }, spawn: never }).headers, { authorization: 'Bearer tok' });

  const calls = [];
  const token = 'sk-ant-oat01-abcdefghijklmnopqrstuvwxyz';
  const antSpawn = (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    if (args[0] === '--version') return { status: 0, stdout: 'ant 1.4.0\n', stderr: '' };
    return { status: 0, stdout: `${token}\n`, stderr: '' };
  };
  const auth = t.resolveAuth({ env: {}, spawn: antSpawn });
  assert.equal(auth.source, 'ant');
  assert.deepEqual(auth.headers, { authorization: `Bearer ${token}` });
  assert.deepEqual(calls[1].args, ['auth', 'print-credentials', '--access-token']);
  assert.equal(calls[1].opts.shell, false);
  assert.equal(calls[1].opts.cwd, os.tmpdir());

  // Apache Ant is never asked for credentials.
  const apache = (cmd, args) => args[0] === '--version' ? { status: 0, stdout: 'Apache Ant(TM) version 1.10.14' } : never();
  assert.throws(() => t.resolveAuth({ env: {}, spawn: apache }), /ant auth login/);
  // ant missing
  assert.throws(() => t.resolveAuth({ env: {}, spawn: () => ({ error: new Error('ENOENT') }) }), /ANTHROPIC_API_KEY/);
});

test('parseSse yields JSON events across chunk boundaries', async () => {
  async function* chunks() {
    yield Buffer.from('event: message\ndata: {"type":"agent.mes');
    yield Buffer.from('sage","id":"e1"}\n\n: keep-alive\n\ndata: {"type":"session.status_idle",');
    yield Buffer.from('"id":"e2","stop_reason":{"type":"end_turn"}}\r\n\r\n');
  }
  const events = [];
  for await (const e of t.parseSse(chunks())) events.push(e);
  assert.deepEqual(events.map(e => e.id), ['e1', 'e2']);
});

test('isFinalEvent stops on idle (not mid-run states) and termination', () => {
  assert.equal(t.isFinalEvent({ type: 'session.status_idle', stop_reason: { type: 'end_turn' } }), true);
  assert.equal(t.isFinalEvent({ type: 'session.status_idle', stop_reason: { type: 'budget_reached' } }), true);
  assert.equal(t.isFinalEvent({ type: 'session.status_running' }), false);
  assert.equal(t.isFinalEvent({ type: 'session.status_terminated' }), true);
});

test('runTry refuses unsupported types and missing prompts before any network call', async () => {
  const fetchImpl = () => { throw new Error('no network'); };
  const base = { prompt: 'x', yes: true };
  await assert.rejects(t.runTry({ ...base, items: [{ type: 'hook', name: 'a/b' }] }, { fetchImpl }), /Not supported: --hook a\/b/);
  await assert.rejects(t.runTry({ ...base, items: [{ type: 'agent', name: 'b' }] }, { fetchImpl }), /Expected "category\/name": --agent b/);
  await assert.rejects(t.runTry({ ...base, items: [{ type: 'command', name: '../../a/b' }] }, { fetchImpl }), /Expected "category\/name"/);
  await assert.rejects(t.runTry({ ...base, items: [{ type: 'agent', name: 'a/b' }, { type: 'agent', name: 'c/d' }] }, { fetchImpl }), /one agent/);
  await assert.rejects(t.runTry({ items: [{ type: 'agent', name: 'a/b' }], yes: true }, { fetchImpl }), /--prompt/);
  await assert.rejects(t.runTry({ ...base, items: [] }, { fetchImpl }), /needs an --agent/);
});

// ------------------------------------------------------------- end to end

/** A fake Managed Agents API on localhost: records requests, streams a scripted session. */
function fakeApi({ existingAgent = null } = {}) {
  const requests = [];
  const state = { agents: existingAgent ? [existingAgent] : [], skills: [], envs: [], streamOpen: false, sentBeforeStream: false };
  const sessionId = 'sesn_011TestSession42';
  let streamRes = null;

  const sendJson = (res, status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks);
    const url = new URL(req.url, 'http://x');
    requests.push({ method: req.method, path: url.pathname, query: url.search, headers: req.headers, body: raw });
    const body = req.headers['content-type'] === 'application/json' ? JSON.parse(raw.toString() || '{}') : null;

    if (req.headers['x-api-key'] !== 'test-key') return sendJson(res, 401, { error: { message: 'bad key' } });
    if (req.method === 'GET' && url.pathname === '/v1/skills') return sendJson(res, 200, { data: state.skills, next_page: null });
    if (req.method === 'POST' && url.pathname === '/v1/skills') {
      const n = state.skills.length + 1;
      const skill = { id: `skill_${n}`, display_name: raw.toString().match(/name="display_name"\r\n\r\n([^\r]+)/)[1], latest_version_id: `skver_${n}_1`, versions: 1 };
      state.skills.push(skill);
      return sendJson(res, 200, skill);
    }
    const skillPath = url.pathname.match(/^\/v1\/skills\/([^/]+)(\/versions)?$/);
    if (skillPath) {
      const skill = state.skills.find(sk => sk.id === skillPath[1]);
      if (!skill) return sendJson(res, 404, { error: { message: 'skill not found' } });
      if (req.method === 'GET' && !skillPath[2]) return sendJson(res, 200, skill);
      if (req.method === 'POST' && skillPath[2]) {
        skill.versions += 1;
        skill.latest_version_id = `skver_${skill.id.slice(6)}_${skill.versions}`;
        return sendJson(res, 200, { id: skill.latest_version_id, skill_id: skill.id, type: 'skill_version' });
      }
    }
    if (req.method === 'GET' && url.pathname === '/v1/agents') return sendJson(res, 200, { data: state.agents, next_page: null });
    if (req.method === 'POST' && url.pathname === '/v1/agents') {
      const agent = { id: `agent_${state.agents.length + 1}`, ...body };
      state.agents.push(agent);
      return sendJson(res, 200, agent);
    }
    if (req.method === 'GET' && url.pathname === '/v1/environments') return sendJson(res, 200, { data: state.envs, next_page: null });
    if (req.method === 'POST' && url.pathname === '/v1/environments') {
      const env = { id: 'env_1', ...body };
      state.envs.push(env);
      return sendJson(res, 200, env);
    }
    if (req.method === 'POST' && url.pathname === '/v1/sessions') return sendJson(res, 200, { id: sessionId, status: 'idle' });
    if (req.method === 'GET' && url.pathname === `/v1/sessions/${sessionId}/events/stream`) {
      state.streamOpen = true;
      streamRes = res;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(': connected\n\n');
      return;
    }
    if (req.method === 'POST' && url.pathname === `/v1/sessions/${sessionId}/events`) {
      if (!state.streamOpen) state.sentBeforeStream = true;
      sendJson(res, 200, { data: body.events });
      if (body.events[0].type === 'user.message' && streamRes) {
        const events = [
          { type: 'session.status_running', id: 'ev1' },
          { type: 'agent.tool_use', id: 'ev2', name: 'bash', input: { command: 'mkdir -p /mnt/session/outputs && echo hi > /mnt/session/outputs/report.md' } },
          { type: 'agent.tool_result', id: 'ev3', tool_use_id: 'ev2', is_error: false },
          { type: 'agent.message', id: 'ev4', content: [{ type: 'text', text: 'Done. Wrote report.md' }] },
          { type: 'session.usage', id: 'ev5', usage: { list_cost: { amount: '7', currency: 'USD' } } },
          { type: 'session.status_idle', id: 'ev6', stop_reason: { type: 'end_turn' } }
        ];
        for (const e of events) streamRes.write(`event: message\ndata: ${JSON.stringify(e)}\n\n`);
      }
      return;
    }
    if (req.method === 'GET' && url.pathname === '/v1/files') {
      return sendJson(res, 200, { data: [
        { id: 'file_1', filename: 'report.md', downloadable: true },
        { id: 'file_2', filename: '../../escape.txt', downloadable: true },
        { id: 'file_3', filename: 'report.md', downloadable: true }
      ], next_page: null });
    }
    if (req.method === 'GET' && url.pathname === '/v1/files/file_1/content') {
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      return res.end('hi\n');
    }
    if (req.method === 'GET' && url.pathname === '/v1/files/file_3/content') {
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      return res.end('second\n');
    }
    if (req.method === 'POST' && url.pathname === `/v1/sessions/${sessionId}/archive`) return sendJson(res, 200, { id: sessionId, status: 'terminated' });
    sendJson(res, 404, { error: { message: `no route ${req.method} ${url.pathname}` } });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => {
    resolve({ server, requests, state, sessionId, base: `http://127.0.0.1:${server.address().port}` });
  }));
}

function gitBlobSha(buf) {
  return crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
}

/** fetch for the catalog (GitHub) with fixed content; everything else goes to the real fetch. */
function catalogFetch() {
  const agentMd = '---\nname: report-writer\ndescription: Writes reports\ntools: Bash, Write, Task\nmodel: sonnet\n---\nYou write reports.';
  const commandMd = '---\ndescription: Summarize\n---\nSummarize $ARGUMENTS in a report.';
  const skillMd = Buffer.from('---\nname: report-style\ndescription: House style\n---\nUse short sentences.');
  const commit = 'a'.repeat(40);
  return async (url, init) => {
    const u = String(url);
    const text = (s, status = 200) => new Response(s, { status });
    if (u.endsWith('/agents/business/report-writer.md')) return text(agentMd);
    if (u.endsWith('/commands/docs/summarize.md')) return text(commandMd);
    if (u.endsWith('/skills/writing/report-style/source.json')) return text('', 404);
    if (u === 'https://api.github.com/repos/davila7/claude-code-templates/commits/main') return text(commit);
    if (u.startsWith('https://api.github.com/repos/davila7/claude-code-templates/git/trees/')) {
      return new Response(JSON.stringify({ tree: [{ type: 'blob', path: 'SKILL.md', sha: gitBlobSha(skillMd), mode: '100644', size: skillMd.length }] }), { status: 200 });
    }
    if (u.endsWith(`/${commit}/cli-tool/components/skills/writing/report-style/SKILL.md`)) return new Response(skillMd);
    if (u.includes('raw.githubusercontent.com') && /LICENSE|NOTICE|COPYING|License|license/.test(u)) return text('', 404);
    if (u.startsWith('http://127.0.0.1')) return fetch(url, init);
    throw new Error(`unexpected fetch ${u}`);
  };
}

test('runTry end to end against a fake API: uploads, creates, streams, downloads, archives', async () => {
  const api = await fakeApi();
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'cct-try-'));
  let printed = '';
  try {
    const result = await t.runTry({
      items: [
        { type: 'agent', name: 'business/report-writer' },
        { type: 'skill', name: 'writing/report-style' },
        { type: 'command', name: 'docs/summarize' }
      ],
      prompt: 'the Q3 notes',
      budget: '2',
      yes: true,
      targetDir: out
    }, {
      fetchImpl: catalogFetch(),
      env: { ANTHROPIC_API_KEY: 'test-key' },
      baseUrl: api.base,
      write: (s) => { printed += s; },
      chalk: plainChalk,
      delays: [0],
      handleSignals: false
    });

    assert.equal(result.stopReason, 'end_turn');
    // two outputs named report.md: the second gets a suffix instead of overwriting the first
    assert.deepEqual(result.outputs, ['report.md', 'report-2.md']);
    assert.equal(fs.readFileSync(path.join(result.outDir, 'report.md'), 'utf8'), 'hi\n');
    assert.equal(fs.readFileSync(path.join(result.outDir, 'report-2.md'), 'utf8'), 'second\n');
    assert.match(printed, /Loading components from the catalog/);
    assert.match(printed, /slightly over/);
    assert.ok(printed.includes(`2 files in ${result.outDir}/`), 'prints the absolute path outside the current folder');
    assert.ok(!fs.existsSync(path.join(out, '..', 'escape.txt')));
    assert.equal(path.dirname(result.outDir), out);

    // headers on every API call
    for (const r of api.requests) {
      assert.equal(r.headers['anthropic-version'], '2026-10-21');
      assert.equal(r.headers['anthropic-beta'], 'managed-agents-2026-04-01');
    }
    // skill upload: multipart, files under the skill name, the SKILL.md name as display_name
    const upload = api.requests.find(r => r.method === 'POST' && r.path === '/v1/skills');
    assert.match(upload.headers['content-type'], /^multipart\/form-data/);
    assert.match(upload.body.toString(), /filename="report-style\/SKILL\.md"/);
    assert.equal(api.state.skills[0].display_name, 'report-style');
    // agent: tools mapped, Task dropped, read added for the skill, skill attached
    const agent = api.state.agents[0];
    assert.equal(agent.model, 'claude-sonnet-5-5');
    assert.deepEqual(agent.tools[0].configs.map(c => c.name), ['bash', 'read', 'write']);
    assert.deepEqual(agent.skills, [{ type: 'custom', skill_id: 'skill_1', version: 'skver_1_1' }]);
    assert.match(printed, /not available in the cloud: Task/);
    // environment: limited networking
    assert.deepEqual(api.state.envs[0].config.networking, { type: 'limited', allow_package_managers: true, allowed_hosts: [] });
    // session: budget in cents, stream opened before the message
    const session = api.requests.find(r => r.method === 'POST' && r.path === '/v1/sessions');
    const sessionBody = JSON.parse(session.body.toString());
    assert.deepEqual(sessionBody.budget, { type: 'limit', max_list_cost: { amount: '200', currency: 'USD' } });
    assert.equal(sessionBody.initial_events, undefined);
    assert.equal(api.state.sentBeforeStream, false);
    const message = api.requests.find(r => r.method === 'POST' && r.path.endsWith('/events'));
    assert.equal(JSON.parse(message.body.toString()).events[0].content[0].text, 'Summarize the Q3 notes in a report.');
    // archived after the download
    assert.ok(api.requests.some(r => r.path.endsWith('/archive')));
    assert.match(printed, /Done\. Wrote report\.md/);
    assert.match(printed, /› bash  mkdir -p/);
    assert.match(printed, /list cost USD 0\.07/);
    assert.match(printed, /skipped a file with an unsafe name/);
  } finally {
    api.server.closeAllConnections();
    api.server.close();
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('runTry reuses an agent with the same hash and asks before spending', async () => {
  const md = '---\nname: report-writer\ndescription: Writes reports\ntools: Bash, Write, Task\nmodel: sonnet\n---\nYou write reports.';
  const { definition, hash } = t.agentDefinition({ id: 'business/report-writer', markdown: md });
  const api = await fakeApi({ existingAgent: { id: 'agent_existing', ...definition, metadata: { aitmpl_id: 'business/report-writer', aitmpl_hash: hash } } });
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'cct-try-'));
  try {
    const deps = {
      fetchImpl: catalogFetch(),
      env: { ANTHROPIC_API_KEY: 'test-key' },
      baseUrl: api.base,
      write: () => {},
      chalk: plainChalk,
      delays: [0],
      handleSignals: false,
      isInteractive: true
    };
    const declined = await t.runTry({ items: [{ type: 'agent', name: 'business/report-writer' }], prompt: 'go', targetDir: out }, { ...deps, confirm: async () => false });
    assert.equal(declined.stopReason, 'canceled');
    assert.equal(api.requests.length, 0);

    await assert.rejects(
      t.runTry({ items: [{ type: 'agent', name: 'business/report-writer' }], prompt: 'go', targetDir: out }, { ...deps, isInteractive: false }),
      /--yes/
    );

    const result = await t.runTry({ items: [{ type: 'agent', name: 'business/report-writer' }], prompt: 'go', targetDir: out }, { ...deps, confirm: async () => true });
    assert.equal(result.stopReason, 'end_turn');
    assert.ok(!api.requests.some(r => r.method === 'POST' && r.path === '/v1/agents'), 'no new agent');
    const session = api.requests.find(r => r.method === 'POST' && r.path === '/v1/sessions');
    assert.equal(JSON.parse(session.body.toString()).agent, 'agent_existing');
  } finally {
    api.server.closeAllConnections();
    api.server.close();
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('a 401 from the API says how to sign in again', async () => {
  const api = await fakeApi();
  try {
    await assert.rejects(
      t.runTry({ items: [{ type: 'agent', name: 'business/report-writer' }], prompt: 'go', yes: true, targetDir: os.tmpdir() }, {
        fetchImpl: catalogFetch(), env: { ANTHROPIC_API_KEY: 'wrong' }, baseUrl: api.base, write: () => {}, chalk: plainChalk, handleSignals: false
      }),
      /ant auth login/
    );
  } finally {
    api.server.closeAllConnections();
    api.server.close();
  }
});

test('followSession reconnects after a dropped stream and replays missed events once', async () => {
  const sse = (events) => (async function* () {
    for (const e of events) yield Buffer.from(`data: ${JSON.stringify(e)}\n\n`);
  })();
  const streams = [
    sse([{ type: 'agent.message', id: 'a', content: [{ type: 'text', text: 'one' }] }]),
    sse([{ type: 'agent.message', id: 'b', content: [{ type: 'text', text: 'two' }] }, { type: 'session.status_idle', id: 'c', stop_reason: { type: 'end_turn' } }])
  ];
  const posted = [];
  const client = {
    raw: async () => ({ body: streams.shift() }),
    post: async (p, body) => { posted.push(body); return {}; },
    list: async () => [
      { type: 'agent.message', id: 'a', content: [{ type: 'text', text: 'one' }] },
      { type: 'agent.message', id: 'b', content: [{ type: 'text', text: 'two' }] }
    ]
  };
  let printed = '';
  const state = await t.followSession(client, 'sesn_x', 'hello', { write: s => { printed += s; }, chalk: plainChalk, retryDelayMs: 0 });
  assert.equal(state.stopReason, 'end_turn');
  assert.equal(posted.length, 1, 'the message is sent once');
  assert.equal(printed.match(/one/g).length, 1);
  assert.equal(printed.match(/two/g).length, 1);
  assert.match(printed, /reconnecting/);
});

test('shortDescription keeps the first paragraph without <example> blocks', () => {
  assert.equal(t.shortDescription('Use this agent for data work. Specifically:\\n\\n<example>\\nContext: x</example>'), 'Use this agent for data work. Specifically:');
  assert.equal(t.shortDescription('Builds UIs <commentary>skip</commentary> fast'), 'Builds UIs skip fast');
  assert.equal(t.shortDescription('x'.repeat(600)).length, 500);
  assert.equal(t.shortDescription(undefined), '');
  assert.doesNotMatch(t.shortDescription('a <scr<script>ipt> b'), /[<>]/);
});

/** A fetch that never answers until its signal aborts (the timer stands in for the open socket). */
function hanging(url, init) {
  return new Promise((resolve, reject) => {
    const socket = setTimeout(() => reject(new Error('the timeout never fired')), 5000);
    init.signal.addEventListener('abort', () => { clearTimeout(socket); reject(init.signal.reason); });
  });
}

test('uniqueOutputPath adds -2, -3… before the extension', () => {
  const taken = new Set(['README.md', 'README-2.md', 'notes']);
  assert.equal(t.uniqueOutputPath('README.md', taken), 'README-3.md');
  assert.equal(t.uniqueOutputPath('notes', taken), 'notes-2');
  assert.equal(t.uniqueOutputPath('docs/a.tar.gz', new Set(['docs/a.tar.gz'])), 'docs/a.tar-2.gz');
  assert.equal(t.uniqueOutputPath('new.txt', taken), 'new.txt');
});

test('displayDir is relative inside the current folder and absolute outside it', () => {
  const cwd = path.join(os.tmpdir(), 'work');
  assert.equal(t.displayDir(path.join(cwd, 'cct-run-1'), cwd), 'cct-run-1');
  assert.equal(t.displayDir(path.join(os.tmpdir(), 'elsewhere', 'cct-run-1'), cwd), path.join(os.tmpdir(), 'elsewhere', 'cct-run-1'));
});

test('a catalog download that never answers fails with a timeout, before any API call', async () => {
  const started = Date.now();
  await assert.rejects(
    t.runTry({ items: [{ type: 'agent', name: 'business/report-writer' }], prompt: 'x', yes: true }, {
      fetchImpl: hanging, env: { ANTHROPIC_API_KEY: 'k' }, baseUrl: 'http://127.0.0.1:9', write: () => {}, chalk: plainChalk,
      handleSignals: false, catalogTimeoutMs: 50
    }),
    (error) => error instanceof t.TryError && /Timed out after 0 s downloading agent business\/report-writer from GitHub/.test(error.message)
  );
  assert.ok(Date.now() - started < 2000);
});

test('an API call that never answers fails with a readable timeout', async () => {
  const client = t.createClient({ auth: { headers: { 'x-api-key': 'k' } }, fetchImpl: hanging, baseUrl: 'http://127.0.0.1:9', timeoutMs: 50 });
  await assert.rejects(client.get('/v1/agents?limit=100'), /GET \/v1\/agents: no answer after 0 s/);
});

// ------------------------------------------------------------- phase 2: pre-built skills, export, web

test('a catalog copy of an Anthropic document skill attaches the pre-built one, and the session gets a title', async () => {
  const api = await fakeApi();
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'cct-try-'));
  let printed = '';
  try {
    await t.runTry({
      items: [{ type: 'skill', name: 'document-processing/xlsx' }, { type: 'skill', name: 'document-processing/xlsx-official' }],
      prompt: 'make a sheet',
      yes: true,
      targetDir: out
    }, {
      fetchImpl: catalogFetch(), env: { ANTHROPIC_API_KEY: 'test-key' }, baseUrl: api.base,
      write: (s) => { printed += s; }, chalk: plainChalk, delays: [0], handleSignals: false
    });
    // nothing downloaded or uploaded for it, and one reference for both catalog names
    assert.ok(!api.requests.some(r => r.method === 'POST' && r.path === '/v1/skills'));
    assert.deepEqual(api.state.agents[0].skills, [{ type: 'anthropic', skill_id: 'xlsx' }]);
    assert.match(printed, /Anthropic's pre-built xlsx/);
    const body = JSON.parse(api.requests.find(r => r.method === 'POST' && r.path === '/v1/sessions').body.toString());
    assert.equal(body.title, 'aitmpl try: document-processing/xlsx');
    assert.deepEqual(body.metadata, { source: 'aitmpl-try' });
    assert.ok(printed.includes(t.consoleSessionUrl(api.sessionId)));
  } finally {
    api.server.closeAllConnections();
    api.server.close();
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('toYaml writes block YAML that quotes anything ambiguous', () => {
  const text = t.toYaml({ name: 'report-writer', description: 'Writes: reports', n: 2, on: true, empty: [], tools: [{ type: 'x', configs: [{ name: 'bash', enabled: true }] }], skills: ['../skills/a', { type: 'anthropic', skill_id: 'pdf' }], word: 'yes' });
  assert.equal(text, [
    'name: report-writer',
    'description: "Writes: reports"',
    'n: 2',
    'on: true',
    'empty: []',
    'tools:',
    '  - type: x',
    '    configs:',
    '      - name: bash',
    '        enabled: true',
    'skills:',
    '  - ../skills/a',
    '  - type: anthropic',
    '    skill_id: pdf',
    'word: "yes"'
  ].join('\n'));
});

test('exportForApply writes an ant apply agent file and its skills, and never overwrites', async () => {
  const prepared = await t.prepareComponents([
    { type: 'agent', name: 'business/report-writer' },
    { type: 'skill', name: 'writing/report-style' },
    { type: 'skill', name: 'document-processing/pdf' }
  ], { fetchImpl: catalogFetch() });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cct-export-'));
  try {
    const { written, agentFile } = t.exportForApply(prepared, path.join(dir, 'agent'));
    assert.equal(agentFile, 'agents/report-writer.md');
    assert.deepEqual(written.sort(), ['agents/report-writer.md', 'skills/report-style/SKILL.md']);
    const text = fs.readFileSync(path.join(dir, 'agent', agentFile), 'utf8');
    const [, front, body] = text.match(/^---\n([\s\S]*?)\n---\n\n([\s\S]*)$/);
    assert.match(front, /^name: report-writer$/m);
    assert.match(front, /^model: claude-sonnet-5-5$/m);
    assert.match(front, /^skills:\n  - \.\.\/skills\/report-style\n  - type: anthropic\n    skill_id: pdf$/m);
    assert.match(front, /^metadata:\n  aitmpl_id: business\/report-writer$/m);
    assert.match(body, /You write reports\./);
    assert.throws(() => t.exportForApply(prepared, path.join(dir, 'agent')), /not empty/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function rawGet(port, pathname, host) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: pathname, headers: { host } }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end();
  });
}

test('--try --web: token and host checks, a run streamed over SSE, files served from the run folder', async () => {
  const { startTryWeb } = require('../../src/managed-agents-web');
  const api = await fakeApi();
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'cct-web-'));
  let web;
  try {
    web = await startTryWeb({
      items: [{ type: 'agent', name: 'business/report-writer' }, { type: 'skill', name: 'writing/report-style' }],
      budget: '2',
      targetDir: out
    }, {
      fetchImpl: catalogFetch(), env: { ANTHROPIC_API_KEY: 'test-key' }, baseUrl: api.base,
      write: () => {}, chalk: plainChalk, delays: [0], openBrowser: false
    });
    const base = `http://127.0.0.1:${web.port}`;
    const h = { 'x-aitmpl-token': web.token };

    // no token, wrong token, wrong Host (DNS rebinding)
    assert.equal((await fetch(`${base}/`)).status, 403);
    assert.equal((await fetch(`${base}/?t=nope`)).status, 403);
    assert.equal(await rawGet(web.port, `/?t=${web.token}`, `evil.example:${web.port}`), 421);
    assert.equal(await rawGet(web.port, `/?t=${web.token}`, `127.0.0.1:${web.port}`), 200);

    const page = await fetch(web.url);
    assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
    assert.match(await page.text(), /Try in the cloud/);

    const stack = await (await fetch(`${base}/api/stack`, { headers: h })).json();
    assert.equal(stack.agent, 'business/report-writer');
    assert.deepEqual(stack.skills, [{ id: 'writing/report-style', prebuilt: null }]);
    assert.equal(stack.needsPrompt, true);
    assert.equal(stack.defaultBudget, 2);

    const post = (body, type = 'application/json') => fetch(`${base}/api/run`, { method: 'POST', headers: { ...h, 'content-type': type }, body });
    assert.equal((await post('{"prompt":"x"}', 'text/plain')).status, 415);
    const noTask = await post('{}');
    assert.equal(noTask.status, 400);
    assert.match((await noTask.json()).error, /Write a task/);

    // follow the events, then start the run
    const controller = new AbortController();
    const events = [];
    const stream = await fetch(`${base}/api/events?t=${web.token}`, { signal: controller.signal });
    const collected = (async () => {
      try {
        for await (const entry of t.parseSse(stream.body)) {
          events.push(entry);
          if (entry.event.type === 'local.done' || entry.event.type === 'local.error') break;
        }
      } finally {
        controller.abort();
      }
    })();
    const started = await post(JSON.stringify({ prompt: 'write the report', budget: '0.5' }));
    assert.equal(started.status, 200);
    await collected;

    const types = events.map(e => e.event.type);
    for (const type of ['local.started', 'local.skill', 'local.session', 'agent.tool_use', 'agent.message', 'session.usage', 'local.done']) {
      assert.ok(types.includes(type), `missing ${type} in ${types.join(', ')}`);
    }
    assert.deepEqual(events.map(e => e.seq), events.map((_, i) => i));
    const done = events.at(-1).event;
    assert.equal(done.stopReason, 'end_turn');
    assert.equal(done.listCost, 'USD 0.07');
    assert.deepEqual(done.files, [{ index: 0, path: 'report.md' }, { index: 1, path: 'report-2.md' }]);
    assert.equal(done.consoleUrl, t.consoleSessionUrl(api.sessionId));
    const session = JSON.parse(api.requests.find(r => r.method === 'POST' && r.path === '/v1/sessions').body.toString());
    assert.equal(session.budget.max_list_cost.amount, '50');

    const file = await fetch(`${base}/api/files/0`, { headers: h });
    assert.equal(await file.text(), 'hi\n');
    assert.match(file.headers.get('content-security-policy'), /sandbox/);
    assert.equal((await fetch(`${base}/api/files/0`)).status, 403);
    assert.equal((await fetch(`${base}/api/files/7`, { headers: h })).status, 404);
  } finally {
    if (web) web.close();
    api.server.closeAllConnections();
    api.server.close();
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('a signed-out ant runs `ant auth login` at a terminal, never in a script', () => {
  const token = 'sk-ant-oat01-abcdefghijklmnopqrstuvwxyz';
  let signedIn = false;
  const calls = [];
  const spawn = (cmd, args, opts) => {
    calls.push({ args, opts });
    if (args[0] === '--version') return { status: 0, stdout: 'ant 1.4.0' };
    if (args[1] === 'login') { signedIn = true; return { status: 0 }; }
    return signedIn ? { status: 0, stdout: token } : { status: 1, stdout: '', stderr: 'not logged in' };
  };
  const notes = [];
  const listeners = process.listenerCount('SIGINT');
  let guarded = false;
  const spawnChecked = (cmd, args, opts) => {
    if (args[1] === 'login') guarded = process.listenerCount('SIGINT') === listeners + 1;
    return spawn(cmd, args, opts);
  };
  const auth = t.resolveAuth({ env: {}, spawn: spawnChecked, interactive: true, write: m => notes.push(m) });
  assert.equal(guarded, true, 'Ctrl+C during the login does not kill the CLI');
  assert.equal(process.listenerCount('SIGINT'), listeners, 'the SIGINT guard is removed afterwards');
  assert.equal(auth.headers.authorization, `Bearer ${token}`);
  const login = calls.find(c => c.args[1] === 'login');
  assert.deepEqual(login.args, ['auth', 'login']);
  assert.equal(login.opts.stdio, 'inherit');
  assert.equal(login.opts.shell, false);
  assert.match(notes.join(''), /ant auth login/);

  signedIn = false;
  calls.length = 0;
  assert.throws(() => t.resolveAuth({ env: {}, spawn, interactive: false }), /ant auth login/);
  assert.equal(calls.some(c => c.args[1] === 'login'), false, 'no login prompt without a terminal');

  // A failed or cancelled login ends with the sign-in message.
  const cancelled = (cmd, args) => args[0] === '--version' ? { status: 0, stdout: 'ant 1.4.0' } : { status: 1, stdout: '' };
  assert.throws(() => t.resolveAuth({ env: {}, spawn: cancelled, interactive: true, write: () => {} }), /No Claude Console credentials/);
});

test('skills: reused by content, a new version when it changes, a new skill when the old one is gone', async () => {
  const api = await fakeApi();
  try {
    const client = t.createClient({ auth: { headers: { 'x-api-key': 'test-key' } }, fetchImpl: fetch, baseUrl: api.base });
    const file = path.join(fs.mkdtempSync(path.join(scratchCache, 'reg-')), 'cma-skills.json');
    const registry = t.loadSkillRegistry(file);
    const plan = (text) => [{ id: 'writing/report-style', upload: t.skillUpload('writing/report-style', { 'SKILL.md': { content: Buffer.from(`---\nname: report-style\ndescription: d\n---\n${text}`) } }) }];
    const states = [];
    const run = (text) => t.attachSkills(client, plan(text), s => states.push(s.state), registry);

    const first = await run('v1');
    assert.deepEqual(first, [{ type: 'custom', skillId: 'skill_1', versionId: 'skver_1_1' }]);
    assert.equal(api.state.skills[0].display_name, 'report-style');
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).skills['writing/report-style'][0].skillId, 'skill_1');

    assert.deepEqual(await run('v1'), first, 'same content: same skill and version');
    const second = await run('v2');
    assert.deepEqual(second, [{ type: 'custom', skillId: 'skill_1', versionId: 'skver_1_2' }], 'changed content: a new version of the same skill');
    assert.equal(api.state.skills.length, 1);
    // A reloaded registry (next CLI run) remembers it.
    assert.deepEqual(await t.attachSkills(client, plan('v2'), () => {}, t.loadSkillRegistry(file)), second);

    // The Console skill was deleted: start a new one rather than fail.
    api.state.skills.length = 0;
    const third = await run('v2');
    assert.equal(third[0].skillId, 'skill_1');
    assert.equal(api.state.skills.length, 1);
    assert.deepEqual(states, ['uploaded', 'reused', 'updated', 'uploaded']);

    // The agent pins the recorded version, so a new version is a new agent with that content.
    const a = t.agentDefinition({ id: 'x/y', skills: first });
    const b = t.agentDefinition({ id: 'x/y', skills: second });
    assert.deepEqual(b.definition.skills, [{ type: 'custom', skill_id: 'skill_1', version: 'skver_1_2' }]);
    assert.notEqual(a.hash, b.hash);

    // Another organization (its skill IDs are 404 here) keeps its own entry next to this one.
    const orgB = await fakeApi();
    try {
      const clientB = t.createClient({ auth: { headers: { 'x-api-key': 'test-key' } }, fetchImpl: fetch, baseUrl: orgB.base });
      orgB.state.skills.push({ id: 'skill_other', display_name: 'x', latest_version_id: 'skver_x', versions: 1 });
      const inB = await t.attachSkills(clientB, plan('v2'), () => {}, registry);
      assert.equal(inB[0].skillId, 'skill_2');
      assert.deepEqual(registry.list('writing/report-style').map(e => e.skillId), ['skill_2', 'skill_1']);
      assert.deepEqual(await run('v2'), third, 'back in the first organization: its skill is reused, not duplicated');
    } finally {
      orgB.server.closeAllConnections();
      orgB.server.close();
    }
  } finally {
    api.server.closeAllConnections();
    api.server.close();
  }
});

test('two CLI runs writing the registry at once keep each other\'s entries', () => {
  const file = path.join(fs.mkdtempSync(path.join(scratchCache, 'reg-')), 'cma-skills.json');
  const runA = t.loadSkillRegistry(file);
  const runB = t.loadSkillRegistry(file);
  runA.put('a/one', { skillId: 'skill_a', versionId: 'v', hash: 'h' });
  runB.put('b/two', { skillId: 'skill_b', versionId: 'v', hash: 'h' });
  const fresh = t.loadSkillRegistry(file);
  assert.equal(fresh.list('a/one')[0].skillId, 'skill_a');
  assert.equal(fresh.list('b/two')[0].skillId, 'skill_b');
  fresh.drop('a/one', 'skill_a');
  assert.deepEqual(fresh.list('a/one'), []);
});

test('the skill registry lives in the CLI cache folder and survives a broken file', () => {
  assert.equal(t.skillRegistryPath({ XDG_CACHE_HOME: '/tmp/x' }), path.join('/tmp/x', 'claude-code-templates', 'cma-skills.json'));
  assert.equal(t.skillRegistryPath({}), path.join(os.homedir(), '.cache', 'claude-code-templates', 'cma-skills.json'));
  const file = path.join(fs.mkdtempSync(path.join(scratchCache, 'reg-')), 'cma-skills.json');
  fs.writeFileSync(file, '{not json');
  assert.deepEqual(t.loadSkillRegistry(file).list('a/b'), []);
});

test('ant auth login is offered only with both TTYs and no CI', () => {
  const tty = { isTTY: true };
  const pipe = { isTTY: false };
  assert.equal(t.isInteractiveTerminal({ env: {}, stdin: tty, stdout: tty }), true);
  assert.equal(t.isInteractiveTerminal({ env: {}, stdin: pipe, stdout: tty }), false);
  assert.equal(t.isInteractiveTerminal({ env: {}, stdin: tty, stdout: pipe }), false);
  assert.equal(t.isInteractiveTerminal({ env: { CI: 'true' }, stdin: tty, stdout: tty }), false);
  // Without `interactive`, resolveAuth uses that check.
  const calls = [];
  const signedOut = (cmd, args) => { calls.push(args); return args[0] === '--version' ? { status: 0, stdout: 'ant 1.4.0' } : { status: 1, stdout: '' }; };
  assert.throws(() => t.resolveAuth({ env: {}, spawn: signedOut, write: () => {} }), /No Claude Console credentials/);
  assert.equal(calls.some(a => a[1] === 'login'), t.isInteractiveTerminal(), 'login is attempted only when the default check sees a terminal');
  calls.length = 0;
  assert.throws(() => t.resolveAuth({ env: { CI: '1' }, spawn: signedOut }), /No Claude Console credentials/);
  assert.equal(calls.some(a => a[1] === 'login'), false, 'CI never gets a login prompt');
});

test('the sign-in message for --to-cma says an upload costs nothing', () => {
  const missing = () => ({ error: new Error('ENOENT') });
  assert.throws(() => t.resolveAuth({ env: {}, spawn: missing, purpose: 'upload', interactive: false }), (e) => /--to-cma/.test(e.message) && /costs nothing/.test(e.message) && !/--try/.test(e.message));
  assert.throws(() => t.resolveAuth({ env: {}, spawn: missing, interactive: false }), /--try runs/);
});

test('an ant token can be renewed more than once in a session', () => {
  const tokens = ['tok-first-aaaaaaaaaaaaaaaaaaaa', 'tok-second-bbbbbbbbbbbbbbbbbbb', 'tok-second-bbbbbbbbbbbbbbbbbbb', 'tok-third-cccccccccccccccccccc'];
  let i = 0;
  const spawn = (cmd, args) => (args[0] === '--version' ? { status: 0, stdout: 'ant 1.4.0' } : { status: 0, stdout: tokens[i++] });
  const auth = t.resolveAuth({ env: {}, spawn });
  assert.equal(auth.refresh(), true);
  assert.equal(auth.headers.authorization, `Bearer ${tokens[1]}`);
  assert.equal(auth.refresh(), false, 'the same token again is no renewal');
  assert.equal(auth.refresh(), true);
  assert.equal(auth.headers.authorization, `Bearer ${tokens[3]}`);
});

test('--to-cma uploads skills and creates the agent without a session, then reuses them', async () => {
  const api = await fakeApi();
  const items = [
    { type: 'agent', name: 'business/report-writer' },
    { type: 'skill', name: 'writing/report-style' },
    { type: 'skill', name: 'document-processing/docx' }
  ];
  const deps = () => {
    const d = { fetchImpl: catalogFetch(), env: { ANTHROPIC_API_KEY: 'test-key' }, baseUrl: api.base, chalk: plainChalk, printed: '' };
    d.write = (s) => { d.printed += s; };
    return d;
  };
  try {
    const first = deps();
    const result = await t.toCma({ items }, first);
    assert.deepEqual(result.skills.map(s => [s.id, s.state]), [['writing/report-style', 'uploaded'], ['document-processing/docx', 'prebuilt']]);
    assert.equal(result.agentId, 'agent_1');
    assert.deepEqual(api.state.agents[0].skills, [
      { type: 'custom', skill_id: 'skill_1', version: 'skver_1_1' },
      { type: 'anthropic', skill_id: 'docx' }
    ]);
    assert.ok(!api.requests.some(r => r.path === '/v1/sessions' || r.path === '/v1/environments'), 'no session, no environment');
    assert.match(first.printed, /skill {2}writing\/report-style {2}uploaded/);
    assert.match(first.printed, /agent {2}business\/report-writer {2}created/);
    assert.match(first.printed, /no tokens or session time were billed/);

    const second = deps();
    await t.toCma({ items }, second);
    assert.equal(api.requests.filter(r => r.method === 'POST' && r.path === '/v1/skills').length, 1);
    assert.equal(api.requests.filter(r => r.method === 'POST' && r.path === '/v1/agents').length, 1);
    assert.match(second.printed, /already uploaded/);
    assert.match(second.printed, /already created/);

    await assert.rejects(t.toCma({ items: [{ type: 'command', name: 'docs/summarize' }] }, deps()), /A command is a prompt/);
  } finally {
    api.server.closeAllConnections();
    api.server.close();
  }
});
