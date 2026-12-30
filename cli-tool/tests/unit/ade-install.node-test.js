'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ade = require('../../src/ade-install');

const COMPONENTS = path.join(__dirname, '..', '..', 'components', 'ade');

function pluginFiles(rel) {
  const dir = path.join(COMPONENTS, rel);
  const files = {};
  for (const name of fs.readdirSync(dir)) files[name] = fs.readFileSync(path.join(dir, name), 'utf8');
  return files;
}

function tempConfig(initText) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ade-test-'));
  fs.mkdirSync(path.join(root, 'rex'));
  if (initText !== undefined) fs.writeFileSync(path.join(root, 'rex', 'init.lua'), initText);
  return { root, env: { XDG_CONFIG_HOME: root } };
}

test('parseRef accepts <ade>/<name> for known ADEs only', () => {
  assert.deepEqual(ade.parseRef('rex/agent-board'), { ade: 'rex', name: 'agent-board' });
  assert.deepEqual(ade.parseRef('orca/aitmpl-theme'), { ade: 'orca', name: 'aitmpl-theme' });
  assert.equal(ade.parseRef('agent-board'), null);
  assert.equal(ade.parseRef('zed/agent-board'), null);
  assert.equal(ade.parseRef('rex/../evil'), null);
  assert.equal(ade.parseRef('rex/Agent_Board'), null);
});

test('rexConfigDir follows REX_CONFIG, XDG_CONFIG_HOME, AppData and ~/.config', () => {
  assert.equal(ade.rexConfigDir({ REX_CONFIG: '/x/y/init.lua' }, 'linux', '/h'), '/x/y');
  assert.equal(ade.rexConfigDir({ XDG_CONFIG_HOME: '/xdg' }, 'darwin', '/h'), path.join('/xdg', 'rex'));
  assert.equal(ade.rexConfigDir({}, 'darwin', '/h'), path.join('/h', '.config', 'rex'));
  assert.equal(ade.rexConfigDir({ APPDATA: 'C:\\A' }, 'win32', 'C:\\h'), path.join('C:\\A', 'rex'));
});

test('the plugin line is guarded and added once', () => {
  assert.equal(ade.pluginLine('agent-board', 'agent-board'),
    'if rex.plugin then rex.plugin { name = "agent-board", module = "agent-board" } end');
  const once = ade.withPluginLine('-- mine\n', 'agent-board', 'agent-board');
  assert.match(once, /^-- mine\n\n-- Installed by claude-code-templates/);
  assert.equal(ade.withPluginLine(once, 'agent-board', 'agent-board'), null);
  assert.equal(ade.withPluginLine('rex.plugin{name="agent-board",module="x"}', 'agent-board', 'agent-board'), null);
  assert.notEqual(ade.withPluginLine(once, 'command-center', 'command-center'), null);
  // Hand-edited lines: settings first, nested tables, several lines.
  assert.equal(ade.withPluginLine('rex.plugin {\n  settings = { repos = { "a/b" } },\n  name = "agent-board",\n}', 'agent-board', 'agent-board'), null);
  assert.notEqual(ade.withPluginLine('rex.plugin { name = "other" }\nrex.plugin { module = "x" } -- name = "agent-board"', 'command-center', 'command-center'), null);
  assert.notEqual(ade.withPluginLine('rex.plugin { name = "x" }\nrex.plugin { settings = { a = 1 }, name = "agent-board" }', 'command-center', 'command-center'), null);
});

