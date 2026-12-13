'use strict';

// `--try --web`: the same run as --try, watched from a page on this computer.
// A server on 127.0.0.1 holds the credentials (ant sign-in or API key) and talks
// to Claude Managed Agents; the page only talks to that server, with a random
// token, so no key ever reaches a browser or aitmpl.com.

const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const t = require('./managed-agents-try');
const { renderPage } = require('./managed-agents-web-page');

const MAX_BODY = 64 * 1024;
const MAX_LOG = 5000;

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new t.TryError('Request too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch {
        reject(new t.TryError('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function sameToken(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

const MIME = {
  '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.csv': 'text/csv; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.html': 'text/plain; charset=utf-8', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf'
};

/**
 * Start the local page. Returns { url, server, close, done } where done resolves
 * when the server closes. deps as in runTry, plus openBrowser and port.
 */
async function startTryWeb({ items, budget, targetDir }, deps = {}) {
  const chalk = deps.chalk || require('chalk');
  const write = deps.write || (s => process.stdout.write(s));
  t.validateItems(items);
  const defaultBudget = t.parseBudget(budget);
  const fetchImpl = deps.fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!fetchImpl) throw new t.TryError('--try needs Node.js 18 or later.');

  const auth = t.resolveAuth({ env: deps.env, spawn: deps.spawn, interactive: deps.isInteractive });
  const client = t.createClient({ auth, fetchImpl, baseUrl: t.apiBase(deps.baseUrl || (deps.env || process.env).CCT_TRY_API_BASE), timeoutMs: deps.apiTimeoutMs });

  write(chalk.gray('Loading components from the catalog…\n'));
  const prepared = await t.prepareComponents(items, { fetchImpl, catalogTimeoutMs: deps.catalogTimeoutMs });
  const baseDir = path.resolve(targetDir || process.cwd());
  const token = deps.token || crypto.randomBytes(24).toString('hex');

  const stack = {
    agent: prepared.agentItem ? prepared.agentItem.name : null,
    model: prepared.preview.definition.model,
    skills: prepared.skillPlan.map(s => ({ id: s.id, prebuilt: s.prebuilt || null })),
    command: prepared.commandItem ? prepared.commandItem.name : null,
    droppedTools: prepared.preview.droppedTools,
    defaultBudget,
    maxBudget: 100,
    needsPrompt: !prepared.commandItem,
    auth: auth.source
  };

  // One run at a time. Its events are kept so a reloaded page replays them.
  let run = null;
  const listeners = new Set();
  const emit = (event) => {
    if (!run) return;
    const entry = { seq: run.nextSeq++, at: Date.now(), event };
    run.log.push(entry);
    if (run.log.length > MAX_LOG) run.log.splice(0, run.log.length - MAX_LOG);
    for (const l of listeners) l(entry);
  };

  async function startRun({ prompt, budget: runBudget }) {
    if (run && run.active) throw new t.TryError('A session is already running. Stop it first.');
    const userPrompt = typeof prompt === 'string' ? prompt.trim() : '';
    if (!userPrompt && !prepared.commandItem) throw new t.TryError('Write a task for the agent first.');
    if (userPrompt.length > 20000) throw new t.TryError('The task is too long (20,000 characters at most).');
    const budgetUsd = t.parseBudget(runBudget === undefined || runBudget === '' ? defaultBudget : runBudget);
    const message = prepared.commandMarkdown ? t.commandPrompt(prepared.commandMarkdown, userPrompt) : userPrompt;
    run = { id: crypto.randomBytes(6).toString('hex'), active: true, log: [], nextSeq: 0, sessionId: null, outDir: null, files: [], budgetUsd };
    const current = run;
    emit({ type: 'local.started', prompt: userPrompt, budgetUsd });
    (async () => {
      try {
        emit({ type: 'local.status', text: 'Preparing skills' });
        const attached = await t.attachSkills(client, prepared.skillPlan, (s) => emit({ type: 'local.skill', ...s }));
        emit({ type: 'local.status', text: 'Creating the session' });
        const { sessionId } = await t.createTrySession(client, prepared, attached, budgetUsd);
        current.sessionId = sessionId;
        emit({ type: 'local.session', sessionId, consoleUrl: t.consoleSessionUrl(sessionId) });
        write(chalk.gray(`  session ${sessionId}\n`));
        let state;
        try {
          state = await t.followSession(client, sessionId, message, { onEvent: emit, retryDelayMs: deps.retryDelayMs });
        } catch (error) {
          await client.post(`/v1/sessions/${sessionId}/events`, { events: [{ type: 'user.interrupt' }] }).catch(() => {});
          throw new t.TryError(`Lost the session (${error.message}). The agent was asked to stop; its history is in your Console.`);
        }
        let outputs = [];
        if (state.stopReason !== 'session.deleted') {
          emit({ type: 'local.status', text: 'Downloading output files' });
          current.outDir = path.join(baseDir, `cct-run-${sessionId.replace(/^sesn_/, '').slice(-8)}`);
          try {
            outputs = await t.downloadOutputs(client, sessionId, current.outDir, { write: () => {}, chalk, delays: deps.delays });
          } catch (error) {
            emit({ type: 'local.warning', text: `Could not download the outputs: ${error.message}` });
          }
          if (state.stopReason !== 'session.status_terminated') {
            await client.raw('POST', `/v1/sessions/${sessionId}/archive`).catch(() => {});
          }
        }
        current.files = outputs;
        emit({
          type: 'local.done',
          stopReason: state.stopReason,
          listCost: t.formatListCost(state.listCost),
          files: outputs.map((rel, i) => ({ index: i, path: rel })),
          outDir: outputs.length > 0 ? current.outDir : null,
          consoleUrl: t.consoleSessionUrl(sessionId)
        });
        write(chalk.gray(`  ${state.stopReason || 'stopped'}${outputs.length ? `, ${outputs.length} file(s) in ${t.displayDir(current.outDir)}` : ''}\n`));
        if (deps.onRunEnd) deps.onRunEnd({ stopReason: state.stopReason, outputs, sessionId });
      } catch (error) {
        emit({ type: 'local.error', text: error.message });
        if (deps.onRunEnd) deps.onRunEnd({ stopReason: 'error', outputs: [], sessionId: current.sessionId, error });
      } finally {
        current.active = false;
      }
    })();
    return { runId: current.id };
  }

  async function stopRun() {
    if (!run || !run.active || !run.sessionId) return false;
    await client.post(`/v1/sessions/${run.sessionId}/events`, { events: [{ type: 'user.interrupt' }] });
    emit({ type: 'local.status', text: 'Asked the agent to stop' });
    return true;
  }

  let port = 0;
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      // DNS rebinding: only answer requests addressed to the loopback address itself.
      if (req.headers.host !== `127.0.0.1:${port}`) return sendJson(res, 421, { error: 'Wrong host' });
      const given = url.searchParams.get('t') || req.headers['x-aitmpl-token'];
      if (!sameToken(given, token)) return sendJson(res, 403, { error: 'Open the link printed in your terminal.' });

      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'referrer-policy': 'no-referrer',
          'x-frame-options': 'DENY',
          'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
        });
        return res.end(renderPage());
      }
      if (req.method === 'GET' && url.pathname === '/api/stack') return sendJson(res, 200, stack);
      if (req.method === 'POST' && url.pathname === '/api/run') {
        if (!String(req.headers['content-type'] || '').startsWith('application/json')) return sendJson(res, 415, { error: 'JSON only' });
        const body = await readJson(req);
        return sendJson(res, 200, await startRun(body));
      }
      if (req.method === 'POST' && url.pathname === '/api/stop') return sendJson(res, 200, { stopped: await stopRun() });
      if (req.method === 'GET' && url.pathname === '/api/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        res.write(': connected\n\n');
        const from = Number(url.searchParams.get('from') || 0);
        const runId = url.searchParams.get('run');
        const send = (entry) => res.write(`data: ${JSON.stringify({ run: run && run.id, ...entry })}\n\n`);
        if (run && (!runId || runId === run.id)) for (const entry of run.log) if (entry.seq >= from) send(entry);
        const keepAlive = setInterval(() => res.write(': ping\n\n'), 15000);
        listeners.add(send);
        req.on('close', () => {
          clearInterval(keepAlive);
          listeners.delete(send);
        });
        return undefined;
      }
      const fileMatch = url.pathname.match(/^\/api\/files\/(\d+)$/);
      if (req.method === 'GET' && fileMatch && run && run.outDir) {
        const rel = run.files[Number(fileMatch[1])];
        if (!rel) return sendJson(res, 404, { error: 'No such file' });
        const target = path.join(run.outDir, rel);
        if (!target.startsWith(run.outDir + path.sep)) return sendJson(res, 404, { error: 'No such file' });
        const type = MIME[path.extname(rel).toLowerCase()] || 'application/octet-stream';
        const download = url.searchParams.get('download') === '1';
        res.writeHead(200, {
          'content-type': type,
          'x-content-type-options': 'nosniff',
          'content-security-policy': "default-src 'none'; sandbox",
          'content-disposition': `${download ? 'attachment' : 'inline'}; filename="${path.basename(rel).replace(/["\\\r\n]/g, '_')}"`
        });
        return fs.createReadStream(target).pipe(res);
      }
      return sendJson(res, 404, { error: 'Not found' });
    } catch (error) {
      const status = error instanceof t.TryError ? 400 : 500;
      return sendJson(res, status, { error: error.message });
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(deps.port || 0, '127.0.0.1', () => {
      port = server.address().port;
      resolve();
    });
  });
  const url = `http://127.0.0.1:${port}/?t=${token}`;
  const done = new Promise(resolve => server.once('close', resolve));
  const close = () => {
    for (const l of listeners) listeners.delete(l);
    server.closeAllConnections && server.closeAllConnections();
    server.close();
  };

  write(`${chalk.bold('Try in the cloud')} ${chalk.gray('· Claude Managed Agents')}\n`);
  write(`  open ${url}\n`);
  write(chalk.gray('  The page runs on this computer only. Press Ctrl+C here to close it.\n'));
  if (deps.openBrowser !== false) {
    try {
      await require('open')(url);
    } catch {
      // The link is printed; opening the browser is a convenience.
    }
  }
  return { url, port, token, server, close, done, stack, stopRun };
}

module.exports = { startTryWeb };
