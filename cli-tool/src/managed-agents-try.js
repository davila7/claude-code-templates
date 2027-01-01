'use strict';

/**
 * --try: run catalog components in a Claude Managed Agents cloud session
 * instead of installing them.
 *
 *   npx claude-code-templates@latest --try --agent frontend-developer --prompt "..."
 *   npx claude-code-templates@latest --try --skill document-processing/xlsx --prompt "..."
 *   npx claude-code-templates@latest --try --command code-review --prompt "src/"
 *
 * - An agent .md becomes a Managed Agents agent (body = system prompt, tools
 *   and model from the frontmatter). Without --agent a plain default agent runs.
 * - Each skill folder is uploaded to /v1/skills and attached to the agent.
 * - A command's body (with $ARGUMENTS filled from --prompt) is the first message.
 * - Agents and skills are reused across runs, so a second run of the same
 *   component uploads nothing. Agents are found again by a content hash in
 *   their metadata. Skills carry their own SKILL.md name in the Console; this
 *   machine remembers which skill it uploaded for each catalog id and with
 *   which content (~/.cache/claude-code-templates/cma-skills.json), and a
 *   changed skill becomes a new version of the same Console skill.
 * - The session runs in a cloud environment with limited networking (package
 *   managers allowed) under a list-cost budget (--budget, USD 1 by default).
 *   Nothing ever runs on this machine: there is no local fallback.
 * - Events stream to the terminal; files the agent writes to
 *   /mnt/session/outputs/ are downloaded to ./cct-run-<id>/, then the session
 *   is archived (its history stays in the Console).
 *
 * Auth, in order: ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN, or the token of
 * `ant auth login` (Anthropic's CLI) read with `ant auth print-credentials`.
 * Runs are billed to that Console organization. Managed Agents is not
 * available on a Claude.ai subscription.
 *
 * Plain fetch, no SDK: the CLI keeps its dependency list short.
 */

const crypto = require('crypto');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { spawnSync } = require('child_process');
const { isCatalogPath } = require('./catalog-lookup');

const API_BASE = 'https://api.anthropic.com';
const API_VERSION = '2026-10-21';
const BETA = 'managed-agents-2026-04-01';
const REPO = 'davila7/claude-code-templates';
const COMPONENTS_RAW = `https://raw.githubusercontent.com/${REPO}/main/cli-tool/components`;
const ENVIRONMENT_NAME = 'aitmpl-try-limited-v1';
const DEFAULT_AGENT_ID = 'aitmpl/default';
const DEFAULT_MODEL = 'claude-sonnet-5-5';
const DEFAULT_BUDGET_USD = 1;
const MAX_BUDGET_USD = 100;
const MAX_SKILLS = 20;
const OUTPUTS_DIR = '/mnt/session/outputs/';

// Claude Code agent frontmatter `model:` aliases.
const MODEL_ALIASES = {
  sonnet: 'claude-sonnet-5-5',
  opus: 'claude-opus-5-5',
  haiku: 'claude-haiku-5-5',
  fable: 'claude-fable-5-2'
};

// Claude Code tool names -> agent_toolset_20260401 tool names.
const TOOL_MAP = {
  bash: 'bash',
  read: 'read',
  write: 'write',
  edit: 'edit',
  multiedit: 'edit',
  glob: 'glob',
  grep: 'grep',
  ls: 'glob',
  webfetch: 'web_fetch',
  websearch: 'web_search'
};
const ALL_TOOLS = ['bash', 'read', 'write', 'edit', 'glob', 'grep', 'web_fetch', 'web_search'];

// Component types --try can run. The rest have no Managed Agents counterpart
// (hooks, settings, mods) or come later (remote MCP servers, loops, plugins).
const TRY_TYPES = ['agent', 'skill', 'command'];

// Catalog copies of Anthropic's document skills. Every workspace already has
// these pre-built (type: anthropic), so they are attached by id, not uploaded.
const PREBUILT_SKILLS = {
  'document-processing/xlsx': 'xlsx',
  'document-processing/xlsx-official': 'xlsx',
  'document-processing/docx': 'docx',
  'document-processing/docx-official': 'docx',
  'document-processing/pptx': 'pptx',
  'document-processing/pptx-official': 'pptx',
  'document-processing/pdf': 'pdf',
  'document-processing/pdf-official': 'pdf'
};

const CONSOLE_SESSIONS = 'https://platform.claude.com/workspaces/default/agents/sessions/';

const RUN_NOTE = [
  '',
  '',
  '# Where you are running',
  `You are running in a temporary cloud sandbox started from aitmpl.com. Write every file the person should keep to ${OUTPUTS_DIR} (create it if needed): that folder is copied to their computer when you finish. Nothing else is.`,
  'Files come back by file name only, without their folders. Give each file a distinct name, and when the work is a folder tree (a project, a docs site), also save it as one .zip or .tar.gz archive in that folder.'
].join('\n');

// GitHub downloads and API calls give up after this long (the event stream has no limit).
const CATALOG_TIMEOUT_MS = 30000;
const API_TIMEOUT_MS = 120000;

class TryError extends Error {}

// ---------------------------------------------------------------- parsing

/** Split a Markdown file into its YAML-ish frontmatter (flat key: value) and body. */
function parseFrontmatter(markdown) {
  const text = String(markdown).replace(/^﻿/, '');
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) return { data: {}, body: text };
  const data = {};
  for (const line of match[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!kv) continue;
    let value = kv[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    data[kv[1].toLowerCase()] = value;
  }
  return { data, body: text.slice(match[0].length) };
}

/** `model:` from an agent's frontmatter -> a Managed Agents model id. */
function mapModel(value) {
  const v = String(value || '').trim().toLowerCase();
  if (!v || v === 'inherit') return DEFAULT_MODEL;
  if (MODEL_ALIASES[v]) return MODEL_ALIASES[v];
  if (/^claude-[a-z0-9.-]+$/.test(v)) return v;
  return DEFAULT_MODEL;
}

/**
 * `tools:` from an agent's frontmatter -> the agent toolset. No list means
 * every tool (Claude Code's rule for subagents). Tools Managed Agents does not
 * have (Task, TodoWrite, MCP tools...) are dropped and returned in `dropped`.
 */
function mapTools(value, { needsRead = false } = {}) {
  const names = String(value || '').split(',').map(s => s.trim()).filter(Boolean);
  let enabled;
  const dropped = [];
  if (names.length === 0) {
    enabled = [...ALL_TOOLS];
  } else {
    enabled = [];
    for (const name of names) {
      const mapped = TOOL_MAP[name.toLowerCase().replace(/[^a-z]/g, '')];
      if (mapped) {
        if (!enabled.includes(mapped)) enabled.push(mapped);
      } else {
        dropped.push(name);
      }
    }
  }
  // Skills are read from the sandbox with the read tool.
  if (needsRead && !enabled.includes('read')) enabled.push('read');
  enabled.sort((a, b) => ALL_TOOLS.indexOf(a) - ALL_TOOLS.indexOf(b));
  return {
    toolset: {
      type: 'agent_toolset_20260401',
      default_config: { enabled: false },
      configs: enabled.map(name => ({ name, enabled: true }))
    },
    enabled,
    dropped
  };
}