test('settings become a Lua table literal and drop what is not plain data', () => {
  assert.equal(ade.pluginLine('x-y', 'x-y', {}), 'if rex.plugin then rex.plugin { name = "x-y", module = "x-y" } end');
  assert.equal(ade.luaTable({ a: 1, b: 'q"\\\n', c: [true, 'r'], d: { e: 2 } }),
    '{ a = 1, b = "q\\"\\\\\\n", c = { true, "r" }, d = { e = 2 } }');
  assert.equal(ade.luaTable({ 'bad-key': 1, end: 2 }), '{ ["bad-key"] = 1, ["end"] = 2 }');
  assert.equal(ade.luaTable({ f: () => 1, n: NaN, u: undefined, z: null }), '');
  assert.equal(ade.luaTable(['a']), '');
  assert.equal(ade.luaTable({ a: {}, b: [{}], c: { z: null } }), '{ a = {}, b = { {} }, c = {} }');
  assert.equal(ade.luaTable({ s: 'a\u0000' + '1' }), '{ s = "a\\0001" }');
  // A settings value can never close the table or the line early.
  const line = ade.pluginLine('x', 'x', { s: '} end os.exit() --' });
  assert.ok(line.endsWith('settings = { s = "} end os.exit() --" } } end'));
});

test('checkManifest refuses a folder that is not the plugin it claims to be', () => {
  const ref = ade.parseRef('rex/agent-board');
  assert.match(ade.checkManifest({}, ref).error, /plugin.json missing/);
  assert.match(ade.checkManifest({ 'plugin.json': '{' }, ref).error, /plugin.json/);
  assert.match(ade.checkManifest({ 'plugin.json': '{"name":"other"}', 'init.lua': '' }, ref).error, /differs/);
  assert.match(ade.checkManifest({ 'plugin.json': '{"name":"agent-board"}' }, ref).error, /init.lua missing/);
  assert.match(ade.checkManifest({ 'plugin.json': '{"name":"agent-board","module":"../x"}', 'init.lua': '' }, ref).error, /module/);
});

test('checkManifest checks the Orca manifest id', () => {
  const ref = ade.parseRef('orca/aitmpl-theme');
  const files = { 'plugin.json': '{"name":"aitmpl-theme"}', 'orca-plugin.json': '{"id":"aitmpl-theme"}' };
  assert.equal(ade.checkManifest(files, ref).error, undefined);
  assert.match(ade.checkManifest({ 'plugin.json': files['plugin.json'] }, ref).error, /orca-plugin.json missing/);
  assert.match(ade.checkManifest({ ...files, 'orca-plugin.json': '{' }, ref).error, /orca-plugin.json/);
  assert.match(ade.checkManifest({ ...files, 'orca-plugin.json': '{"id":"other"}' }, ref).error, /differs/);
});

const ORCA_FILES = {
  'plugin.json': '{"name":"aitmpl-theme","ade":"orca"}',
  'orca-plugin.json': '{"id":"aitmpl-theme","contributes":{"themes":[{"title":"aitmpl Dark"}]}}',
  'themes/dark.json': '{"base":"dark"}',
};

test('Orca install uses a stable folder and replaces old files on updates', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ade-orca-home-'));
  let pluginDir;
  let installs = 0;
  const res = await ade.installAdePlugin(ade.parseRef('orca/aitmpl-theme'), ORCA_FILES, {
    env: {}, home, orcaFind: async () => '/fake/orca',
    orcaRun: async (bin, args, timeout) => {
      assert.equal(bin, '/fake/orca');
      if (args[0] === '--version') return { code: 0, stdout: 'orca 1.4.324' };
      assert.deepEqual(args.slice(0, 2), ['plugin', 'install']);
      assert.equal(args[3], '--json');
      assert.equal(timeout, 60000);
      pluginDir = args[2];
      assert.equal(pluginDir, path.join(home, '.claude-code-templates', 'ade', 'orca', 'aitmpl-theme'));
      assert.equal(fs.readFileSync(path.join(pluginDir, 'themes/dark.json'), 'utf8'), ORCA_FILES['themes/dark.json']);
      installs++;
      return { code: 0, stdout: '{"ok":true,"result":{"pluginKey":"local.aitmpl-theme","approval":"content-only"}}' };
    },
  });
  assert.equal(res.pluginKey, 'local.aitmpl-theme');
  assert.equal(res.approval, 'content-only');
  assert.deepEqual(res.notes, ['Choose "aitmpl Dark" in the theme settings of Orca.']);
  fs.writeFileSync(path.join(pluginDir, 'stale.txt'), 'old version');
  const update = await ade.installAdePlugin(ade.parseRef('orca/aitmpl-theme'), ORCA_FILES, {
    env: {}, home, orcaFind: async () => '/fake/orca',
    orcaRun: async (_bin, args) => {
      if (args[0] === '--version') return { code: 0, stdout: 'orca 1.4.324' };
      assert.equal(args[2], pluginDir); installs++;
      return { code: 0, stdout: '{"ok":true,"result":{"pluginKey":"local.aitmpl-theme","approval":"kept"}}' };
    },
  });
  assert.equal(update.approval, 'kept');
  assert.equal(installs, 2);
  assert.equal(fs.existsSync(pluginDir), true);
  assert.equal(fs.existsSync(path.join(pluginDir, 'stale.txt')), false);
});

