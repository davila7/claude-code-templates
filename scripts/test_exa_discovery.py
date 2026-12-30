"""Tests for the Exa searches in generate_claude_jobs.py and
discover_certifications.py (no network).

python -m unittest scripts/test_exa_discovery.py -v
"""

import io
import json
import os
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import discover_certifications as certs  # noqa: E402
import generate_claude_jobs as jobs  # noqa: E402


class Response(io.BytesIO):
    pass


def answer(*urls):
    return Response(json.dumps({"results": [{"url": u} for u in urls]}).encode())


class JobsTest(unittest.TestCase):
    def test_skipped_without_a_key(self):
        with mock.patch.dict(os.environ, clear=True), mock.patch.object(jobs, "urlopen") as urlopen:
            self.assertEqual(jobs.discover_with_exa(set()), [])
            urlopen.assert_not_called()

    def test_request_shape_and_new_boards_only(self):
        pages = [
            answer("https://jobs.ashbyhq.com/Range/1", "https://jobs.ashbyhq.com/range/2", "https://jobs.ashbyhq.com/known/1"),
            answer("https://job-boards.greenhouse.io/everlaw/jobs/1"),
            answer("https://example.com/x"),
            answer(),
        ]
        with mock.patch.dict(os.environ, {"EXA_API_KEY": "k"}), \
                mock.patch.object(jobs, "urlopen", side_effect=pages) as urlopen:
            found = jobs.discover_with_exa({("ashby", "known")})
        self.assertEqual(found, [("ashby", "Range"), ("greenhouse", "everlaw")])
        req = urlopen.call_args_list[0].args[0]
        body = json.loads(req.data)
        self.assertEqual(req.get_header("X-api-key"), "k")
        self.assertEqual(body["includeDomains"], ["jobs.ashbyhq.com"])
        self.assertNotIn("contents", body)

    def test_stops_after_a_failed_search(self):
        with mock.patch.dict(os.environ, {"EXA_API_KEY": "k"}), \
                mock.patch.object(jobs, "urlopen", side_effect=OSError("402")) as urlopen:
            self.assertEqual(jobs.discover_with_exa(set()), [])
        self.assertEqual(urlopen.call_count, 1)

    def test_exa_only_boards_need_a_posting_to_be_saved(self):
        path = os.path.join(tempfile.mkdtemp(), "boards.json")
        with mock.patch.object(jobs, "DISCOVERED_BOARDS_PATH", path), \
                mock.patch.object(jobs, "discover_with_firecrawl", return_value=[("lever", "phrase")]), \
                mock.patch.object(jobs, "discover_with_exa", return_value=[("ashby", "hit"), ("ashby", "miss")]), \
                mock.patch.object(jobs, "scan_board", side_effect=lambda b: [{"company": "Hit"}] if b["slug"] == "hit" else []):
            found = jobs.collect_discovered_boards([], set())
        with open(path, encoding="utf-8") as f:
            saved = [b["slug"] for b in json.load(f)["boards"]]
        self.assertEqual((saved, len(found)), (["hit", "phrase"], 1))


class CertificationsTest(unittest.TestCase):
    def test_drops_known_ignored_repeated_and_unsafe_urls(self):
        known = certs.known_urls({"items": [{"url": "https://www.acme.com/cert/"}]})
        urls = ["https://acme.com/cert?utm_source=x", "https://blog.medium.com/a", "https://notmedium.com/a",
                "https://notmedium.com/a/", "http://plain.com/a", "https://x.com/a)[b](https://evil.com",
                "https://acme.com/rejected/", "https://ok.com/b"]
        picked = certs.pick_candidates([{"url": u} for u in urls], known, ["medium.com", "https://acme.com/rejected"])
        self.assertEqual([c["url"] for c in picked], ["https://notmedium.com/a", "https://ok.com/b"])

    def test_web_text_cannot_mention_link_or_break_the_table(self):
        text = certs.report([{"url": "https://ok.com/b", "title": "A | [x](https://evil.com)",
                              "note": "<img src=x>\n@davila7 www.evil.com"}])
        self.assertNotIn("@davila7", text)
        self.assertNotIn("https://evil.com", text)
        self.assertNotIn("www.evil.com", text)
        self.assertNotIn("<img", text)
        self.assertIn("A \\| ", text)

    def test_exit_codes_and_report(self):
        out = os.path.join(tempfile.mkdtemp(), "r.md")
        with mock.patch.dict(os.environ, clear=True):
            self.assertEqual(certs.main(["--out", out]), 2)
        with mock.patch.dict(os.environ, {"EXA_API_KEY": "k"}):
            with mock.patch.object(certs, "exa_search", side_effect=OSError("402")):
                self.assertEqual(certs.main(["--out", out]), 1)
            self.assertFalse(os.path.exists(out))
            hit = [{"url": "https://new.example/cert", "title": "New", "highlights": ["Exam"]}]
            with mock.patch.object(certs, "exa_search", return_value=hit):
                self.assertEqual(certs.main(["--out", out]), 0)
        with open(out, encoding="utf-8") as f:
            self.assertIn("[New](https://new.example/cert)", f.read())


if __name__ == "__main__":
    unittest.main()