/** A command's body as the first message: $ARGUMENTS (and $1..$9) filled from --prompt. */
function commandPrompt(markdown, userPrompt = '') {
  const { body } = parseFrontmatter(markdown);
  const args = String(userPrompt || '').trim();
  const words = args.split(/\s+/).filter(Boolean);
  const usesArgs = /\$ARGUMENTS|\$[1-9]/.test(body);
  let text = body
    .replace(/\$ARGUMENTS/g, args)
    .replace(/\$([1-9])/g, (_, n) => words[Number(n) - 1] || '');
  if (args && !usesArgs) text = `${text.trimEnd()}\n\n${args}`;
  return text.trim();
}

function shortHash(parts) {
  const h = crypto.createHash('sha256');
  for (const part of parts) {
    h.update(String(part.length));
    h.update(':');
    h.update(part);
  }
  return h.digest('hex').slice(0, 16);
}

/**
 * Catalog agent descriptions often carry <example> blocks for Claude Code's
 * subagent picker. Managed Agents only shows the description: keep the first
 * paragraph, without markup.
 */
function shortDescription(text) {
  const first = String(text || '').replace(/\\n/g, '\n').split(/<example>|\n\s*\n/)[0];
  // Drop everything between angle brackets, and the brackets themselves.
  let out = '';
  let depth = 0;
  for (const ch of first) {
    if (ch === '<') depth++;
    else if (ch === '>') depth = Math.max(0, depth - 1);
    else if (depth === 0) out += ch;
  }
  const plain = out.replace(/\s+/g, ' ').trim();
  return plain.length > 500 ? `${plain.slice(0, 499)}…` : plain;
}

/** The agents.create body for a catalog agent (or the default agent when markdown is null). */
function agentDefinition({ id, markdown, skills = [] }) {
  const needsRead = skills.length > 0;
  let data = {};
  let body = 'You are a capable general assistant. Do the task you are given, explain briefly what you did, and keep any files you make.';
  if (markdown) ({ data, body } = parseFrontmatter(markdown));
  const { toolset, dropped } = mapTools(data.tools, { needsRead });
  const system = `${body.trim()}${RUN_NOTE}`;
  const model = mapModel(data.model);
  const definition = {
    name: `aitmpl ${data.name || id.split('/').pop()}`.slice(0, 256),
    description: shortDescription(data.description) || `aitmpl.com component ${id}`,
    model,
    system,
    tools: [toolset],
    skills: skills.map(s => (s.type === 'anthropic'
      ? { type: 'anthropic', skill_id: s.skillId }
      : { type: 'custom', skill_id: s.skillId, version: s.versionId || 'latest' }))
  };
  const hash = shortHash([JSON.stringify(definition)]);
  definition.metadata = { aitmpl_id: id, aitmpl_hash: hash };
  return { definition, hash, droppedTools: dropped };
}

/** Skill files ({ rel: { content } }) -> { name, files: [{ path, content }], hash }. */
function skillUpload(id, files) {
  const skillMd = files['SKILL.md'];
  if (!skillMd) throw new TryError(`Skill ${id} has no SKILL.md`);
  const { data } = parseFrontmatter(skillMd.content.toString('utf8'));
  const name = String(data.name || id.split('/').pop()).trim();
  if (!/^[a-z0-9-]{1,64}$/.test(name)) {
    throw new TryError(`Skill ${id}: its name "${name}" is not accepted by the Skills API (lowercase letters, digits and hyphens, at most 64)`);
  }
  if (/anthropic|claude/.test(name)) {
    throw new TryError(`Skill ${id}: the Skills API refuses names containing "claude" or "anthropic" ("${name}")`);
  }
  const paths = Object.keys(files).sort();
  const hash = shortHash(paths.flatMap(p => [p, files[p].content.toString('base64')]));
  return { name, hash, files: paths.map(p => ({ path: `${name}/${p}`, content: files[p].content })) };
}

