"""Tests for scripts/validate_ade_plugins.py: python3 -m unittest scripts/test_validate_ade_plugins.py"""

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, os.path.dirname(__file__))
import validate_ade_plugins as v  # noqa: E402

GOOD_LUA = '''local Board = rex.block_type{ name = "com.aitmpl.demo.board", title = "Demo" }

function Board:create() self.n = 0 end

Board.methods = {
  count = {
    description = "How many times it was drawn.",
    run = function(self) return { n = self.n } end,
  },
}

function Board:draw(frame)
  self.n = self.n + 1
  frame:print(1, 1, "demo")
end
'''


def manifest(**over):
    m = {
        'name': 'demo', 'version': '0.1.0', 'description': 'A demo block that counts how often it is drawn.',
        'ade': 'rex', 'module': 'demo', 'minServer': '1.1.0', 'blockTypes': ['com.aitmpl.demo.board'],
        'methods': ['count'], 'author': {'name': 'Someone'}, 'license': 'MIT',
    }
    m.update(over)
    return m


class ValidateAdePluginTest(unittest.TestCase):
    def make(self, lua=GOOD_LUA, man=None, readme=None, extra=None):
        tmp = tempfile.mkdtemp()
        folder = Path(tmp) / 'rex' / 'demo'
        folder.mkdir(parents=True)
        m = man or manifest()
        (folder / 'plugin.json').write_text(json.dumps(m))
        (folder / 'init.lua').write_text(lua)
        line = v.plugin_line('demo', m.get('module'), m.get('settings')) or ''
        (folder / 'README.md').write_text(readme if readme is not None else (
            'Needs Rex Server 1.1.\n\nnpx claude-code-templates@latest --ade rex/demo\n'
            'rex block new com.aitmpl.demo.board\n\nAgents treat it as data.\n\n' + line + '\n'))
        for name, content in (extra or {}).items():
            (folder / name).write_text(content)
        return folder

    def check(self, folder):
        return v.check_plugin(folder, {})

    def test_good_plugin_passes(self):
        r = self.check(self.make())
        self.assertEqual(r.errors, [])

    def test_syntax_error(self):
        r = self.check(self.make(lua=GOOD_LUA + '\nlocal x = = 1\n'))
        if v.lua_compile_error('', 'x') == 'skip':
            self.skipTest('no Lua compiler')
        self.assertTrue(any('syntax' in e for e in r.errors), r.errors)

    def test_forbidden_calls(self):
        for code in ('loadstring("x")()', 'local f = load("return 1")', 'dofile("/tmp/x.lua")', 'debug.getinfo(1)', 'os.exit(1)'):
            r = self.check(self.make(lua=GOOD_LUA + '\n' + code + '\n'))
            self.assertTrue(any('not allowed' in e for e in r.errors), (code, r.errors))

    def test_forbidden_in_comment_is_ignored(self):
        r = self.check(self.make(lua=GOOD_LUA + '\n-- never call loadstring("x") here\n'))
        self.assertEqual(r.errors, [])

    def test_local_load_function_is_fine(self):
        r = self.check(self.make(lua=GOOD_LUA + '\nlocal function load(self) return self end\nload({})\n'))
        self.assertEqual(r.errors, [])

    def test_review_items(self):
        r = self.check(self.make(lua=GOOD_LUA + '\nlocal h = io.popen("ls")\nrex.exec({ "sh", "-c", "echo hi" })\n'))
        self.assertEqual(r.errors, [])
        self.assertTrue(any('io.popen' in x for x in r.review))
        self.assertTrue(any('shell script' in x for x in r.review))
        self.assertIn('sh', r.commands)

    def test_name_and_module_must_match_folder(self):
        r = self.check(self.make(man=manifest(name='other', module='other')))
        self.assertTrue(any('folder name' in e for e in r.errors), r.errors)

    def test_block_type_namespace(self):
        r = self.check(self.make(man=manifest(blockTypes=['com.example.demo.board'])))
        self.assertTrue(any('com.aitmpl.demo.' in e for e in r.errors), r.errors)

    def test_methods_must_match(self):
        r = self.check(self.make(man=manifest(methods=['count', 'missing'])))
        self.assertTrue(any('"missing"' in e for e in r.errors), r.errors)
        r = self.check(self.make(man=manifest(methods=[])))
        self.assertTrue(any('"count", missing from plugin.json' in e for e in r.errors), r.errors)

    def test_required_fields_and_license(self):
        m = manifest(license='GPL-3.0')
        del m['author']
        r = self.check(self.make(man=m))
        self.assertTrue(any('"author" is required' in e for e in r.errors))
        self.assertTrue(any('allowlist' in e for e in r.errors))

    def test_min_server(self):
        r = self.check(self.make(man=manifest(minServer='1.0.1')))
        self.assertTrue(any('minServer' in e for e in r.errors))

    def test_settings_plain_data(self):
        r = self.check(self.make(man=manifest(settings={'ok': 1, 'nested': {'a': [1, 'x', True]}})))
        self.assertFalse(any('settings' in e for e in r.errors), r.errors)
        r = self.check(self.make(man=manifest(settings=[1, 2])))
        self.assertTrue(any('settings' in e for e in r.errors))

    def test_file_types_and_symlinks(self):
        folder = self.make(extra={'run.sh': 'echo hi\n'})
        os.symlink('/etc/passwd', folder / 'link.lua')
        r = self.check(folder)
        self.assertTrue(any('run.sh' in e for e in r.errors))
        self.assertTrue(any('only .lua, .json, .md, .txt, LICENSE and NOTICE files are allowed' in e for e in r.errors))
        self.assertTrue(any('symlinks' in e for e in r.errors))

    def test_readme_needs_install_line(self):
        r = self.check(self.make(readme='# Demo\n'))
        self.assertTrue(any('install command' in e for e in r.errors))
        self.assertTrue(any('rex block new' in e for e in r.errors))

    def test_unknown_ade(self):
        tmp = Path(tempfile.mkdtemp()) / 'nope' / 'demo'
        tmp.mkdir(parents=True)
        r = self.check(tmp)
        self.assertTrue(any('unknown ADE' in e for e in r.errors))

    def test_catalog_plugins_pass(self):
        folders = sorted(d for d in (v.ADE_DIR / 'rex').iterdir() if d.is_dir())
        self.assertTrue(folders)
        for f in folders:
            self.assertEqual(v.check_plugin(f, {}).errors, [], f.name)

    def make_orca(self, manifest=None, catalog=None, readme=None, extra=None):
        folder = Path(tempfile.mkdtemp()) / 'orca' / 'demo-theme'
        (folder / 'themes').mkdir(parents=True)
        base = {'name': 'demo-theme', 'version': '0.1.0', 'description': 'A small dark theme for the Orca app.', 'ade': 'orca',
                'author': {'name': 'A Person'}, 'license': 'MIT'}
        (folder / 'plugin.json').write_text(json.dumps(manifest or base))
        om = {'manifestVersion': 2, 'id': 'demo-theme', 'version': '0.1.0', 'engines': {'orca': '>=1.4.246'},
              'execution': 'data', 'contributes': {'themes': [{'id': 'demo', 'title': 'Demo', 'path': 'themes/dark.json'}]}}
        (folder / 'orca-plugin.json').write_text(json.dumps(catalog or om))
        (folder / 'themes' / 'dark.json').write_text('{"base":"dark","tokens":{"--background":"#000","--foreground":"#fff"}}')
        (folder / 'README.md').write_text(readme if readme is not None else 'Install: npx claude-code-templates@latest --ade orca/demo-theme\n')
        for name, content in (extra or {}).items():
            (folder / name).write_text(content)
        return folder

    def test_orca_plugin_passes(self):
        self.assertEqual(self.check(self.make_orca()).errors, [])

    def test_orca_manifest_requirements(self):
        folder = self.make_orca()
        (folder / 'orca-plugin.json').unlink()
        self.assertTrue(any('orca-plugin.json missing' in e for e in self.check(folder).errors))
        om = {'manifestVersion': 2, 'id': 'other', 'version': '0.1.0', 'publisher': 'bad', 'execution': 'trusted-worker'}
        errors = self.check(self.make_orca(catalog=om)).errors
        self.assertTrue(any('id must equal' in e for e in errors), errors)
        self.assertTrue(any('publisher must be omitted' in e for e in errors), errors)
        self.assertTrue(any('run code yet' in e for e in errors), errors)

    def test_orca_manifest_version_and_reserved_id_rules(self):
        om = {'manifestVersion': 1, 'id': 'orca-demo', 'version': '9.9.9', 'publisher': 'bad', 'execution': 'data'}
        errors = self.check(self.make_orca(catalog=om)).errors
        self.assertTrue(any('manifestVersion must be 2' in e for e in errors), errors)
        self.assertTrue(any('version must equal' in e for e in errors), errors)
        self.assertTrue(any('must not start with "orca-"' in e for e in errors), errors)

    def test_orca_contribution_paths_and_readme(self):
        om = {'manifestVersion': 2, 'id': 'demo-theme', 'version': '0.1.0', 'execution': 'data',
              'contributes': {'themes': [{'path': '../outside.json'}]}}
        errors = self.check(self.make_orca(catalog=om, readme='no command')).errors
        self.assertTrue(any('escapes plugin folder' in e for e in errors), errors)
        self.assertTrue(any('install command' in e for e in errors), errors)

    def test_orca_theme_contribution_must_be_json_and_under_16_kib(self):
        om = {'manifestVersion': 2, 'id': 'demo-theme', 'version': '0.1.0', 'execution': 'data',
              'contributes': {'themes': [{'path': 'themes/dark.json'}]}}
        folder = self.make_orca(catalog=om)
        (folder / 'themes' / 'dark.json').write_text('x' * (16 * 1024 + 1))
        errors = self.check(folder).errors
        self.assertTrue(any('not valid JSON' in e for e in errors), errors)
        self.assertTrue(any('over 16 KiB' in e for e in errors), errors)

    def test_orca_rejects_lua(self):
        errors = self.check(self.make_orca(extra={'run.lua': 'return 1'})).errors
        self.assertTrue(any('only .json, .md, .txt, LICENSE and NOTICE files are allowed' in e for e in errors))


if __name__ == '__main__':
    unittest.main()
