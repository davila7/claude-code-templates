'use strict';

// The page served by `--try --web` (managed-agents-web.js). One self-contained
// document: no external scripts, fonts or images, so the CSP can stay at
// default-src 'none'. Every value from the API or the agent is written with
// textContent, never as HTML.

const STYLE = `
:root{--bg:#0b0b0a;--surface:#131311;--raised:#1a1a17;--border:#2a2a26;--text:#ededea;--muted:#9b9b94;--faint:#6d6d67;--accent:#d57455;--ok:#7fb685;--warn:#d9a54a;--err:#e0705f;color-scheme:dark}
*{box-sizing:border-box}
html,body{margin:0;background:var(--bg);color:var(--text);font:14px/1.5 Geist,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
code,pre,.mono{font-family:"Geist Mono",ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12.5px}
header{display:flex;align-items:center;gap:12px;padding:14px 24px;border-bottom:1px solid var(--border)}
header .mark{width:18px;height:18px;display:grid;grid-template-columns:1fr 1fr;gap:2px}
header .mark i{background:var(--accent);border-radius:2px}header .mark i:nth-child(2),header .mark i:nth-child(3){opacity:.55}
header h1{font-size:15px;font-weight:600;margin:0}
header .sub{color:var(--muted)}
header .auth{margin-left:auto;color:var(--faint);font-size:12px}
main{display:grid;grid-template-columns:340px 1fr;gap:0;min-height:calc(100vh - 51px)}
aside{border-right:1px solid var(--border);padding:20px 20px 32px;display:flex;flex-direction:column;gap:18px}
section.run{padding:20px 28px 40px;min-width:0}
h2{font-size:11px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--faint);margin:0 0 8px}
.card{background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:12px 14px}
.row{display:flex;justify-content:space-between;gap:10px;padding:3px 0}
.row .k{color:var(--muted)}.row .v{text-align:right;overflow-wrap:anywhere}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}
.chip{border:1px solid var(--border);background:var(--raised);border-radius:999px;padding:2px 10px;font-size:12px}
.chip small{color:var(--faint);margin-left:4px}
.note{color:var(--faint);font-size:12px;margin:6px 0 0}
label{display:block;color:var(--muted);font-size:12px;margin-bottom:6px}
textarea,input{width:100%;background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:8px;padding:10px 12px;font:inherit}
textarea{min-height:140px;resize:vertical}
textarea:focus,input:focus{outline:none;border-color:var(--accent)}
.budget{display:flex;align-items:center;gap:8px}.budget span{color:var(--muted)}.budget input{width:110px}
.actions{display:flex;gap:8px}
button{font:inherit;border-radius:8px;padding:9px 16px;border:1px solid var(--border);background:var(--raised);color:var(--text);cursor:pointer}
button.primary{background:var(--accent);border-color:var(--accent);color:#1a0f0b;font-weight:600}
button:disabled{opacity:.45;cursor:default}
.error{color:var(--err);font-size:13px;min-height:1em}
.meter{display:flex;align-items:center;gap:14px;margin-bottom:16px}
.bar{flex:1;height:6px;background:var(--raised);border-radius:999px;overflow:hidden}
.bar i{display:block;height:100%;width:0;background:var(--accent);transition:width .4s}
.meter .cost{color:var(--muted);white-space:nowrap}
.status{display:flex;align-items:center;gap:10px;color:var(--muted);margin-bottom:14px;min-height:22px}
.dot{width:8px;height:8px;border-radius:50%;background:var(--faint)}
.dot.live{background:var(--accent);animation:pulse 1.4s infinite}.dot.ok{background:var(--ok)}.dot.warn{background:var(--warn)}.dot.err{background:var(--err)}
@keyframes pulse{50%{opacity:.35}}
@media (prefers-reduced-motion:reduce){.dot.live{animation:none}.bar i{transition:none}}
.status a{color:var(--accent);margin-left:auto;text-decoration:none}.status a:hover{text-decoration:underline}
.empty{color:var(--faint);border:1px dashed var(--border);border-radius:10px;padding:40px;text-align:center}
.log{display:flex;flex-direction:column;gap:8px}
.msg{white-space:pre-wrap;overflow-wrap:anywhere;padding:2px 0}
.msg.user{background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:10px 14px;color:var(--muted)}
.sys{color:var(--faint);font-size:12.5px}
.sys.warn{color:var(--warn)}.sys.err{color:var(--err)}
details.tool{border:1px solid var(--border);border-radius:8px;background:var(--surface)}
details.tool summary{list-style:none;display:flex;gap:10px;align-items:center;padding:7px 12px;cursor:pointer}
details.tool summary::-webkit-details-marker{display:none}
details.tool .name{color:var(--text)}details.tool .detail{color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0}
details.tool .dur{color:var(--faint);font-size:12px;white-space:nowrap}
details.tool.err{border-color:#5a2d26}details.tool.err .dur{color:var(--err)}
details.tool pre{margin:0;border-top:1px solid var(--border);padding:10px 12px;max-height:320px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--muted)}
.files{margin-top:22px}
.file{display:flex;align-items:center;gap:10px;padding:8px 12px;border:1px solid var(--border);border-radius:8px;background:var(--surface);margin-bottom:6px}
.file .p{flex:1;overflow-wrap:anywhere}
.file a,.file button{font-size:12px;color:var(--accent);background:none;border:none;padding:0;cursor:pointer;text-decoration:none}
.preview{border:1px solid var(--border);border-radius:8px;margin:0 0 10px;background:var(--surface)}
.preview pre{margin:0;padding:12px 14px;max-height:480px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere}
.preview img{display:block;max-width:100%;margin:0 auto;padding:12px}
.done{margin-top:18px;padding:12px 14px;border-radius:10px;border:1px solid var(--border);background:var(--surface)}
.done strong{display:block;margin-bottom:2px}
@media (max-width:860px){main{grid-template-columns:1fr}aside{border-right:none;border-bottom:1px solid var(--border)}}
`;

