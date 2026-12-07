import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import mcp_server_cards as m  # noqa: E402

CARD = {
    '$schema': 'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json',
    'name': 'com.example/docs',
    'version': '1.2.0',
    'description': 'Search the docs.',
    'title': 'Example Docs',
    'websiteUrl': 'https://example.com',
    'repository': {'url': 'https://github.com/example/docs', 'source': 'github'},
    'remotes': [{'type': 'streamable-http', 'url': 'https://example.com/mcp', 'supportedProtocolVersions': ['2026-07-28', '2025-11-25']}],
}


def mcp(url=None, command=None):
    server = {'url': url, 'type': 'http'} if url else {'command': command}
    return json.dumps({'mcpServers': {'docs': server}})


class RemoteUrl(unittest.TestCase):
    def test_https_url(self):
        self.assertEqual(m.remote_url(mcp('https://example.com/mcp')), 'https://example.com/mcp')

    def test_stdio_http_and_invalid(self):
        self.assertIsNone(m.remote_url(mcp(command='npx')))
        self.assertIsNone(m.remote_url(mcp('http://example.com/mcp')))
        self.assertIsNone(m.remote_url('not json'))
        self.assertIsNone(m.remote_url(None))

    def test_first_server_only(self):
        content = json.dumps({'mcpServers': {'a': {'command': 'npx'}, 'b': {'url': 'https://b.example/mcp'}}})
        self.assertIsNone(m.remote_url(content))

    def test_card_url(self):
        self.assertEqual(m.card_url('https://x.example/mcp/'), 'https://x.example/mcp/server-card')


class Summarize(unittest.TestCase):
    def test_valid_card(self):
        s = m.summarize(CARD, 'https://example.com/mcp/', 'https://example.com/mcp/server-card', 'now')
        self.assertTrue(s['endpointMatches'])
        self.assertEqual(s['protocolVersions'], ['2026-07-28', '2025-11-25'])
        self.assertEqual(s['repository'], 'https://github.com/example/docs')
        try:
            import jsonschema  # noqa: F401
        except ImportError:
            self.skipTest('jsonschema not installed')
        self.assertTrue(s['valid'], s['errors'])

    def test_invalid_card_and_other_endpoint(self):
        bad = {**CARD, 'name': 'Docs', 'remotes': [{'type': 'streamable-http', 'url': 'https://other.example/mcp'}],
               'websiteUrl': 'javascript:alert(1)', 'repository': {'url': 'http://insecure.example', 'source': 'x'}}
        s = m.summarize(bad, 'https://example.com/mcp', 'u', 'now')
        self.assertFalse(s['endpointMatches'])
        self.assertIsNone(s['websiteUrl'])
        self.assertIsNone(s['repository'])
        try:
            import jsonschema  # noqa: F401
        except ImportError:
            self.skipTest('jsonschema not installed')
        self.assertFalse(s['valid'])
        self.assertLessEqual(len(s['errors']), 3)


class Fetch(unittest.TestCase):
    def answer(self, body):
        res = mock.MagicMock()
        res.__enter__.return_value.read.return_value = json.dumps(body).encode()
        return mock.patch.object(m._opener, 'open', return_value=res)

    def test_card(self):
        with self.answer(CARD):
            self.assertEqual(m.fetch('https://example.com/mcp')['name'], 'com.example/docs')

    def test_json_that_is_not_a_card(self):
        with self.answer({'code': 1001, 'msg': 'Authentication parameter not received'}):
            self.assertIsNone(m.fetch('https://example.com/mcp'))
        with self.answer({'name': 'x MCP server', 'docs': 'Connect any MCP client'}):
            self.assertIsNone(m.fetch('https://example.com/mcp'))


class Attach(unittest.TestCase):
    def setUp(self):
        self.catalog = tempfile.NamedTemporaryFile('w', suffix='.json', delete=False)
        prev = {'url': 'https://example.com/mcp/server-card', 'valid': True, 'version': '1.0.0'}
        json.dump({'mcps': [{'path': 'devtools/docs.json', 'serverCard': prev}]}, self.catalog)
        self.catalog.close()

    def data(self):
        return {'mcps': [{'path': 'devtools/docs.json', 'content': mcp('https://example.com/mcp')},
                         {'path': 'devtools/local.json', 'content': mcp(command='npx')}]}

    def test_fetches_and_stores(self):
        d = self.data()
        with mock.patch.object(m, 'fetch', return_value=CARD) as f:
            m.attach_server_cards(d, self.catalog.name)
        f.assert_called_once_with('https://example.com/mcp')
        self.assertEqual(d['mcps'][0]['serverCard']['version'], '1.2.0')
        self.assertNotIn('serverCard', d['mcps'][1])

    def test_no_card_drops_previous(self):
        d = self.data()
        with mock.patch.object(m, 'fetch', return_value=None):
            m.attach_server_cards(d, self.catalog.name)
        self.assertNotIn('serverCard', d['mcps'][0])

    def test_network_error_keeps_previous(self):
        d = self.data()
        with mock.patch.object(m, 'fetch', side_effect=m.FetchError('timeout')):
            m.attach_server_cards(d, self.catalog.name)
        self.assertEqual(d['mcps'][0]['serverCard']['version'], '1.0.0')

    def test_disabled_keeps_previous_without_fetching(self):
        d = self.data()
        with mock.patch.object(m, 'fetch') as f:
            m.attach_server_cards(d, self.catalog.name, enabled=False)
        f.assert_not_called()
        self.assertEqual(d['mcps'][0]['serverCard']['version'], '1.0.0')


if __name__ == '__main__':
    unittest.main()