/** rel, or rel with -2, -3… before the extension when taken already holds it. */
function uniqueOutputPath(rel, taken) {
  if (!taken.has(rel)) return rel;
  const dir = path.posix.dirname(rel);
  const ext = path.posix.extname(rel);
  const stem = path.posix.basename(rel, ext);
  for (let i = 2; ; i++) {
    const name = `${stem}-${i}${ext}`;
    const candidate = dir === '.' ? name : `${dir}/${name}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** A Files API filename -> a safe path relative to the run folder, or null. */
function safeOutputPath(filename) {
  let rel = String(filename || '').replace(/\\/g, '/');
  if (rel.startsWith(OUTPUTS_DIR)) rel = rel.slice(OUTPUTS_DIR.length);
  rel = rel.replace(/^\/+/, '');
  const parts = rel.split('/').filter(p => p !== '' && p !== '.');
  if (parts.length === 0 || parts.some(p => p === '..' || p.includes('\0'))) return null;
  return parts.join('/');
}

function parseBudget(value) {
  if (value === undefined || value === null || value === true) return DEFAULT_BUDGET_USD;
  const usd = Number(String(value).replace(/^\$/, '').replace(/^usd\s*/i, ''));
  if (!Number.isFinite(usd) || usd < 0.1 || usd > MAX_BUDGET_USD) {
    throw new TryError(`--budget must be a number of US dollars between 0.10 and ${MAX_BUDGET_USD} (got "${value}")`);
  }
  return Math.round(usd * 100) / 100;
}

function formatUsd(amount) {
  return `USD ${Number(amount).toFixed(2)}`;
}

/** BetaMonetaryAmount ({ amount: cents as a string, currency }) -> "USD 0.42". */
function formatListCost(cost) {
  if (!cost || cost.amount === undefined) return null;
  const cents = Number(cost.amount);
  if (!Number.isFinite(cents)) return null;
  return `${cost.currency || 'USD'} ${(cents / 100).toFixed(2)}`;
}

// ---------------------------------------------------------------- auth

function looksLikeToken(text) {
  return /^[A-Za-z0-9._~+/=-]{20,}$/.test(text);
}

// A person at a terminal: stdin and stdout are TTYs and this is not CI.
function isInteractiveTerminal({ env = process.env, stdin = process.stdin, stdout = process.stdout } = {}) {
  return Boolean(stdin && stdin.isTTY && stdout && stdout.isTTY && !env.CI);
}

/**
 * Credentials for the API: { headers, source }. Throws a TryError that says how
 * to sign in when there are none. purpose: 'run' (--try, billed) or 'upload'
 * (--to-cma, free), for that message. interactive (default: isInteractiveTerminal)
 * lets a signed-out ant be fixed by running `ant auth login`.
 */
function resolveAuth({ env = process.env, spawn = spawnSync, purpose = 'run', interactive, write } = {}) {
  if (interactive === undefined) interactive = isInteractiveTerminal({ env });
  if (env.ANTHROPIC_API_KEY) {
    return { headers: { 'x-api-key': env.ANTHROPIC_API_KEY }, source: 'api_key' };
  }
  if (env.ANTHROPIC_AUTH_TOKEN) {
    return { headers: { authorization: `Bearer ${env.ANTHROPIC_AUTH_TOKEN}` }, source: 'auth_token' };
  }
  // Anthropic's CLI is also called `ant`, like Apache Ant. Run it from the temp
  // folder so an Apache Ant never picks up a build.xml, and skip it if
  // --version says it is Apache Ant.
  const opts = { cwd: os.tmpdir(), encoding: 'utf8', timeout: 20000, shell: false, windowsHide: true, env };
  const version = spawn('ant', ['--version'], opts);
  const versionText = `${version.stdout || ''}${version.stderr || ''}`;
  if (!version.error && version.status === 0 && !/apache/i.test(versionText)) {
    // print-credentials refreshes an expired token, so it is also how a long run renews it.
    const readToken = () => {
      const creds = spawn('ant', ['auth', 'print-credentials', '--access-token'], opts);
      const token = String(creds.stdout || '').trim();
      return !creds.error && creds.status === 0 && looksLikeToken(token) ? token : null;
    };
    let token = readToken();
    if (!token && interactive) {
      // Signed out (or the session was revoked): sign in now and carry on.
      (write || (m => process.stderr.write(m)))('No ant sign-in found. Running `ant auth login`…\n');
      // Ctrl+C reaches this process too: a listener keeps it alive so a cancelled
      // login ends in the sign-in message below instead of killing the CLI.
      const ignoreInterrupt = () => {};
      process.on('SIGINT', ignoreInterrupt);
      let login;
      try {
        login = spawn('ant', ['auth', 'login'], { cwd: os.tmpdir(), stdio: 'inherit', timeout: 300000, shell: false, env });
      } finally {
        process.removeListener('SIGINT', ignoreInterrupt);
      }
      if (!login.error && login.status === 0) token = readToken();
    }
    if (token) {
      let current = token;
      const auth = { headers: { authorization: `Bearer ${token}` }, source: 'ant' };
      auth.refresh = () => {
        const next = readToken();
        if (!next || next === current) return false;
        current = next;
        auth.headers = { authorization: `Bearer ${next}` };
        return true;
      };
      return auth;
    }
  }
  throw new TryError([
    purpose === 'upload'
      ? 'No Claude Console credentials found. --to-cma uploads to your own Claude Console organization (an upload runs no session and costs nothing).'
      : 'No Claude Console credentials found. --try runs in your own Claude Console organization (API billing, not a Claude.ai plan).',
    'Sign in with one of:',
    '  ant auth login                      Anthropic\'s CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart',
    '  export ANTHROPIC_API_KEY=sk-ant-…   a Console API key'
  ].join('\n'));
}

// ---------------------------------------------------------------- API client

function apiErrorMessage(status, body) {
  let message = '';
  try {
    const parsed = JSON.parse(body);
    message = (parsed.error && (parsed.error.message || parsed.error.type)) || '';
  } catch {
    message = String(body || '').slice(0, 300);
  }
  message = message.trim().replace(/\.+$/, '');
  if (status === 401) return `the API refused the credentials (401)${message ? `: ${message}` : ''}. Sign in again with \`ant auth login\` or check ANTHROPIC_API_KEY (with --web, sign in from another terminal and press Run again).`;
  if (status === 403) return `the API refused access (403)${message ? `: ${message}` : ''}. Claude Managed Agents may not be enabled for this organization.`;
  return `HTTP ${status}${message ? `: ${message}` : ''}`;
}

/**
 * CCT_TRY_API_BASE points --try at a test server. The credentials go wherever
 * it points, so only https or a loopback http address is accepted.
 */
function apiBase(value) {
  if (!value) return API_BASE;
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new TryError(`CCT_TRY_API_BASE is not a URL: ${value}`);
  }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new TryError('CCT_TRY_API_BASE must be https (or http on localhost)');
  }
  return url.origin;
}

function createClient({ auth, fetchImpl = fetch, baseUrl = API_BASE, timeoutMs = API_TIMEOUT_MS }) {
  const base = String(baseUrl).replace(/\/+$/, '');
  const headers = (extra = {}) => ({
    'anthropic-version': API_VERSION,
    'anthropic-beta': BETA,
    'user-agent': 'claude-code-templates',
    ...auth.headers,
    ...extra
  });

  async function request(method, urlPath, { body, form, accept, signal } = {}) {
    const init = { method, headers: headers(accept ? { accept } : {}) };
    if (form) init.body = form;
    else if (body !== undefined) {
      init.headers['content-type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    // The event stream passes its own signal; every other call gets a time limit.
    const send = () => fetchImpl(`${base}${urlPath}`, { ...init, signal: signal || AbortSignal.timeout(timeoutMs) });
    let response;
    try {
      response = await send();
      // A token from `ant auth login` is short-lived: renew it once and retry.
      if (response.status === 401 && auth.refresh && !form && auth.refresh()) {
        init.headers = { ...init.headers, ...auth.headers };
        response = await send();
      }
    } catch (error) {
      if (error && error.name === 'TimeoutError') {
        throw new TryError(`${method} ${urlPath.split('?')[0]}: no answer after ${Math.round(timeoutMs / 1000)} s`);
      }
      throw error;
    }
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      const err = new TryError(`${method} ${urlPath.split('?')[0]}: ${apiErrorMessage(response.status, text)}`);
      err.status = response.status;
      throw err;
    }
    return response;
  }

  const json = async (method, urlPath, opts) => {
    const response = await request(method, urlPath, opts);
    const text = await response.text();
    return text ? JSON.parse(text) : {};
  };

  /** Every item of a paginated list (data + next_page), at most maxPages pages. */
  async function list(urlPath, { maxPages = 10 } = {}) {
    const items = [];
    let page = null;
    for (let i = 0; i < maxPages; i++) {
      const sep = urlPath.includes('?') ? '&' : '?';
      const result = await json('GET', page ? `${urlPath}${sep}page=${encodeURIComponent(page)}` : urlPath);
      items.push(...(result.data || []));
      page = result.next_page;
      if (!page) break;
    }
    return items;
  }

  return {
    get: (p) => json('GET', p),
    post: (p, body) => json('POST', p, { body }),
    postForm: (p, form) => json('POST', p, { form }),
    raw: request,
    list
  };
}

// ---------------------------------------------------------------- SSE

/** Parse a text/event-stream body into JSON events. */
async function* parseSse(body) {
  const decoder = new TextDecoder();
  let buffer = '';
  let data = [];
  const flush = function* () {
    if (data.length === 0) return;
    const payload = data.join('\n');
    data = [];
    if (!payload || payload === '[DONE]') return;
    try {
      yield JSON.parse(payload);
    } catch {
      // keep-alive or a non-JSON comment
    }
  };
  for await (const chunk of body) {
    buffer += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    let index;
    while ((index = buffer.search(/\r?\n/)) !== -1) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + (buffer[index] === '\r' ? 2 : 1));
      if (line === '') {
        yield* flush();
      } else if (line.startsWith('data:')) {
        data.push(line.slice(5).replace(/^ /, ''));
      }
      // event:, id:, retry: and ":" comments carry nothing we need: the JSON has its type.
    }
  }
  if (buffer.startsWith('data:')) data.push(buffer.slice(5).replace(/^ /, ''));
  yield* flush();
}

