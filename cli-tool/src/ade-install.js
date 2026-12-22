'use strict';

/**
 * --ade: install a plugin for an agentic development environment (ADE).
 *
 * The catalog keeps them under cli-tool/components/ade/{ade}/{name}/, one
 * directory per plugin, with a plugin.json manifest, a README.md and the
 * plugin's own files. The category is the ADE the plugin is for. Only Rex
 * (Superlogical's terminal) has a plugin system today:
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
 * Nothing is written when a rex command is found that is older than the
 * plugin's minServer. The line is guarded (`if rex.plugin then ... end`) so a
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
  const module = manifest.module || ref.name;
  if (!MODULE_RE.test(module)) return { error: `plugin.json module "${module}" is not a valid Lua module name` };
  if (ref.ade === 'rex' && !files['init.lua']) return { error: 'init.lua missing: Rex loads <module>/init.lua' };
  return { manifest: { ...manifest, module } };
}

/** The rex.plugin line for a module. */
function pluginLine(name, module) {
  return `if rex.plugin then rex.plugin { name = ${luaString(name)}, module = ${luaString(module)} } end`;
}

function luaString(s) {
  return `"${String(s).replace(/[\\"]/g, c => `\\${c}`)}"`;
}

/** Does init.lua already declare this plugin? Any rex.plugin call naming it counts. */
function declaresPlugin(initText, name) {
  const escaped = String(name).replace(/[.*+?^${}()|[\]\\\-]/g, '\\$&');
  const re = new RegExp(`rex\\s*\\.\\s*plugin\\s*\\(?\\s*\\{[^}]*name\\s*=\\s*["']${escaped}["']`, 'm');
  return re.test(initText);
}

/** init.lua with the plugin line added at the end, or null when it is already there. */
function withPluginLine(initText, name, module) {
  if (declaresPlugin(initText, name)) return null;
  const sep = initText === '' || initText.endsWith('\n') ? '' : '\n';
  return `${initText}${sep}\n-- Installed by claude-code-templates (aitmpl.com/component/ade/rex/${name})\n${pluginLine(name, module)}\n`;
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

/** The rex command: REX_BIN, then PATH, then the one inside Rex.app on a Mac. */
async function findRex(env = process.env) {
  const candidates = [];
  if (env.REX_BIN) candidates.push(env.REX_BIN);
  candidates.push('rex');
  if (process.platform === 'darwin') candidates.push(MAC_REX);
  for (const bin of candidates) {
    const res = await run(bin, ['version'], VERSION_TIMEOUT_MS);
    if (!res.missing && res.code === 0) return { bin, version: parseRexVersion(res.stdout), raw: res.stdout.trim() };
  }
  return null;
}

/**
 * Install one plugin from already downloaded files.
 * Returns { ok, written, initChanged, reload, notes } or throws.
 */
async function installAdePlugin(ref, files, { env = process.env, log = () => {}, onWrite, rex } = {}) {
  const checked = checkManifest(files, ref);
  if (checked.error) throw new Error(checked.error);
  const manifest = checked.manifest;
  const ade = ADES[ref.ade];
  const notes = [];

  const minServer = parseRexVersion(manifest.minServer || ade.defaultMinServer);
  const found = rex === undefined ? await findRex(env) : rex;
  if (found && found.version && minServer && isOlder(found.version, minServer)) {
    const err = new Error(`${ade.label} ${found.version.join('.')} is too old: ${ref.name} needs Rex Server ${minServer.join('.')} or later. `
      + 'Lua block plugins ship in Rex Server 1.1 (preview channel until it is released). Nothing was written.');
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
  const next = withPluginLine(initText, manifest.name, manifest.module);
  if (next !== null) {
    await fs.mkdir(path.dirname(initFile), { recursive: true });
    await fs.writeFile(initFile, next, 'utf8');
    onWrite?.(initFile);
  }

  let reload = 'skipped';
  if (found) {
    const res = await run(found.bin, ['config', 'reload'], RELOAD_TIMEOUT_MS);
    reload = res.code === 0 ? 'ok' : 'failed';
    if (reload === 'failed') notes.push(`rex config reload failed: ${(res.stderr || res.error || '').trim().split('\n')[0]}`);
  } else {
    notes.push('rex was not found on this machine: run "rex config reload" on the machine that runs your Rex server.');
  }
  const blockTypes = Array.isArray(manifest.blockTypes) ? manifest.blockTypes : [];
  if (blockTypes.length) notes.push(`Open it: rex block new ${blockTypes[0]}`);
  log({ pluginDir, initFile, initChanged: next !== null });
  return { ok: true, manifest, pluginDir, initFile, written, initChanged: next !== null, reload, notes };
}

module.exports = {
  ADES,
  ADE_REF_RE,
  parseRef,
  rexConfigDir,
  rexInitFile,
  checkManifest,
  pluginLine,
  declaresPlugin,
  withPluginLine,
  parseRexVersion,
  isOlder,
  findRex,
  installAdePlugin,
};
