'use strict';

/**
 * --ade: install a plugin for an agentic development environment (ADE).
 *
 * The catalog keeps them under cli-tool/components/ade/{ade}/{name}/, one
 * directory per plugin, with a plugin.json manifest, a README.md and the
 * plugin's own files. Rex plugins are Lua blocks; Orca plugins are installed
 * through Orca's CLI from a stable local folder:
 *
 *   rex/{name}/plugin.json   { name, description, module, minServer, blockTypes, ... }
 *   rex/{name}/init.lua      the block plugin (rex.block_type + rex.tui)
 *
 * Rex Server 1.1 runs a Lua block plugin declared in init.lua with
 * rex.plugin { name = "...", module = "..." }; module is a directory next to
 * init.lua. So the install is: write the files to <rex config dir>/<module>/,
 * add that one rex.plugin line to init.lua when it is not there yet, and run
 * `rex config reload`, which starts the plugin.
 *
 * Nothing is written when the running Rex server (or, with no server running,
 * the newest rex command found) is older than the plugin's minServer. The line is guarded (`if rex.plugin then ... end`) so a
 * Rex 1.0 server that reads the same init.lua skips it instead of failing.
 */

const os = require('os');
const path = require('path');
// Built-ins only, like plugin-install.js.
const fs = require('fs/promises');
const { spawn } = require('child_process');

const ADES = {
  rex: {
    label: 'Rex',
    docs: 'https://www.superlogical.com/rex/docs',
    defaultMinServer: '1.1.0',
  },
  orca: { label: 'Orca', docs: 'https://www.onorca.dev' },
};

// "ade/name", kebab-case: the string becomes a URL and a directory name.
const ADE_REF_RE = /^([a-z0-9][a-z0-9-]*)\/([a-z0-9][a-z0-9-]{0,63})$/;
// A Lua module name that is also a safe directory name.
const MODULE_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const VERSION_TIMEOUT_MS = 15 * 1000;
const RELOAD_TIMEOUT_MS = 60 * 1000;
const MAC_REX = '/Applications/Rex.app/Contents/Helpers/Rex Server.rex/Contents/MacOS/rex';

function parseRef(ref) {
  const m = ADE_REF_RE.exec(String(ref || '').trim());
  if (!m) return null;
  if (!ADES[m[1]]) return null;
  return { ade: m[1], name: m[2] };
}

/** Rex's configuration directory, the way the server finds init.lua. */
function rexConfigDir(env = process.env, platform = process.platform, home = os.homedir()) {
  if (env.REX_CONFIG) return path.dirname(env.REX_CONFIG);
  if (platform === 'win32') return path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'rex');
  if (env.XDG_CONFIG_HOME) return path.join(env.XDG_CONFIG_HOME, 'rex');
  return path.join(home, '.config', 'rex');
}

function rexInitFile(env = process.env, platform = process.platform, home = os.homedir()) {
  if (env.REX_CONFIG) return env.REX_CONFIG;
  return path.join(rexConfigDir(env, platform, home), 'init.lua');
}

/** The manifest checks that do not depend on the network. Returns { manifest } or { error }. */
function checkManifest(files, ref) {
  if (!files['plugin.json']) return { error: 'plugin.json missing: not an ADE plugin directory' };
  let manifest;
  try { manifest = JSON.parse(files['plugin.json']); } catch (e) { return { error: `plugin.json: ${e.message}` }; }
  if (manifest.name !== ref.name) return { error: `plugin.json name "${manifest.name}" differs from the directory "${ref.name}"` };
  if (manifest.ade && manifest.ade !== ref.ade) return { error: `plugin.json is for "${manifest.ade}", not "${ref.ade}"` };
  if (ref.ade === 'orca') {
    if (!files['orca-plugin.json']) return { error: 'orca-plugin.json missing: not an Orca plugin directory' };
    let orcaManifest;
    try { orcaManifest = JSON.parse(files['orca-plugin.json']); } catch (e) { return { error: `orca-plugin.json: ${e.message}` }; }
    if (!orcaManifest || typeof orcaManifest !== 'object' || Array.isArray(orcaManifest)) return { error: 'orca-plugin.json must be an object' };
    if (orcaManifest.id !== manifest.name) return { error: `orca-plugin.json id "${orcaManifest.id}" differs from plugin.json name "${manifest.name}"` };
    return { manifest };
  }
  const module = manifest.module || ref.name;
  if (!MODULE_RE.test(module)) return { error: `plugin.json module "${module}" is not a valid Lua module name` };
  if (ref.ade === 'rex' && !files['init.lua']) return { error: 'init.lua missing: Rex loads <module>/init.lua' };
  return { manifest: { ...manifest, module } };
}

