import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest

MODULE_PATH = Path(__file__).with_name("companies.py")
SPEC = importlib.util.spec_from_file_location("companies", MODULE_PATH)
C = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(C)


def entry(path, downloads=10, **extra):
    name = path.split('/')[-1].rsplit('.', 1)[0] if path.endswith(('.md', '.json')) else path.split('/')[-1]
    base = {'name': name, 'path': path, 'description': 'Does a thing', 'author': '', 'repo': '', 'downloads': downloads}
    base.update(extra)
    return base


def manifest(**kw):
    m = {'slug': 'acme', 'name': 'Acme', 'description': 'Components for Acme.', 'website': 'https://acme.dev',
         'github': ['acme-inc'], 'authors': ['Acme'], 'npmScopes': ['@acme'], 'mcpHosts': ['mcp.acme.dev'],
         'upstream': [], 'include': [], 'exclude': [], 'accent': '#123456', 'logo': None, 'relationship': None}
    m.update(kw)
    return m


def mcp(command=None, args=None, url=None):
    server = {'description': 'x'}
    if url:
        server['url'] = url
    if command:
        server['command'] = command
        server['args'] = args or []
    return {'mcpServers': {'acme': server}}


class OfficialSignals(unittest.TestCase):
    def test_repo_org(self):
        e = entry('tools/x', repo='https://github.com/acme-inc/skills')
        self.assertEqual(C.official_signal(manifest(), e, 'skills/tools/x', None), 'repo github.com/acme-inc/skills')

    def test_repo_other_org_is_not_official(self):
        e = entry('tools/x', repo='https://github.com/someone/acme-inc')
        self.assertIsNone(C.official_signal(manifest(), e, 'skills/tools/x', None))

    def test_author_is_case_insensitive_and_exact(self):
        self.assertIsNotNone(C.official_signal(manifest(), entry('a/b', author='acme'), 'skills/a/b', None))
        self.assertIsNone(C.official_signal(manifest(), entry('a/b', author='Acme fan club'), 'skills/a/b', None))

    def test_mcp_package_scope(self):
        cfg = mcp('npx', ['-y', '@acme/mcp-server@1.2.3'])
        self.assertEqual(C.official_signal(manifest(), entry('db/acme.json'), 'mcps/db/acme', cfg), 'package @acme/mcp-server')

    def test_mcp_lookalike_scope_is_not_official(self):
        cfg = mcp('npx', ['-y', '@acmefans/mcp@1.0.0'])
        self.assertIsNone(C.official_signal(manifest(), entry('db/acme.json'), 'mcps/db/acme', cfg))

    def test_mcp_endpoint_and_mcp_remote(self):
        self.assertEqual(C.official_signal(manifest(), entry('d/a.json'), 'mcps/d/a', mcp(url='https://mcp.acme.dev/mcp')), 'endpoint mcp.acme.dev')
        cfg = mcp('npx', ['mcp-remote@0.16.5', 'https://mcp.acme.dev/sse'])
        self.assertEqual(C.official_signal(manifest(), entry('d/a.json'), 'mcps/d/a', cfg), 'endpoint mcp.acme.dev')

    def test_endpoint_suffix_must_be_a_subdomain(self):
        cfg = mcp(url='https://evilmcp.acme.dev.example.com/mcp')
        self.assertIsNone(C.official_signal(manifest(), entry('d/a.json'), 'mcps/d/a', cfg))

    def test_upstream_needs_glob_match(self):
        m = manifest(upstream=[{'path': 'skills/acme/*', 'evidence': 'https://github.com/acme-inc/skills'}])
        self.assertEqual(C.official_signal(m, entry('acme/x'), 'skills/acme/x', None), 'upstream https://github.com/acme-inc/skills')
        self.assertIsNone(C.official_signal(m, entry('other/x'), 'skills/other/x', None))