test('Orca plugins without a theme do not get a theme selection note', async () => {
  const files = { ...ORCA_FILES, 'orca-plugin.json': '{"id":"aitmpl-theme","contributes":{}}' };
  const res = await ade.installAdePlugin(ade.parseRef('orca/aitmpl-theme'), files, {
    env: {}, home: fs.mkdtempSync(path.join(os.tmpdir(), 'ade-orca-home-')), orcaFind: async () => '/fake/orca',
    orcaRun: async (_bin, args) => args[0] === '--version' ? { code: 0 } : { code: 0, stdout: '{"ok":true,"result":{"pluginKey":"local.aitmpl-theme","approval":"content-only"}}' },
  });
  assert.deepEqual(res.notes, []);
});

test('Orca install returns Orca errors with the exact approval command', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ade-orca-home-'));
  const pluginDir = path.join(home, '.claude-code-templates', 'ade', 'orca', 'aitmpl-theme');
  await assert.rejects(ade.installAdePlugin(ade.parseRef('orca/aitmpl-theme'), ORCA_FILES, {
    env: {}, home, orcaFind: async () => '/fake/orca',
    orcaRun: async (_bin, args) => args[0] === '--version'
      ? { code: 0, stdout: 'orca 1.4.324' }
      : { code: 3, stdout: JSON.stringify({ error: { message: 'approval required', data: { approvalFingerprint: 'ap1-test' } } }) },
  }), /approval required\nRun: \/fake\/orca plugin install ".*aitmpl-theme" --approve ap1-test/);
  assert.equal(fs.existsSync(pluginDir), true);
});

test('Orca install reports a missing CLI and Linux never tries bare orca', async () => {
  const tried = [];
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ade-orca-home-'));
  await assert.rejects(ade.installAdePlugin(ade.parseRef('orca/aitmpl-theme'), ORCA_FILES, {
    env: {}, home, platform: 'linux',
    orcaFind: async (env, platform) => ade.findOrca(env, { platform, runCmd: async bin => { tried.push(bin); return { code: 127 }; } }),
  }), /Orca CLI not found/);
  assert.deepEqual(tried, ['orca-ide']);
  assert.equal(fs.existsSync(path.join(home, '.claude-code-templates', 'ade', 'orca')), false);
});

test('findOrca probes candidates with --version in order', async () => {
  const tried = [];
  const bin = await ade.findOrca({ ORCA_BIN: 'first', ORCA_CLI_COMMAND: 'second' }, {
    platform: 'darwin',
    runCmd: async (candidate, args) => {
      tried.push([candidate, args]);
      return { code: candidate === 'second' ? 0 : 1 };
    },
  });
  assert.equal(bin, 'second');
  assert.deepEqual(tried, [['first', ['--version']], ['second', ['--version']]]);
});