/**
 * The rex.plugin line for a module. Default settings from plugin.json are
 * written out so the user sees what to change; Rex hands them to the plugin
 * as rex.settings.
 */
function pluginLine(name, module, settings) {
  const fields = [`name = ${luaString(name)}`, `module = ${luaString(module)}`];
  const table = luaTable(settings);
  if (table) fields.push(`settings = ${table}`);
  return `if rex.plugin then rex.plugin { ${fields.join(', ')} } end`;
}

const LUA_IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const LUA_KEYWORDS = new Set(['and', 'break', 'do', 'else', 'elseif', 'end', 'false', 'for', 'function', 'goto', 'if', 'in',
  'local', 'nil', 'not', 'or', 'repeat', 'return', 'then', 'true', 'until', 'while']);

function luaString(s) {
  const body = String(s).replace(/[\\"\n\r\0]/g, c => ({ '\n': '\\n', '\r': '\\r', '\0': '\\000' }[c] || `\\${c}`));
  return `"${body}"`;
}

/** A JSON value as a Lua literal, or null for anything that is not plain data. */
function luaValue(v, depth = 0) {
  if (depth > 4) return null;
  if (typeof v === 'string') return luaString(v);
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : null;
  if (Array.isArray(v)) {
    const items = v.map(x => luaValue(x, depth + 1));
    return items.includes(null) ? null : `{ ${items.join(', ')} }`;
  }
  if (v && typeof v === 'object') return luaTable(v, depth + 1);
  return null;
}

/** A settings object as a Lua table, or '' when there is nothing to write. */
function luaTable(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return '';
  const parts = [];
  for (const [k, v] of Object.entries(obj)) {
    const value = luaValue(v, depth);
    if (value === null) continue;
    const key = LUA_IDENT_RE.test(k) && !LUA_KEYWORDS.has(k) ? k : `[${luaString(k)}]`;
    parts.push(`${key} = ${value}`);
  }
  if (parts.length) return `{ ${parts.join(', ')} }`;
  return depth ? '{}' : '';
}

/** Does init.lua already declare this plugin? Any rex.plugin call naming it counts. */
function declaresPlugin(initText, name) {
  const escaped = String(name).replace(/[.*+?^${}()|[\]\\\-]/g, '\\$&');
  // Any field order and nested tables (settings) count, as long as no other
  // rex.plugin call starts between the call and the name.
  const re = new RegExp(`rex\\s*\\.\\s*plugin\\s*\\(?\\s*\\{(?:(?!rex\\s*\\.\\s*plugin)[\\s\\S])*?\\bname\\s*=\\s*["']${escaped}["']`);
  return re.test(initText);
}

/** init.lua with the plugin line added at the end, or null when it is already there. */
function withPluginLine(initText, name, module, settings) {
  if (declaresPlugin(initText, name)) return null;
  const sep = initText === '' || initText.endsWith('\n') ? '' : '\n';
  return `${initText}${sep}\n-- Installed by claude-code-templates (aitmpl.com/component/ade/rex/${name})\n${pluginLine(name, module, settings)}\n`;
}

/** "agent-board" -> "Agent Board", "deploys-ci" -> "Deploys CI": the name the palette shows. */
function displayName(name) {
  const fixed = { ci: 'CI', aitmpl: 'aitmpl' };
  return String(name).split('-').filter(Boolean).map(w => fixed[w] || w[0].toUpperCase() + w.slice(1)).join(' ');
}

/** The custom action that opens a plugin's block: aitmpl_open_<module>. */
function openActionName(module) {
  return `aitmpl_open_${String(module).replace(/-/g, '_')}`;
}

/**
 * Lua for a custom action that opens the block next to the focused one (or in
 * a new window). Rex lists it in the command palette by its title, so a person
 * reopens the block without a terminal command. Guarded like the plugin line.
 */
function openActionLua(module, blockType, title) {
  const name = openActionName(module);
  return [
    `if rex.plugin and rex.action then rex.action {`,
    `  name = ${luaString(name)}, title = ${luaString(`Open ${title}`)}, category = "aitmpl",`,
    `  description = ${luaString(`Opens the ${title} block.`)},`,
    `  run = function(ctx)`,
    `    local layout = rex.layout.block { flavor = ${luaString(blockType)} }`,
    `    if ctx.block_id then`,
    `      local r, err = rex.session.new_split { anchor_id = ctx.block_id, direction = "horizontal", side = "after", ratio = 0.4, focus = true, layout = layout }`,
    `      if err == nil then return r end`,
    `    end`,
    `    if not ctx.session_id then error("run it from the Rex command palette or a Rex terminal", 0) end`,
    `    local w, err = rex.session.new_window { layout = layout }`,
    `    if err ~= nil then error(err, 0) end`,
    `    return w`,
    `  end,`,
    `} end`,
  ].join('\n');
}

/** init.lua with the open action added at the end, or null when it is already there. */
function withOpenAction(initText, name, module, blockType, title) {
  const action = openActionName(module);
  if (new RegExp(`\\bname\\s*=\\s*["']${action}["']`).test(initText)) return null;
  const sep = initText === '' || initText.endsWith('\n') ? '' : '\n';
  return `${initText}${sep}-- Shift+Cmd+P in Rex: "Open ${title}" (aitmpl.com/component/ade/rex/${name})\n${openActionLua(module, blockType, title)}\n`;
}

function parseRexVersion(text) {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(String(text || ''));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function isOlder(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] < b[i];
  }
  return false;
}

function run(cmd, args, timeoutMs) {
  return new Promise(resolve => {
    let out = '';
    let err = '';
    let child;
    try {
      child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (e) {
      resolve({ missing: true, error: e.message });
      return;
    }
    const timer = setTimeout(() => child.kill('SIGTERM'), timeoutMs);
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.on('error', e => { clearTimeout(timer); resolve({ missing: e.code === 'ENOENT', error: e.message }); });
    child.on('close', code => { clearTimeout(timer); resolve({ code, stdout: out, stderr: err }); });
  });
}

function orcaCandidates(env, platform) {
  return [...new Set([env.ORCA_BIN, env.ORCA_CLI_COMMAND, platform === 'linux' ? 'orca-ide' : 'orca',
    ...(platform === 'darwin' ? ['/Applications/Orca.app/Contents/Resources/bin/orca'] : [])].filter(Boolean))];
}

async function findOrca(env = process.env, { platform = process.platform, runCmd = run } = {}) {
  for (const candidate of orcaCandidates(env, platform)) {
    const result = await runCmd(candidate, ['--version'], VERSION_TIMEOUT_MS);
    if (result.code === 0) return candidate;
  }
  return null;
}

function orcaFailure(res, bin, pluginDir) {
  let text = (res.stderr || res.stdout || res.error || `Orca plugin install failed (${res.code})`).trim();
  let data;
  try {
    const output = JSON.parse(res.stdout || '');
    text = output.error?.message || output.message || text;
    data = output.error?.data || output.data;
  } catch {}
  if (res.code === 3 && data?.approvalFingerprint) {
    text += `\nRun: ${bin} plugin install "${pluginDir}" --approve ${data.approvalFingerprint}`;
  }
  return text;
}

function compareVersions(a, b) {
  if (!a && !b) return 0;
  if (!a) return -1;
  if (!b) return 1;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

/**
 * Order two `rex version` lines, previews included: 1.1.0-preview.2 <
 * 1.1.0-preview.4 < 1.1.0. Only used to pick a command: minServer compares the
 * plain numbers, so a 1.1.0 preview still satisfies 1.1.0.
 */
function compareRexBuilds(a, b) {
  const byNumber = compareVersions(parseRexVersion(a), parseRexVersion(b));
  if (byNumber !== 0) return byNumber;
  const pre = text => {
    const m = /\d+\.\d+\.\d+-([0-9A-Za-z.-]+)/.exec(String(text || ''));
    return m ? m[1].split('.') : null;
  };
  const [x, y] = [pre(a), pre(b)];
  if (!x || !y) return (x ? 0 : 1) - (y ? 0 : 1);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] === undefined) return -1;
    if (y[i] === undefined) return 1;
    if (x[i] === y[i]) continue;
    const [nx, ny] = [/^\d+$/.test(x[i]), /^\d+$/.test(y[i])];
    if (nx && ny) return Number(x[i]) - Number(y[i]);
    if (nx !== ny) return nx ? -1 : 1;
    return x[i] < y[i] ? -1 : 1;
  }
  return 0;
}