// ---------------------------------------------------------------- rendering

function oneLine(text, max = 120) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function describeToolUse(event) {
  const input = event.input || {};
  const detail = input.command || input.file_path || input.path || input.pattern || input.url || input.query || '';
  return `${event.name}${detail ? `  ${oneLine(detail, 100)}` : ''}`;
}

/** Print one event. Returns nothing; state (cost, stop reason) is kept by the caller. */
function renderEvent(event, { write, chalk }) {
  switch (event.type) {
    case 'agent.message':
      for (const block of event.content || []) {
        if (block.type === 'text' && block.text) write(`${block.text.trimEnd()}\n`);
      }
      break;
    case 'agent.tool_use':
    case 'agent.mcp_tool_use':
      write(chalk.gray(`  › ${describeToolUse(event)}\n`));
      break;
    case 'agent.tool_result':
    case 'agent.mcp_tool_result':
      if (event.is_error) {
        const text = (event.content || []).filter(b => b.type === 'text').map(b => b.text).join(' ');
        write(chalk.yellow(`    tool error${text ? `: ${oneLine(text, 140)}` : ''}\n`));
      }
      break;
    case 'agent.thread_context_compacted':
      write(chalk.gray('  (context compacted)\n'));
      break;
    case 'session.status_rescheduled':
      write(chalk.yellow('  (transient error, retrying)\n'));
      break;
    case 'session.error': {
      const err = event.error || {};
      const retrying = err.retry_status && err.retry_status.type === 'retrying';
      write((retrying ? chalk.yellow : chalk.red)(`  ${retrying ? 'retrying after' : 'error'}: ${err.message || err.type || 'unknown error'}\n`));
      break;
    }
    default:
      break;
  }
}

const TERMINAL_STOP_REASONS = new Set(['end_turn', 'budget_reached', 'retries_exhausted', 'refusal', 'requires_action']);

/** True when this event ends the run. */
function isFinalEvent(event) {
  if (event.type === 'session.status_terminated' || event.type === 'session.deleted') return true;
  if (event.type === 'session.status_idle') {
    const reason = event.stop_reason && event.stop_reason.type;
    return TERMINAL_STOP_REASONS.has(reason);
  }
  return false;
}

// ---------------------------------------------------------------- component loading

/** fetchImpl with a time limit on each request (headers and body). */
function withTimeout(fetchImpl, ms) {
  return (url, init = {}) => fetchImpl(url, { ...init, signal: init.signal || AbortSignal.timeout(ms) });
}

/** Run a catalog download step, turning a timeout into a readable TryError. */
async function fromCatalog(what, ms, step) {
  try {
    return await step();
  } catch (error) {
    if (error && (error.name === 'TimeoutError' || (error.cause && error.cause.name === 'TimeoutError'))) {
      throw new TryError(`Timed out after ${Math.round(ms / 1000)} s downloading ${what} from GitHub. Check your connection and try again.`);
    }
    throw error;
  }
}

async function fetchText(url, fetchImpl) {
  const response = await fetchImpl(url, { headers: { 'User-Agent': 'claude-code-templates' } });
  if (response.status === 404) return null;
  if (!response.ok) throw new TryError(`Could not download ${url} (HTTP ${response.status})`);
  return response.text();
}

async function loadMarkdownComponent(type, name, fetchImpl) {
  const folder = type === 'agent' ? 'agents' : 'commands';
  const text = await fetchText(`${COMPONENTS_RAW}/${folder}/${name.split('/').map(encodeURIComponent).join('/')}.md`, fetchImpl);
  if (text === null) throw new TryError(`${type} "${name}" was not found in the catalog`);
  return text;
}

/** Skill files from the catalog (pinned external skills or this repo's main). */
async function loadSkillFiles(name, fetchImpl) {
  const { fetchExternalManifest, downloadExternalSkill } = require('./external-skill');
  let manifest = await fetchExternalManifest(name, fetchImpl);
  if (!manifest) {
    const response = await fetchImpl(`https://api.github.com/repos/${REPO}/commits/main`, {
      headers: { Accept: 'application/vnd.github.sha', 'User-Agent': 'claude-code-templates' }
    });
    if (!response.ok) throw new TryError(`Could not read the catalog's current commit (HTTP ${response.status})`);
    const commit = (await response.text()).trim();
    if (!/^[0-9a-f]{40}$/.test(commit)) throw new TryError('Could not read the catalog\'s current commit');
    manifest = { repo: REPO, path: `cli-tool/components/skills/${name}`, commit };
  }
  try {
    return await downloadExternalSkill(manifest, fetchImpl);
  } catch (error) {
    if (/No SKILL\.md|Could not read/.test(error.message)) throw new TryError(`skill "${name}" was not found in the catalog`);
    throw error;
  }
}

// ---------------------------------------------------------------- Managed Agents resources

/**
 * Where this machine remembers the skills it uploaded: catalog id -> a short
 * list of { skillId, versionId, hash }, newest first. A list, not one entry,
 * because the same catalog skill can live in several Console organizations
 * (another key or `ant` login) and a skill ID from one is a 404 in the others.
 */
function skillRegistryPath(env = process.env) {
  const base = env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache');
  return path.join(base, 'claude-code-templates', 'cma-skills.json');
}

const REGISTRY_ENTRIES_PER_SKILL = 5;

function readRegistryFile(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (parsed && parsed.skills && typeof parsed.skills === 'object') return parsed.skills;
  } catch { /* none yet, or unreadable */ }
  return {};
}

const validEntry = e => e && typeof e.skillId === 'string' && typeof e.versionId === 'string' && typeof e.hash === 'string';