const SCRIPT = `
(() => {
  const token = new URLSearchParams(location.search).get('t') || '';
  const $ = (id) => document.getElementById(id);
  const el = (tag, attrs, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v; else n.setAttribute(k, v);
    }
    for (const kid of kids) if (kid !== null && kid !== undefined) n.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return n;
  };
  const api = async (path, body) => {
    const res = await fetch(path, {
      method: body ? 'POST' : 'GET',
      headers: Object.assign({ 'x-aitmpl-token': token }, body ? { 'content-type': 'application/json' } : {}),
      body: body ? JSON.stringify(body) : undefined
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
    return data;
  };
  const oneLine = (s, max) => { s = String(s || '').replace(/\\s+/g, ' ').trim(); return s.length > max ? s.slice(0, max - 1) + '…' : s; };
  const usd = (n) => 'USD ' + Number(n).toFixed(2);
  const secs = (ms) => ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(ms < 10000 ? 1 : 0) + ' s';
  const textOf = (content) => (content || []).filter(b => b && b.type === 'text').map(b => b.text).join('\\n');

  let stack = null, runId = null, lastSeq = -1, budget = 0, active = false;
  let tools = new Map(), files = [];

  function setStatus(kind, text, consoleUrl) {
    const s = $('status'); s.textContent = '';
    s.append(el('span', { class: 'dot ' + kind }), el('span', { text }));
    if (consoleUrl) s.append(el('a', { href: consoleUrl, target: '_blank', rel: 'noopener noreferrer', text: 'Open in your Console ↗' }));
  }
  function setCost(cents) {
    const spent = cents / 100;
    $('cost').textContent = usd(spent) + ' of ' + usd(budget);
    $('bar').style.width = Math.min(100, budget > 0 ? (spent / budget) * 100 : 0) + '%';
  }
  function setActive(on) {
    active = on;
    $('run').disabled = on; $('stop').disabled = !on;
    $('prompt').disabled = on; $('budget').disabled = on;
    $('run').textContent = on ? 'Running…' : (runId ? 'Run again' : 'Run');
  }
  function add(node) {
    const log = $('log');
    const nearBottom = window.innerHeight + window.scrollY >= document.body.scrollHeight - 80;
    log.append(node);
    if (nearBottom) node.scrollIntoView({ block: 'end' });
  }
  function reset() {
    $('log').textContent = ''; $('files').textContent = ''; $('empty').hidden = true;
    tools = new Map(); files = [];
  }

  function toolDetail(input) {
    input = input || {};
    return input.command || input.file_path || input.path || input.pattern || input.url || input.query || '';
  }

  function onEntry(entry) {
    if (entry.run !== runId) { runId = entry.run; lastSeq = -1; reset(); }
    if (entry.seq <= lastSeq) return;
    lastSeq = entry.seq;
    const e = entry.event || {};
    switch (e.type) {
      case 'local.started':
        budget = e.budgetUsd; setCost(0); setActive(true);
        if (e.prompt) add(el('div', { class: 'msg user', text: e.prompt }));
        setStatus('live', 'Starting');
        break;
      case 'local.status': setStatus('live', e.text); break;
      case 'local.skill':
        add(el('div', { class: 'sys', text: e.state === 'prebuilt' ? 'Skill ' + e.name + ' (Anthropic pre-built)' : (e.state === 'reused' ? 'Reusing skill ' : e.state === 'updated' ? 'Uploaded a new version of skill ' : 'Uploaded skill ') + e.name }));
        break;
      case 'local.session':
        $('consoleLink').href = e.consoleUrl;
        setStatus('live', 'Session ' + e.sessionId, e.consoleUrl);
        break;
      case 'local.warning': add(el('div', { class: 'sys warn', text: e.text })); break;
      case 'local.error':
        add(el('div', { class: 'sys err', text: e.text }));
        setStatus('err', 'Stopped with an error'); setActive(false);
        break;
      case 'local.done': finish(e); break;
      case 'session.status_running': setStatus('live', 'Working', $('consoleLink').href || null); break;
      case 'agent.message': {
        const text = textOf(e.content).trim();
        if (text) add(el('div', { class: 'msg', text }));
        break;
      }
      case 'agent.tool_use':
      case 'agent.mcp_tool_use': {
        const detail = toolDetail(e.input);
        const dur = el('span', { class: 'dur', text: 'running' });
        const body = el('pre', { text: JSON.stringify(e.input || {}, null, 2) });
        const row = el('details', { class: 'tool' },
          el('summary', null, el('span', { class: 'name mono', text: (e.server_name ? e.server_name + ' · ' : '') + e.name }), el('span', { class: 'detail mono', text: oneLine(detail, 160) }), dur),
          body);
        tools.set(e.id, { row, dur, at: entry.at });
        add(row);
        break;
      }
      case 'agent.tool_result':
      case 'agent.mcp_tool_result': {
        const t = tools.get(e.tool_use_id || e.mcp_tool_use_id);
        if (!t) break;
        t.dur.textContent = (e.is_error ? 'error · ' : '') + secs(Math.max(0, entry.at - t.at));
        if (e.is_error) t.row.classList.add('err');
        const out = textOf(e.content);
        if (out) t.row.append(el('pre', { text: out.length > 4000 ? out.slice(0, 4000) + '\\n…' : out }));
        break;
      }
      case 'agent.thread_context_compacted': add(el('div', { class: 'sys', text: 'Context compacted' })); break;
      case 'session.status_rescheduled': add(el('div', { class: 'sys warn', text: 'Transient error, retrying' })); break;
      case 'session.error': {
        const err = e.error || {};
        const retrying = err.retry_status && err.retry_status.type === 'retrying';
        add(el('div', { class: 'sys ' + (retrying ? 'warn' : 'err'), text: (retrying ? 'Retrying after: ' : 'Error: ') + (err.message || err.type || 'unknown') }));
        break;
      }
      case 'session.usage':
        if (e.usage && e.usage.list_cost) setCost(Number(e.usage.list_cost.amount) || 0);
        break;
      default: break;
    }
  }

  const REASONS = {
    end_turn: ['ok', 'Finished'],
    budget_reached: ['warn', 'Stopped at the budget (the last model call can go slightly over)'],
    retries_exhausted: ['err', 'Stopped after repeated errors'],
    refusal: ['warn', 'The model declined the task'],
    requires_action: ['warn', 'The agent asked for input this run cannot give'],
    'session.status_terminated': ['err', 'Ended by an unrecoverable error'],
    'session.deleted': ['err', 'The session was deleted']
  };

  function finish(e) {
    const [kind, text] = REASONS[e.stopReason] || ['warn', 'Stopped' + (e.stopReason ? ' (' + e.stopReason + ')' : '')];
    setStatus(kind, text, e.consoleUrl);
    setActive(false);
    const box = el('div', { class: 'done' }, el('strong', { text }));
    if (e.listCost) box.append(el('div', { class: 'sys', text: 'List cost ' + e.listCost }));
    box.append(el('div', { class: 'sys', text: e.outDir ? (e.files.length + ' file' + (e.files.length === 1 ? '' : 's') + ' saved to ' + e.outDir) : 'No output files' }));
    box.append(el('div', { class: 'sys', text: 'The session is archived; its history stays in your Console.' }));
    add(box);
    files = e.files || [];
    renderFiles();
  }

  const TEXT = /\\.(md|txt|csv|json|html|svg|log|py|js|ts|tsx|jsx|css|ya?ml|xml|sh|sql)$/i;
  const IMAGE = /\\.(png|jpe?g|gif|webp)$/i;
  function fileUrl(i, download) { return '/api/files/' + i + '?t=' + encodeURIComponent(token) + (download ? '&download=1' : ''); }

  function renderFiles() {
    const box = $('files'); box.textContent = '';
    if (!files.length) return;
    box.append(el('h2', { text: 'Output files' }));
    for (const f of files) {
      const preview = el('div', { class: 'preview', hidden: '' });
      const actions = [];
      if (TEXT.test(f.path) || IMAGE.test(f.path)) {
        const btn = el('button', { type: 'button', text: 'Preview' });
        btn.addEventListener('click', () => togglePreview(f, preview, btn));
        actions.push(btn);
      } else {
        actions.push(el('a', { href: fileUrl(f.index), target: '_blank', rel: 'noopener noreferrer', text: 'Open' }));
      }
      actions.push(el('a', { href: fileUrl(f.index, true), text: 'Download' }));
      box.append(el('div', { class: 'file' }, el('span', { class: 'p mono', text: f.path }), ...actions), preview);
    }
  }

  async function togglePreview(f, box, btn) {
    if (!box.hidden) { box.hidden = true; btn.textContent = 'Preview'; return; }
    box.hidden = false; btn.textContent = 'Hide';
    if (box.dataset.loaded) return;
    box.dataset.loaded = '1';
    if (IMAGE.test(f.path)) { box.append(el('img', { src: fileUrl(f.index), alt: f.path })); return; }
    try {
      const res = await fetch('/api/files/' + f.index, { headers: { 'x-aitmpl-token': token } });
      const text = await res.text();
      box.append(el('pre', { text: text.length > 200000 ? text.slice(0, 200000) + '\\n… (truncated, download the file for the rest)' : text }));
    } catch (err) {
      box.append(el('pre', { text: 'Could not load the file: ' + err.message }));
    }
  }

  function renderStack(s) {
    const box = $('stack'); box.textContent = '';
    box.append(el('div', { class: 'row' }, el('span', { class: 'k', text: 'Agent' }), el('span', { class: 'v', text: s.agent || 'default' })));
    box.append(el('div', { class: 'row' }, el('span', { class: 'k', text: 'Model' }), el('span', { class: 'v mono', text: s.model })));
    if (s.command) box.append(el('div', { class: 'row' }, el('span', { class: 'k', text: 'Command' }), el('span', { class: 'v', text: s.command })));
    box.append(el('div', { class: 'row' }, el('span', { class: 'k', text: 'Network' }), el('span', { class: 'v', text: 'limited' })));
    if (s.skills.length) {
      const chips = el('div', { class: 'chips' });
      for (const sk of s.skills) chips.append(el('span', { class: 'chip' }, sk.id, sk.prebuilt ? el('small', { text: 'pre-built' }) : null));
      box.append(el('div', { class: 'row' }, el('span', { class: 'k', text: 'Skills' }), el('span', { class: 'v', text: String(s.skills.length) })), chips);
    }
    if (s.droppedTools && s.droppedTools.length) box.append(el('p', { class: 'note', text: 'Not available in the cloud: ' + s.droppedTools.join(', ') }));
    $('auth').textContent = ({ api_key: 'Using ANTHROPIC_API_KEY', auth_token: 'Using ANTHROPIC_AUTH_TOKEN', ant: 'Signed in with ant' })[s.auth] || '';
    $('budget').value = s.defaultBudget;
    $('budget').max = s.maxBudget;
    $('prompt').placeholder = s.needsPrompt ? 'What should the agent do?' : 'Optional: arguments for ' + s.command;
  }

  function connect() {
    const es = new EventSource('/api/events?t=' + encodeURIComponent(token));
    es.onmessage = (m) => { try { onEntry(JSON.parse(m.data)); } catch (err) { console.error(err); } };
  }

  $('run').addEventListener('click', async () => {
    $('error').textContent = '';
    try {
      setActive(true);
      await api('/api/run', { prompt: $('prompt').value, budget: $('budget').value });
    } catch (err) {
      $('error').textContent = err.message;
      setActive(false);
    }
  });
  $('stop').addEventListener('click', async () => {
    try { await api('/api/stop', {}); } catch (err) { $('error').textContent = err.message; }
  });
  $('prompt').addEventListener('keydown', (ev) => { if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter' && !active) $('run').click(); });

  api('/api/stack').then((s) => { stack = s; renderStack(s); connect(); }).catch((err) => { $('error').textContent = err.message; });
})();
`;