/**
 * The rex command to use, and the Rex server it reaches.
 *
 * REX_BIN, when set, is the only candidate. Otherwise every rex that answers
 * (PATH, then the one inside Rex.app on a Mac) is asked for its version and
 * the newest wins: an old rex left on PATH must not hide an updated Rex.app,
 * and the newest command speaks the newest API, so it can reach any server.
 * That command then asks the running server for its own version
 * (`rex server status --json`), because the server is what runs the plugin:
 * an updated app whose old server is still running cannot load it.
 *
 * Returns null when no rex answers, else
 * { bin, version, raw, server: { version, raw, pid } | null, all: [{ bin, raw }] }.
 */
async function findRex(env = process.env, { platform = process.platform, runCmd = run } = {}) {
  const bins = env.REX_BIN ? [env.REX_BIN] : ['rex', ...(platform === 'darwin' ? [MAC_REX] : [])];
  const found = [];
  for (const bin of bins) {
    const res = await runCmd(bin, ['version'], VERSION_TIMEOUT_MS);
    if (!res.missing && res.code === 0) {
      const raw = String(res.stdout || '').trim().split('\n')[0];
      found.push({ bin, version: parseRexVersion(raw), raw });
    }
  }
  if (!found.length) return null;
  const pick = found.reduce((best, c) => (compareRexBuilds(c.raw, best.raw) > 0 ? c : best));

  let server = null;
  const status = await runCmd(pick.bin, ['server', 'status', '--json'], VERSION_TIMEOUT_MS);
  if (!status.missing && status.code === 0) {
    try {
      const info = JSON.parse(status.stdout);
      if (info && info.rex_version) server = { version: parseRexVersion(info.rex_version), raw: String(info.rex_version), pid: info.pid };
    } catch {
      // Not JSON (an older rex): judge by the command's own version.
    }
  }
  return { bin: pick.bin, version: pick.version, raw: pick.raw, server, all: found.map(({ bin, raw }) => ({ bin, raw })) };
}