class Build(unittest.TestCase):
    def index(self):
        return {
            'skills': [entry('acme/official', 900, author='Acme'), entry('acme/community', 300), entry('acme-lookalike/x', 5000)],
            'agents': [entry('dev/acme-expert.md', 200)],
            'commands': [entry('dev/acme-one.md', 50), entry('dev/acme-two.md', 50)],
            'templates': [entry('acme', 99999, author='Acme')],
        }

    def build(self, **kw):
        return C.build_companies([manifest(**kw)], self.index(), mcp_configs={})

    def test_name_match_never_joins(self):
        r = self.build(include=['skills/acme/community', 'agents/dev/acme-*', 'commands/dev/acme-*'])
        keys = [f"{c['type']}/{c['path']}" for c in r['details']['acme']['members']]
        self.assertNotIn('skills/acme-lookalike/x', keys)
        self.assertNotIn('templates/acme', keys)  # retired type, never shown
        self.assertEqual(r['details']['acme']['members'][0]['path'], 'acme/official')  # official first

    def test_order_is_official_then_installs(self):
        r = self.build(include=['skills/acme/community', 'agents/dev/acme-*', 'commands/dev/acme-*'])
        members = r['details']['acme']['members']
        self.assertEqual([c['official'] for c in members], [True, False, False, False, False])
        self.assertEqual([c['installs'] for c in members[1:]], [300, 200, 50, 50])

    def test_bar(self):
        r = self.build(include=['skills/acme/community'])
        self.assertEqual(r['companies'], [])
        self.assertIn('2 components < 5', r['unlisted'][0]['reasons'])
        r = self.build(include=['skills/acme/community', 'agents/dev/acme-*', 'commands/dev/acme-*'], authors=[])
        self.assertIn('0 official < 1', r['unlisted'][0]['reasons'])

    def test_listed_by_lists_below_the_bar(self):
        r = self.build(include=['skills/acme/community'], listedBy='Daniel, 2026-11-30')
        self.assertEqual([c['slug'] for c in r['companies']], ['acme'])
        self.assertEqual(r['companies'][0]['components'], 2)
        r = self.build(include=[], exclude=['skills/acme/official'], listedBy='Daniel, 2026-11-30')
        self.assertEqual(r['companies'], [])  # never an empty page

    def test_exclude_wins_over_official(self):
        r = self.build(include=['skills/acme/community', 'agents/dev/acme-*', 'commands/dev/acme-*'], exclude=['skills/acme/official'])
        self.assertEqual(r['unlisted'][0]['official'], 0)

    def test_counts_and_totals(self):
        r = self.build(include=['skills/acme/community', 'agents/dev/acme-*', 'commands/dev/acme-*'])
        c = r['companies'][0]
        self.assertEqual((c['components'], c['official'], c['installs']), (5, 1, 1500))
        self.assertEqual(c['counts'], {'commands': 2, 'skills': 2, 'agents': 1})


class Manifests(unittest.TestCase):
    def test_repo_manifests_are_valid(self):
        for m in C.load_manifests():
            self.assertEqual(C.validate_manifest(m), [], m['_file'])

    def test_validation(self):
        self.assertIn('slug must be kebab-case', C.validate_manifest(manifest(slug='Acme Inc')))
        self.assertIn('website must be an https URL', C.validate_manifest(manifest(website='http://acme.dev')))
        self.assertIn('unknown keys: sponsoredRank', C.validate_manifest(manifest(sponsoredRank=1)))
        self.assertIn('relationship must be sponsor, oss-program or null', C.validate_manifest(manifest(relationship='paid')))
        self.assertTrue(any('listedBy' in e for e in C.validate_manifest(manifest(listedBy=''))))

    def test_write_removes_stale_pages(self):
        with tempfile.TemporaryDirectory() as tmp:
            mdir = os.path.join(tmp, 'manifests')
            os.makedirs(mdir)
            with open(os.path.join(mdir, 'acme.json'), 'w') as f:
                json.dump(manifest(include=['skills/acme/community', 'agents/dev/acme-*', 'commands/dev/acme-*']), f)
            pub = os.path.join(tmp, 'public')
            os.makedirs(os.path.join(pub, 'companies'))
            with open(os.path.join(pub, 'companies', 'gone.json'), 'w') as f:
                f.write('{}')
            C.write_companies(Build().index(), pub, manifest_dir=mdir, components_dir=tmp)
            self.assertEqual(sorted(os.listdir(os.path.join(pub, 'companies'))), ['acme.json'])
            with open(os.path.join(pub, 'companies.json')) as f:
                self.assertEqual([c['slug'] for c in json.load(f)['companies']], ['acme'])


if __name__ == '__main__':
    unittest.main()