/** A missing or broken file is an empty registry; a failed write only costs a duplicate later. */
function loadSkillRegistry(file = skillRegistryPath()) {
  // Each change re-reads the file and merges into it, so a run never drops what another run saved
  // earlier. Best effort, no lock: two writes in the same instant can still lose one entry, which
  // only costs a duplicate skill on a later upload.
  const update = (id, change) => {
    const skills = readRegistryFile(file);
    const list = (Array.isArray(skills[id]) ? skills[id] : []).filter(validEntry);
    skills[id] = change(list).slice(0, REGISTRY_ENTRIES_PER_SKILL);
    if (skills[id].length === 0) delete skills[id];
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      fs.writeFileSync(tmp, `${JSON.stringify({ version: 1, skills }, null, 2)}\n`, { mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch { /* read-only home: the next upload makes a new skill */ }
  };
  return {
    list(id) {
      const entries = readRegistryFile(file)[id];
      return Array.isArray(entries) ? entries.filter(validEntry) : [];
    },
    put(id, entry) { update(id, list => [entry, ...list.filter(e => e.skillId !== entry.skillId)]); },
    drop(id, skillId) { update(id, list => list.filter(e => e.skillId !== skillId)); }
  };
}

function skillForm(upload, displayName) {
  const form = new FormData();
  if (displayName) form.append('display_name', displayName);
  for (const file of upload.files) form.append('files[]', new Blob([file.content]), file.path);
  return form;
}

/**
 * The Console skill for a catalog skill: one this machine uploaded before that
 * exists in this organization (same content: reused; new content: a new
 * version of it), else a new skill named after its SKILL.md. Never adopts a
 * skill by name, so a skill of the user's own with the same name is left alone.
 */
async function ensureSkill(client, id, upload, registry) {
  let known = null;
  for (const entry of registry.list(id)) {
    try {
      await client.get(`/v1/skills/${encodeURIComponent(entry.skillId)}`);
      known = entry;
      break;
    } catch (error) {
      if (error.status !== 404) throw error; // 404: deleted, or another organization's
    }
  }
  if (known && known.hash === upload.hash) return { skillId: known.skillId, versionId: known.versionId, state: 'reused' };
  if (known) {
    try {
      const version = await client.postForm(`/v1/skills/${encodeURIComponent(known.skillId)}/versions`, skillForm(upload));
      registry.put(id, { skillId: known.skillId, versionId: version.id, hash: upload.hash });
      return { skillId: known.skillId, versionId: version.id, state: 'updated' };
    } catch (error) {
      // A renamed SKILL.md cannot be a version of the old skill (its slug is fixed): start a new one.
      if (error.status !== 400) throw error;
      registry.drop(id, known.skillId);
    }
  }
  const created = await client.postForm('/v1/skills', skillForm(upload, upload.name));
  registry.put(id, { skillId: created.id, versionId: created.latest_version_id, hash: upload.hash });
  return { skillId: created.id, versionId: created.latest_version_id, state: 'uploaded' };
}

async function ensureAgent(client, { definition, hash }) {
  const existing = (await client.list('/v1/agents?limit=100'))
    .find(a => a.metadata && a.metadata.aitmpl_id === definition.metadata.aitmpl_id && a.metadata.aitmpl_hash === hash && !a.archived_at);
  if (existing) return { agentId: existing.id, reused: true };
  const created = await client.post('/v1/agents', definition);
  return { agentId: created.id, reused: false };
}

async function ensureEnvironment(client) {
  const existing = (await client.list('/v1/environments?limit=100')).find(e => e.name === ENVIRONMENT_NAME && !e.archived_at);
  if (existing) return existing.id;
  const created = await client.post('/v1/environments', {
    name: ENVIRONMENT_NAME,
    config: {
      type: 'cloud',
      networking: { type: 'limited', allow_package_managers: true, allowed_hosts: [] }
    }
  });
  return created.id;
}

// ---------------------------------------------------------------- the run

/**
 * Follow the session until it stops. Opens the stream first, then sends the
 * message (the stream only delivers events emitted after it opens). On a
 * dropped stream, reconnects and replays missed events from the history.
 */
async function followSession(client, sessionId, message, { write, chalk, onEvent, maxReconnects = 3, retryDelayMs = 1000 }) {
  const seen = new Set();
  const state = { stopReason: null, listCost: null, outputTokens: 0, final: null };
  let sent = false;

  const handle = (event) => {
    if (event.id) {
      if (seen.has(event.id)) return false;
      seen.add(event.id);
    }
    if (event.type === 'session.usage' && event.usage && event.usage.list_cost) state.listCost = event.usage.list_cost;
    if (event.type === 'span.model_request_end' && event.model_usage) state.outputTokens += event.model_usage.output_tokens || 0;
    if (write) renderEvent(event, { write, chalk });
    if (onEvent) onEvent(event);
    if (isFinalEvent(event)) {
      state.final = event;
      state.stopReason = event.type === 'session.status_idle' ? event.stop_reason.type : event.type;
      return true;
    }
    return false;
  };

  for (let attempt = 0; attempt <= maxReconnects; attempt++) {
    const controller = new AbortController();
    let response;
    try {
      response = await client.raw('GET', `/v1/sessions/${sessionId}/events/stream?beta=true`, { accept: 'text/event-stream', signal: controller.signal });
    } catch (error) {
      // 4xx (credentials, a deleted session) will not get better by retrying.
      if (attempt === maxReconnects || (error.status >= 400 && error.status < 500)) throw error;
      await sleep(retryDelayMs * (attempt + 1));
      continue;
    }
    try {
      if (!sent) {
        await client.post(`/v1/sessions/${sessionId}/events`, {
          events: [{ type: 'user.message', content: [{ type: 'text', text: message }] }]
        });
        sent = true;
      } else {
        // Reconnected: replay what the dropped stream missed.
        for (const event of await client.list(`/v1/sessions/${sessionId}/events?limit=100`, { maxPages: 50 })) {
          if (handle(event)) {
            controller.abort();
            return state;
          }
        }
      }
      for await (const event of parseSse(response.body)) {
        if (handle(event)) {
          controller.abort();
          return state;
        }
      }
    } catch (error) {
      if (error.name !== 'AbortError' && attempt === maxReconnects) throw error;
      if (error.name === 'AbortError' && state.final) return state;
    }
    if (attempt < maxReconnects && write) write(chalk.gray('  (stream dropped, reconnecting)\n'));
  }
  return state;
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/** Download the session's files to outDir. Lists a few times: outputs can lag the idle event. */
async function downloadOutputs(client, sessionId, outDir, { write, chalk, delays = [2000, 3000, 5000] }) {
  let files = [];
  for (const delay of delays) {
    await sleep(delay);
    files = await client.list(`/v1/files?scope_id=${encodeURIComponent(sessionId)}&limit=100`);
    if (files.length > 0) break;
  }
  const written = [];
  const taken = new Set();
  for (const file of files) {
    if (file.downloadable === false) continue;
    const safe = safeOutputPath(file.filename);
    if (!safe) {
      write(chalk.yellow(`  skipped a file with an unsafe name: ${oneLine(file.filename, 80)}\n`));
      continue;
    }
    // Two outputs can share a name (folders are not kept): never overwrite one with another.
    const rel = uniqueOutputPath(safe, taken);
    taken.add(rel);
    const target = path.join(outDir, rel);
    if (!target.startsWith(outDir + path.sep)) continue;
    const response = await client.raw('GET', `/v1/files/${encodeURIComponent(file.id)}/content`);
    const content = Buffer.from(await response.arrayBuffer());
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content, { flag: 'wx' });
    written.push(rel);
  }
  return written;
}

/** outDir relative to the current folder when inside it, else absolute. */
function displayDir(outDir, cwd = process.cwd()) {
  const rel = path.relative(cwd, outDir);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : outDir;
}

/** Check the requested items (no network). Throws a TryError for anything --try cannot run. */
function validateItems(items) {
  const unsupported = items.filter(i => !TRY_TYPES.includes(i.type));
  if (unsupported.length > 0) {
    throw new TryError(`--try runs agents, skills and commands. Not supported: ${unsupported.map(i => `--${i.type} ${i.name}`).join(', ')}. Install those with the same command without --try.`);
  }
  const invalid = items.filter(i => !isCatalogPath(i.name));
  if (invalid.length > 0) {
    throw new TryError(`Expected "category/name": ${invalid.map(i => `--${i.type} ${i.name}`).join(', ')}.`);
  }
  const agents = items.filter(i => i.type === 'agent');
  const commands = items.filter(i => i.type === 'command');
  const skills = items.filter(i => i.type === 'skill');
  if (agents.length > 1) throw new TryError('--try runs one agent at a time.');
  if (commands.length > 1) throw new TryError('--try runs one command at a time.');
  if (skills.length > MAX_SKILLS) throw new TryError(`--try attaches at most ${MAX_SKILLS} skills.`);
  if (items.length === 0) throw new TryError('--try needs an --agent, --skill or --command.');
  return { agentItem: agents[0] || null, commandItem: commands[0] || null, skills };
}

/**
 * Download everything --try needs from the catalog, before anything is spent.
 * Pre-built document skills are not downloaded: they are attached by id.
 */
async function prepareComponents(items, { fetchImpl, catalogTimeoutMs }) {
  const { agentItem, commandItem, skills } = validateItems(items);
  const catalogMs = catalogTimeoutMs || CATALOG_TIMEOUT_MS;
  const catalogFetch = withTimeout(fetchImpl, catalogMs);
  const agentMarkdown = agentItem
    ? await fromCatalog(`agent ${agentItem.name}`, catalogMs, () => loadMarkdownComponent('agent', agentItem.name, catalogFetch))
    : null;
  const commandMarkdown = commandItem
    ? await fromCatalog(`command ${commandItem.name}`, catalogMs, () => loadMarkdownComponent('command', commandItem.name, catalogFetch))
    : null;
  const skillPlan = [];
  for (const skill of skills) {
    const prebuilt = PREBUILT_SKILLS[skill.name];
    if (prebuilt) {
      if (!skillPlan.some(s => s.prebuilt === prebuilt)) skillPlan.push({ id: skill.name, prebuilt });
      continue;
    }
    const files = await fromCatalog(`skill ${skill.name}`, catalogMs, () => loadSkillFiles(skill.name, catalogFetch));
    skillPlan.push({ id: skill.name, upload: skillUpload(skill.name, files) });
  }
  const agentId = agentItem ? agentItem.name : DEFAULT_AGENT_ID;
  const preview = agentDefinition({
    id: agentId,
    markdown: agentMarkdown,
    skills: skillPlan.map(s => (s.prebuilt ? { type: 'anthropic', skillId: s.prebuilt } : { type: 'custom', skillId: 'pending' }))
  });
  return { agentItem, agentId, agentMarkdown, commandItem, commandMarkdown, skillPlan, preview };
}

/** Upload (or reuse) the custom skills; returns the agent's skill references. */
async function attachSkills(client, skillPlan, onSkill = () => {}, registry = loadSkillRegistry()) {
  const attached = [];
  for (const s of skillPlan) {
    if (s.prebuilt) {
      onSkill({ id: s.id, name: s.prebuilt, state: 'prebuilt' });
      attached.push({ type: 'anthropic', skillId: s.prebuilt });
      continue;
    }
    const { skillId, versionId, state } = await ensureSkill(client, s.id, s.upload, registry);
    onSkill({ id: s.id, name: s.upload.name, state });
    attached.push({ type: 'custom', skillId, versionId });
  }
  return attached;
}

/** Make sure the agent and environment exist, then create an idle session with a budget. */
async function createTrySession(client, prepared, attached, budgetUsd) {
  const agentPlan = agentDefinition({ id: prepared.agentId, markdown: prepared.agentMarkdown, skills: attached });
  const { agentId } = await ensureAgent(client, agentPlan);
  const environmentId = await ensureEnvironment(client);
  const parts = [prepared.agentItem && prepared.agentItem.name, ...prepared.skillPlan.map(s => s.id), prepared.commandItem && prepared.commandItem.name].filter(Boolean);
  const session = await client.post('/v1/sessions', {
    agent: agentId,
    environment_id: environmentId,
    title: `aitmpl try: ${parts.join(', ')}`.slice(0, 200),
    metadata: { source: 'aitmpl-try' },
    budget: { type: 'limit', max_list_cost: { amount: String(Math.round(budgetUsd * 100)), currency: 'USD' } }
  });
  return { sessionId: session.id, agentId, environmentId };
}

/** A YAML scalar: plain when unambiguous, else a JSON string (valid YAML double-quoted). */
function yamlScalar(value) {
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value === null || value === undefined) return 'null';
  const s = String(value);
  const plain = /^[A-Za-z_./][A-Za-z0-9 _./-]*$/.test(s) && !/ $/.test(s)
    && !/^(true|false|yes|no|on|off|null|~)$/i.test(s);
  return plain ? s : JSON.stringify(s);
}

/**
 * Block-style YAML for plain data (objects, arrays, strings, numbers, booleans).
 * Enough for an agent file; keeps the CLI's runtime free of a YAML dependency here.
 */
function toYaml(value, indent = 0) {
  const pad = ' '.repeat(indent);
  const isObj = v => v && typeof v === 'object';
  if (Array.isArray(value)) {
    return value.map((item) => {
      if (!isObj(item)) return `${pad}- ${yamlScalar(item)}`;
      if (Array.isArray(item) || Object.keys(item).length === 0) return `${pad}- ${JSON.stringify(item)}`;
      const inner = toYaml(item, indent + 2);
      return `${pad}- ${inner.slice(indent + 2)}`;
    }).join('\n');
  }
  return Object.entries(value).map(([key, v]) => {
    if (!isObj(v)) return `${pad}${key}: ${yamlScalar(v)}`;
    if ((Array.isArray(v) && v.length === 0) || (!Array.isArray(v) && Object.keys(v).length === 0)) return `${pad}${key}: ${Array.isArray(v) ? '[]' : '{}'}`;
    return `${pad}${key}:\n${toYaml(v, indent + 2)}`;
  }).join('\n');
}

/**
 * Write the prepared agent and its custom skills as files for `ant apply`:
 * agents/<slug>.md (frontmatter = agents.create body, prose = system prompt)
 * and skills/<name>/. Pre-built skills stay references. Returns the files written.
 */
function exportForApply(prepared, dir) {
  const root = path.resolve(dir);
  if (fs.existsSync(root) && fs.readdirSync(root).length > 0) {
    throw new TryError(`${dir} is not empty: pick a new folder for the exported agent.`);
  }
  const { definition } = prepared.preview;
  const isDefault = prepared.agentId === DEFAULT_AGENT_ID;
  const slug = isDefault ? 'aitmpl-agent' : (prepared.agentId.split('/').pop().replace(/[^a-z0-9-]/gi, '-').toLowerCase() || 'agent');
  const front = {
    name: isDefault ? 'aitmpl-agent' : definition.name.replace(/^aitmpl /, ''),
    description: isDefault ? 'General assistant with skills from aitmpl.com' : definition.description,
    model: definition.model,
    tools: definition.tools,
    skills: prepared.skillPlan.map(s => (s.prebuilt ? { type: 'anthropic', skill_id: s.prebuilt } : `../skills/${s.upload.name}`)),
    metadata: { aitmpl_id: prepared.agentId }
  };
  if (front.skills.length === 0) delete front.skills;
  const written = [];
  const put = (rel, content) => {
    const target = path.join(root, rel);
    if (!target.startsWith(root + path.sep)) throw new TryError(`Refusing to write outside ${dir}: ${rel}`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content, { flag: 'wx' });
    written.push(rel);
  };
  put(`agents/${slug}.md`, `---\n${toYaml(front)}\n---\n\n${definition.system.trim()}\n`);
  for (const s of prepared.skillPlan) {
    if (s.prebuilt) continue;
    for (const file of s.upload.files) put(`skills/${file.path}`, file.content);
  }
  return { root, agentFile: `agents/${slug}.md`, written };
}

const CONSOLE_AGENTS = 'https://platform.claude.com/workspaces/default/agents';

/**
 * --to-cma: upload the skills (and create the agent, when one is given) in
 * the user's Console organization, without starting a session (no tokens or
 * session time).
 * Reuses what an earlier --try or --to-cma made (same content hash).
 */
async function toCma({ items }, deps = {}) {
  const { agentItem, commandItem } = validateItems(items);
  if (commandItem) {
    throw new TryError('--to-cma uploads skills and agents. A command is a prompt: send its text as the first message of a session instead.');
  }
  const chalk = deps.chalk || require('chalk');
  const write = deps.write || (s => process.stdout.write(s));
  const fetchImpl = deps.fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!fetchImpl) throw new TryError('--to-cma needs Node.js 18 or later.');
  const auth = resolveAuth({ env: deps.env, spawn: deps.spawn, purpose: 'upload', interactive: deps.isInteractive });
  const client = createClient({ auth, fetchImpl, baseUrl: apiBase(deps.baseUrl || (deps.env || process.env).CCT_TRY_API_BASE), timeoutMs: deps.apiTimeoutMs });

  write(chalk.gray('Loading components from the catalog…\n'));
  const prepared = await prepareComponents(items, { fetchImpl, catalogTimeoutMs: deps.catalogTimeoutMs });
  write(`${chalk.bold('Upload to your Claude Console')} ${chalk.gray('· Claude Managed Agents')}\n`);

  const skills = [];
  const attached = await attachSkills(client, prepared.skillPlan, (s) => {
    skills.push(s);
    const label = { prebuilt: chalk.gray(`already in every Console (Anthropic's pre-built ${s.name})`), reused: chalk.gray('already uploaded'), updated: chalk.green('new version uploaded'), uploaded: chalk.green('uploaded') }[s.state];
    write(`  skill  ${s.id}  ${label}\n`);
  });
  let agentId = null;
  if (agentItem) {
    const plan = agentDefinition({ id: prepared.agentId, markdown: prepared.agentMarkdown, skills: attached });
    const agent = await ensureAgent(client, plan);
    agentId = agent.agentId;
    write(`  agent  ${agentItem.name}  ${agent.reused ? chalk.gray('already created') : chalk.green('created')} ${chalk.gray(`(${plan.definition.name}, ${agentId})`)}\n`);
    if (prepared.preview.droppedTools.length > 0) write(chalk.gray(`         not available in the cloud: ${prepared.preview.droppedTools.join(', ')}\n`));
  }
  write('\n');
  if (agentId) {
    write(`Open it in your Console: ${CONSOLE_AGENTS}\n`);
  } else if (skills.some(s => s.state !== 'prebuilt')) {
    write('The skills are in your Console under Skills with their own names (from each SKILL.md). Attach them to an agent there, or add --agent to create one with them.\n');
  }
  write(chalk.gray('No session ran, so no tokens or session time were billed.\n'));
  return { skills, agentId, authSource: auth.source };
}