/** Why a plugin cannot run on the Rex that was found, or null when it can. */
function rexTooOld(found, minServer, pluginName) {
  if (!found || !minServer) return null;
  const where = bin => (bin.includes('/') || bin.includes('\\') ? bin : `${bin} on PATH`);
  const need = minServer.join('.');
  const server = found.server && found.server.version ? found.server : null;
  if (server && isOlder(server.version, minServer)) {
    const restart = found.version && !isOlder(found.version, minServer)
      ? ` The rex command (${where(found.bin)}) is ${found.raw}, so Rex was updated but the old server is still running: quit Rex (or run "rex server stop") and open it again, then retry.`
      : '';
    return `The running Rex server is ${server.raw} (pid ${server.pid}); ${pluginName} needs Rex Server ${need} or later.${restart}`;
  }
  if (!server && found.version && isOlder(found.version, minServer)) {
    const listed = (found.all || []).map(c => `${where(c.bin)}: ${c.raw}`).join(', ');
    return `Rex ${found.version.join('.')} found (${listed || where(found.bin)}); ${pluginName} needs Rex Server ${need} or later. `
      + 'Lua block plugins ship in Rex Server 1.1 (preview channel until it is released). Set REX_BIN to pick another rex.';
  }
  return null;
}

/**
 * Install one plugin from already downloaded files.
 * Returns { ok, written, initChanged, reload, notes } or throws.
 */