for (const name of fs.readdirSync(path.join(COMPONENTS, 'rex'))) {
  test(`catalog plugin rex/${name} has a valid manifest and its block type`, () => {
    const files = pluginFiles(`rex/${name}`);
    const { manifest, error } = ade.checkManifest(files, ade.parseRef(`rex/${name}`));
    assert.equal(error, undefined);
    assert.equal(manifest.ade, 'rex');
    assert.ok(Array.isArray(manifest.blockTypes) && manifest.blockTypes.length > 0);
    for (const type of manifest.blockTypes) {
      // Rex needs a creator with at least two labels plus a flavor.
      assert.match(type, /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+){2,}$/);
      assert.ok(files['init.lua'].includes(`name = "${type}"`), `init.lua declares ${type}`);
    }
    for (const method of manifest.methods || []) {
      assert.match(files['init.lua'], new RegExp(`\\n  ${method} = \\{\\n    description = "`), `init.lua defines method ${method}`);
    }
    if (manifest.settings) assert.ok(ade.luaTable(manifest.settings).startsWith('{ '), 'settings are plain data');
    assert.ok(files['README.md'].includes(ade.pluginLine(name, manifest.module, manifest.settings)), 'README shows the line --ade writes');
    const declared = [...files['init.lua'].matchAll(/\n  (\w+) = \{\n    description = "/g)].map(x => x[1]);
    assert.deepEqual(declared.sort(), [...(manifest.methods || [])].sort(), 'plugin.json lists every method');
  });
}

test('installAdePlugin writes the folder and the init.lua line, keeping the user config', async () => {
  const { root, env } = tempConfig('-- my config\nrex.bind("cmd+k", "clear")\n');
  const ref = ade.parseRef('rex/agent-board');
  const res = await ade.installAdePlugin(ref, pluginFiles('rex/agent-board'), { env, rex: null });
  assert.equal(res.pluginDir, path.join(root, 'rex', 'agent-board'));
  assert.ok(fs.existsSync(path.join(root, 'rex', 'agent-board', 'init.lua')));
  const init = fs.readFileSync(path.join(root, 'rex', 'init.lua'), 'utf8');
  assert.ok(init.startsWith('-- my config\nrex.bind("cmd+k", "clear")\n'));
  assert.ok(init.includes(ade.pluginLine('agent-board', 'agent-board', { refreshSeconds: 2 })));
  assert.ok(init.includes('settings = { refreshSeconds = 2 }'));
  assert.equal(res.reload, 'skipped');
  assert.ok(init.includes('name = "aitmpl_open_agent_board", title = "Open Agent Board"'));
  assert.ok(init.includes('flavor = "com.aitmpl.agent-board.board"'));
  assert.equal(res.opened, false);
  assert.ok(res.notes.some(n => n.includes('"Open Agent Board"')));

  const again = await ade.installAdePlugin(ref, pluginFiles('rex/agent-board'), { env, rex: null });
  assert.equal(again.initChanged, false);
  assert.equal(fs.readFileSync(path.join(root, 'rex', 'init.lua'), 'utf8'), init);
});

test('installAdePlugin creates init.lua when there is none', async () => {
  const { root, env } = tempConfig();
  await ade.installAdePlugin(ade.parseRef('rex/command-center'), pluginFiles('rex/command-center'), { env, rex: null });
  const init = fs.readFileSync(path.join(root, 'rex', 'init.lua'), 'utf8');
  assert.ok(init.includes(ade.pluginLine('command-center', 'command-center')));
});

test('installAdePlugin writes nothing for a Rex server older than minServer', async () => {
  const { root, env } = tempConfig('-- mine\n');
  await assert.rejects(
    ade.installAdePlugin(ade.parseRef('rex/agent-board'), pluginFiles('rex/agent-board'), { env, rex: { bin: 'rex', version: [1, 0, 1] } }),
    err => err.code === 'ade_too_old',
  );
  assert.equal(fs.existsSync(path.join(root, 'rex', 'agent-board')), false);
  assert.equal(fs.readFileSync(path.join(root, 'rex', 'init.lua'), 'utf8'), '-- mine\n');
});

test('installAdePlugin refuses a file path that leaves the plugin folder', async () => {
  const { env } = tempConfig('');
  const files = { ...pluginFiles('rex/agent-board'), '../escape.lua': 'x' };
  await assert.rejects(ade.installAdePlugin(ade.parseRef('rex/agent-board'), files, { env, rex: null }), /outside the plugin directory/);
});

test('compareRexBuilds orders previews before the release', () => {
  const order = ['rex 1.0.1', 'rex 1.1.0-preview.2', 'rex 1.1.0-preview.4', 'rex 1.1.0-preview.10', 'rex 1.1.0', 'rex 1.1.1-preview.1'];
  for (let i = 0; i < order.length; i++) {
    for (let j = 0; j < order.length; j++) {
      assert.equal(Math.sign(ade.compareRexBuilds(order[i], order[j])), Math.sign(i - j), `${order[i]} vs ${order[j]}`);
    }
  }
});

test('findRex picks the newer preview even when the older one is first on PATH', async () => {
  const runCmd = async (bin, args) => {
    if (args[0] !== 'version') return { code: 1, stdout: '' };
    return { code: 0, stdout: bin === 'rex' ? 'rex 1.1.0-preview.2\n' : 'rex 1.1.0-preview.4\n' };
  };
  const found = await ade.findRex({}, { platform: 'darwin', runCmd });
  assert.notEqual(found.bin, 'rex');
  assert.equal(found.raw, 'rex 1.1.0-preview.4');
});

test('parseRexVersion reads preview versions', () => {
  assert.deepEqual(ade.parseRexVersion('rex 1.1.0-preview.2 (api 64)'), [1, 1, 0]);
  assert.equal(ade.isOlder([1, 0, 9], [1, 1, 0]), true);
  assert.equal(ade.isOlder([1, 1, 0], [1, 1, 0]), false);
});

// A stand-in for spawning rex: answers by binary path and arguments.
function fakeRun(table) {
  return async (bin, args) => {
    const key = `${bin} ${args.join(' ')}`;
    if (!(key in table)) return { missing: !Object.keys(table).some(k => k.startsWith(`${bin} `)), code: 1, stdout: '' };
    const v = table[key];
    return typeof v === 'string' ? { code: 0, stdout: v } : v;
  };
}
const APP = '/Applications/Rex.app/Contents/Helpers/Rex Server.rex/Contents/MacOS/rex';

test('findRex prefers the newest rex over an old one on PATH', async () => {
  const runCmd = fakeRun({
    'rex version': 'rex 1.0.1\ncommit: fd63',
    [`${APP} version`]: 'rex 1.1.0-preview.2\ncommit: be7e',
    [`${APP} server status --json`]: JSON.stringify({ pid: 42, rex_version: '1.1.0-preview.2' }),
  });
  const found = await ade.findRex({}, { platform: 'darwin', runCmd });
  assert.equal(found.bin, APP);
  assert.deepEqual(found.version, [1, 1, 0]);
  assert.deepEqual(found.server, { version: [1, 1, 0], raw: '1.1.0-preview.2', pid: 42 });
  assert.equal(found.all.length, 2);
  assert.equal(ade.rexTooOld(found, [1, 1, 0], 'command-center'), null);
});

test('findRex uses only REX_BIN when it is set', async () => {
  const runCmd = fakeRun({ '/opt/rex version': 'rex 1.0.1', [`${APP} version`]: 'rex 1.1.0' });
  const found = await ade.findRex({ REX_BIN: '/opt/rex' }, { platform: 'darwin', runCmd });
  assert.equal(found.bin, '/opt/rex');
  assert.equal(found.server, null);
  assert.match(ade.rexTooOld(found, [1, 1, 0], 'command-center'), /^Rex 1\.0\.1 found \(\/opt\/rex: rex 1\.0\.1\)/);
});

test('rexTooOld names an old running server and asks for a restart when the command is new', async () => {
  const runCmd = fakeRun({
    [`${APP} version`]: 'rex 1.1.0-preview.2',
    [`${APP} server status --json`]: JSON.stringify({ pid: 7, rex_version: '1.0.1' }),
  });
  const found = await ade.findRex({}, { platform: 'darwin', runCmd });
  const why = ade.rexTooOld(found, [1, 1, 0], 'command-center');
  assert.match(why, /^The running Rex server is 1\.0\.1 \(pid 7\)/);
  assert.match(why, /quit Rex/);
});

test('rexTooOld goes by the running server, not an old command', () => {
  const found = { bin: 'rex', version: [1, 0, 1], raw: 'rex 1.0.1', server: { version: [1, 1, 0], raw: '1.1.0', pid: 1 } };
  assert.equal(ade.rexTooOld(found, [1, 1, 0], 'x'), null);
});

test('findRex returns null when no rex answers', async () => {
  assert.equal(await ade.findRex({}, { platform: 'linux', runCmd: fakeRun({}) }), null);
});

test('every catalog plugin gets a valid open action name and title', () => {
  const dir = path.join(__dirname, '..', '..', 'components', 'ade', 'rex');
  for (const name of fs.readdirSync(dir).filter(n => fs.existsSync(path.join(dir, n, 'plugin.json')))) {
    const files = pluginFiles(`rex/${name}`);
    const manifest = JSON.parse(files['plugin.json']);
    assert.ok(manifest.blockTypes.length, `${name}: no block type`);
    assert.match(ade.displayName(manifest.name), /^[A-Za-z][A-Za-z ]+$/);
    assert.match(ade.openActionName(manifest.module), /^[a-z0-9_]+$/);
  }
});

test('an install over an older one adds only the open action', async () => {
  const line = ade.pluginLine('command-center', 'command-center');
  const { root, env } = tempConfig(`-- mine\n${line}\n`);
  const res = await ade.installAdePlugin(ade.parseRef('rex/command-center'), pluginFiles('rex/command-center'), { env, rex: null });
  const init = fs.readFileSync(path.join(root, 'rex', 'init.lua'), 'utf8');
  assert.equal(init.split(line).length, 2, 'plugin line written twice');
  assert.ok(init.includes('"aitmpl_open_command_center"'));
  assert.equal(res.initChanged, true);
});

test('inside a Rex terminal the install opens the block with the action', async () => {
  if (process.platform === 'win32') return;
  const { root, env } = tempConfig('');
  const calls = path.join(root, 'calls.txt');
  const bin = path.join(root, 'fake-rex');
  fs.writeFileSync(bin, `#!/bin/sh\necho "$*" >> "${calls}"\nexit 0\n`, { mode: 0o755 });
  const res = await ade.installAdePlugin(ade.parseRef('rex/inbox'), pluginFiles('rex/inbox'), {
    env: { ...env, REX_BLOCK: 'block:1' },
    rex: { bin, version: [1, 1, 0], raw: 'rex 1.1.0', server: { version: [1, 1, 0], raw: '1.1.0', pid: 1 } },
  });
  assert.equal(res.reload, 'ok');
  assert.equal(res.opened, true);
  assert.deepEqual(fs.readFileSync(calls, 'utf8').trim().split('\n'), ['config reload', 'do aitmpl_open_inbox']);
  assert.ok(res.notes.some(n => n.startsWith('Opened Inbox next to this terminal')));
  assert.equal(ade.displayName('deploys-ci'), 'Deploys CI');
  assert.equal(ade.displayName('aitmpl-catalog'), 'aitmpl Catalog');
});

test('no install flag prints the banner box', () => {
  // Read from the source: this suite also runs in a CI job without the CLI's dependencies.
  const source = fs.readFileSync(path.join(__dirname, '..', '..', 'bin', 'create-claude-config.js'), 'utf8');
  const flags = [...source.matchAll(/\.option\('--([a-z-]+) <\w+>', 'install (?:a|specific) /g)].map(m => m[1]);
  assert.ok(flags.includes('ade') && flags.includes('skill') && flags.includes('plugin'), `flags: ${flags}`);
  const listed = /const isComponentInstall = Boolean\(([\s\S]*?)\);/.exec(source)[1];
  for (const flag of flags) assert.ok(new RegExp(`options\\.${flag}\\b`).test(listed), `--${flag} is missing from isComponentInstall`);
});