/** The session's page in the Claude Console (default workspace). */
function consoleSessionUrl(sessionId) {
  return `${CONSOLE_SESSIONS}${encodeURIComponent(sessionId)}`;
}

/**
 * Run --try. items: [{ type, name }] already resolved to catalog paths.
 * deps (tests): fetchImpl, env, spawn, write, chalk, confirm, isInteractive, baseUrl, delays.
 * Returns { stopReason, outputs, outDir, sessionId }.
 */
async function runTry({ items, prompt, budget, yes, targetDir }, deps = {}) {
  const { commandItem } = validateItems(items);
  const budgetUsd = parseBudget(budget);
  const userPrompt = typeof prompt === 'string' ? prompt.trim() : '';
  if (!userPrompt && !commandItem) {
    throw new TryError('--try needs a task: add --prompt "what the agent should do".');
  }

  const chalk = deps.chalk || require('chalk');
  const write = deps.write || (s => process.stdout.write(s));
  const fetchImpl = deps.fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!fetchImpl) throw new TryError('--try needs Node.js 18 or later.');

  const auth = resolveAuth({ env: deps.env, spawn: deps.spawn, interactive: deps.isInteractive });
  const client = createClient({ auth, fetchImpl, baseUrl: apiBase(deps.baseUrl || (deps.env || process.env).CCT_TRY_API_BASE), timeoutMs: deps.apiTimeoutMs });

  write(chalk.gray('Loading components from the catalog…\n'));
  const prepared = await prepareComponents(items, { fetchImpl, catalogTimeoutMs: deps.catalogTimeoutMs });
  const { agentItem, commandMarkdown, skillPlan, preview } = prepared;
  const message = commandMarkdown ? commandPrompt(commandMarkdown, userPrompt) : userPrompt;

  write(`${chalk.bold('Try in the cloud')} ${chalk.gray('· Claude Managed Agents')}\n`);
  if (agentItem) write(`  agent    ${agentItem.name} ${chalk.gray(`(${preview.definition.model})`)}\n`);
  else write(`  agent    default ${chalk.gray(`(${preview.definition.model})`)}\n`);
  for (const s of skillPlan) write(`  skill    ${s.id}${s.prebuilt ? chalk.gray(` (Anthropic's pre-built ${s.prebuilt})`) : ''}\n`);
  if (commandItem) write(`  command  ${commandItem.name}\n`);
  write(`  network  limited (package managers only)\n`);
  write(`  budget   ${formatUsd(budgetUsd)} of list cost, billed to your Console organization\n`);
  write(chalk.gray('           checked after each model call, so the last call can take it slightly over\n'));
  if (preview.droppedTools.length > 0) {
    write(chalk.gray(`  not available in the cloud: ${preview.droppedTools.join(', ')}\n`));
  }

  if (!yes) {
    const interactive = deps.isInteractive !== undefined ? deps.isInteractive : Boolean(process.stdout.isTTY && process.stdin.isTTY);
    if (!interactive) throw new TryError('--try spends from your Console organization: add --yes to run it without a terminal.');
    const confirm = deps.confirm || (async () => {
      const prompts = require('@clack/prompts');
      const answer = await prompts.confirm({ message: 'Start the session?', initialValue: true });
      return answer === true;
    });
    if (!(await confirm())) {
      write('Nothing started.\n');
      return { stopReason: 'canceled', outputs: [], outDir: null, sessionId: null };
    }
  }

  const attached = await attachSkills(client, skillPlan, ({ name, state }) => {
    if (state !== 'prebuilt') write(chalk.gray(`  ${{ reused: 'reusing', updated: 'uploaded a new version of', uploaded: 'uploaded' }[state]} skill ${name}\n`));
  });
  const { sessionId } = await createTrySession(client, prepared, attached, budgetUsd);
  write(chalk.gray(`  session ${sessionId}\n\n`));

  // Ctrl+C: first press interrupts the agent (outputs are still downloaded), second exits.
  let interrupted = false;
  const onSigint = () => {
    if (interrupted) process.exit(130);
    interrupted = true;
    write(chalk.yellow('\n  interrupting… (Ctrl+C again to quit without downloading)\n'));
    client.post(`/v1/sessions/${sessionId}/events`, { events: [{ type: 'user.interrupt' }] }).catch(() => {});
  };
  const listenSigint = deps.handleSignals !== false;
  if (listenSigint) process.on('SIGINT', onSigint);

  let state;
  try {
    state = await followSession(client, sessionId, message, { write, chalk, retryDelayMs: deps.retryDelayMs });
  } catch (error) {
    // Lost the session: stop the agent so it does not keep spending unseen.
    await client.post(`/v1/sessions/${sessionId}/events`, { events: [{ type: 'user.interrupt' }] }).catch(() => {});
    throw new TryError(`Lost the session ${sessionId} (${error.message}). The agent was asked to stop; its history is in your Console.`);
  } finally {
    if (listenSigint) process.removeListener('SIGINT', onSigint);
  }

  const outDir = path.join(path.resolve(targetDir || process.cwd()), `cct-run-${sessionId.replace(/^sesn_/, '').slice(-8)}`);
  let outputs = [];
  if (state.stopReason !== 'session.deleted') {
    try {
      outputs = await downloadOutputs(client, sessionId, outDir, { write, chalk, delays: deps.delays });
    } catch (error) {
      write(chalk.yellow(`  could not download the outputs: ${error.message}\n`));
    }
    if (state.stopReason !== 'session.status_terminated') {
      await client.raw('POST', `/v1/sessions/${sessionId}/archive`).catch(() => {});
    }
  }

  write('\n');
  const reasonText = {
    end_turn: 'finished',
    budget_reached: `stopped at the ${formatUsd(budgetUsd)} budget (the last model call can go slightly over; raise it with --budget)`,
    retries_exhausted: 'stopped after repeated errors',
    refusal: 'stopped: the model declined the task',
    requires_action: 'stopped: the agent asked for input this run cannot give',
    'session.status_terminated': 'ended by an unrecoverable error',
    'session.deleted': 'the session was deleted'
  }[state.stopReason] || `stopped (${state.stopReason || 'stream closed'})`;
  write(`${state.stopReason === 'end_turn' ? chalk.green('✓') : chalk.yellow('!')} ${reasonText}\n`);
  const cost = formatListCost(state.listCost);
  if (cost) write(chalk.gray(`  list cost ${cost}\n`));
  if (outputs.length > 0) {
    write(`  ${outputs.length} file${outputs.length === 1 ? '' : 's'} in ${displayDir(outDir)}/\n`);
    for (const rel of outputs.slice(0, 20)) write(chalk.gray(`    ${rel}\n`));
    if (outputs.length > 20) write(chalk.gray(`    … and ${outputs.length - 20} more\n`));
  } else {
    write(chalk.gray('  no output files\n'));
  }
  write(chalk.gray(`  session ${sessionId} (archived; history stays in your Console)\n`));
  write(chalk.gray(`  ${consoleSessionUrl(sessionId)}\n`));

  return { stopReason: state.stopReason, outputs, outDir: outputs.length > 0 ? outDir : null, sessionId, authSource: auth.source };
}

module.exports = {
  TryError,
  TRY_TYPES,
  PREBUILT_SKILLS,
  ENVIRONMENT_NAME,
  CATALOG_TIMEOUT_MS,
  parseFrontmatter,
  mapModel,
  mapTools,
  commandPrompt,
  shortDescription,
  agentDefinition,
  skillUpload,
  safeOutputPath,
  uniqueOutputPath,
  displayDir,
  withTimeout,
  parseBudget,
  formatListCost,
  resolveAuth,
  isInteractiveTerminal,
  apiBase,
  createClient,
  parseSse,
  renderEvent,
  isFinalEvent,
  followSession,
  downloadOutputs,
  validateItems,
  prepareComponents,
  attachSkills,
  loadSkillRegistry,
  skillRegistryPath,
  createTrySession,
  exportForApply,
  toYaml,
  toCma,
  consoleSessionUrl,
  formatUsd,
  runTry
};