async function installAdePlugin(ref, files, { env = process.env, log = () => {}, onWrite, rex, open, orcaRun, orcaFind, platform = process.platform, home = os.homedir() } = {}) {
  const checked = checkManifest(files, ref);
  if (checked.error) throw new Error(checked.error);
  const manifest = checked.manifest;
  const ade = ADES[ref.ade];
  const notes = [];

  if (ref.ade === 'orca') {
    // shortcut: content plugins only (execution "data"); plugins that run code need Orca's --approve step, add it when the catalog accepts them
    const runCmd = orcaRun || run;
    const bin = orcaFind ? await orcaFind(env, platform, runCmd) : await findOrca(env, { platform, runCmd });
    if (!bin) throw new Error('Orca CLI not found. Set ORCA_BIN or ORCA_CLI_COMMAND, or install Orca.');
    const pluginDir = path.join(home, '.claude-code-templates', 'ade', 'orca', manifest.name);
    const pluginFiles = Object.entries(files).map(([rel, text]) => {
      const full = path.join(pluginDir, rel);
      if (!full.startsWith(pluginDir + path.sep)) throw new Error(`refusing to write outside the plugin directory: ${rel}`);
      return [full, text];
    });
    await fs.rm(pluginDir, { recursive: true, force: true });
    for (const [full, text] of pluginFiles) {
      await fs.mkdir(path.dirname(full), { recursive: true });
      await fs.writeFile(full, text, 'utf8');
      onWrite?.(full);
    }
    const res = await runCmd(bin, ['plugin', 'install', pluginDir, '--json'], 60 * 1000);
    if (res.code !== 0) throw new Error(orcaFailure(res, bin, pluginDir));
    let output;
    try { output = JSON.parse(res.stdout); } catch { throw new Error((res.stderr || res.stdout || 'Orca returned invalid JSON').trim()); }
    const key = output.result?.pluginKey || `local.${manifest.name}`;
    const approval = output.result?.approval;
    const themeTitle = JSON.parse(files['orca-plugin.json']).contributes?.themes?.[0]?.title;
    log({ pluginDir, written: Object.keys(files) });
    return { ok: true, manifest, pluginDir, written: Object.keys(files), notes: themeTitle ? [`Choose "${themeTitle}" in the theme settings of Orca.`] : [], pluginKey: key, approval };
  }

  const minServer = parseRexVersion(manifest.minServer || ade.defaultMinServer);
  const found = rex === undefined ? await findRex(env) : rex;
  const tooOld = rexTooOld(found, minServer, ref.name);
  if (tooOld) {
    const err = new Error(`${tooOld} Nothing was written.`);
    err.code = 'ade_too_old';
    throw err;
  }

  const configDir = rexConfigDir(env);
  const pluginDir = path.join(configDir, manifest.module);
  const written = [];
  for (const [rel, text] of Object.entries(files)) {
    const full = path.join(pluginDir, rel);
    if (!full.startsWith(pluginDir + path.sep)) throw new Error(`refusing to write outside the plugin directory: ${rel}`);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, text, 'utf8');
    written.push(full);
    onWrite?.(full);
  }

  const initFile = rexInitFile(env);
  let initText = '';
  try { initText = await fs.readFile(initFile, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const blockTypes = Array.isArray(manifest.blockTypes) ? manifest.blockTypes : [];
  const title = displayName(manifest.name);
  const withPlugin = withPluginLine(initText, manifest.name, manifest.module, manifest.settings);
  const withAction = blockTypes.length
    ? withOpenAction(withPlugin === null ? initText : withPlugin, manifest.name, manifest.module, blockTypes[0], title)
    : null;
  const next = withAction !== null ? withAction : withPlugin;
  if (next !== null) {
    await fs.mkdir(path.dirname(initFile), { recursive: true });
    await fs.writeFile(initFile, next, 'utf8');
    onWrite?.(initFile);
  }

  let reload = 'skipped';
  let opened = false;
  if (found) {
    const res = await run(found.bin, ['config', 'reload'], RELOAD_TIMEOUT_MS);
    reload = res.code === 0 ? 'ok' : 'failed';
    if (reload === 'failed') notes.push(`rex config reload failed: ${(res.stderr || res.error || '').trim().split('\n')[0]}`);
  } else {
    notes.push('rex was not found on this machine: run "rex config reload" on the machine that runs your Rex server.');
  }

  if (blockTypes.length) {
    // Inside a Rex terminal the action knows the focused block (REX_BLOCK), so
    // open the board right there. The plugin may need a moment to start after
    // the reload, hence one retry.
    if (reload === 'ok' && env.REX_BLOCK && open !== false) {
      for (let attempt = 0; attempt < 2 && !opened; attempt++) {
        if (attempt) await new Promise(r => setTimeout(r, 1500));
        const res = await run(found.bin, ['do', openActionName(manifest.module)], VERSION_TIMEOUT_MS);
        opened = res.code === 0;
      }
    }
    const palette = process.platform === 'darwin' ? 'Shift+Cmd+P' : 'the command palette';
    notes.push(opened
      ? `Opened ${title} next to this terminal. To open it again: ${palette} in Rex, "Open ${title}".`
      : `Open it in Rex: ${palette}, then "Open ${title}".`);
  }
  log({ pluginDir, initFile, initChanged: next !== null });
  return { ok: true, manifest, pluginDir, initFile, written, initChanged: next !== null, reload, opened, notes };
}

module.exports = {
  ADES,
  ADE_REF_RE,
  parseRef,
  rexConfigDir,
  rexInitFile,
  checkManifest,
  pluginLine,
  luaTable,
  declaresPlugin,
  withPluginLine,
  displayName,
  openActionName,
  openActionLua,
  withOpenAction,
  parseRexVersion,
  isOlder,
  compareVersions,
  compareRexBuilds,
  findRex,
  findOrca,
  orcaCandidates,
  rexTooOld,
  installAdePlugin,
};