function renderPage() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Try in the cloud · aitmpl</title>
<style>${STYLE}</style>
</head>
<body>
<header>
  <span class="mark" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
  <h1>Try in the cloud</h1><span class="sub">Claude Managed Agents</span>
  <span class="auth" id="auth"></span>
</header>
<main>
  <aside>
    <div><h2>Your agent</h2><div class="card" id="stack"><span class="sys">Loading…</span></div></div>
    <div>
      <label for="prompt">Task</label>
      <textarea id="prompt" spellcheck="true"></textarea>
    </div>
    <div>
      <label for="budget">Budget for this run</label>
      <div class="budget"><span>USD</span><input id="budget" type="number" min="0.05" step="0.05" inputmode="decimal"></div>
      <p class="note">List cost, billed to your Console organization. Checked after each model call, so the last call can go slightly over.</p>
    </div>
    <div class="actions"><button class="primary" id="run" type="button">Run</button><button id="stop" type="button" disabled>Stop</button></div>
    <div class="error" id="error" role="alert"></div>
    <p class="note">This page runs on your computer. Your credentials stay in the terminal that opened it. <a id="consoleLink" hidden></a></p>
  </aside>
  <section class="run">
    <div class="meter"><div class="bar"><i id="bar"></i></div><span class="cost mono" id="cost">USD 0.00</span></div>
    <div class="status" id="status"><span class="dot"></span><span>Ready</span></div>
    <div class="empty" id="empty">Write a task and press Run. The session's messages, tool calls and files show up here as they happen.</div>
    <div class="log" id="log" aria-live="polite"></div>
    <div class="files" id="files"></div>
  </section>
</main>
<script>${SCRIPT}</script>
</body>
</html>`;
}

module.exports = { renderPage };
