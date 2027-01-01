"""Tests for scripts/generate_certifications.py (no network).

python -m unittest scripts/test_generate_certifications.py -v
"""

import copy
import json
import os
import sys
import unittest
from urllib.error import HTTPError

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import generate_certifications as g  # noqa: E402

VOCAB = g.read_vocabularies()
SOURCE = {"id": "src", "label": "Src", "provider": "Acme", "categories": ["AI & Agents"], "price": None}


def manual(id_, url):
    return {
        "id": id_, "kind": "certification", "title": id_, "provider": "Anthropic", "categories": ["AI & Agents"],
        "description": "d", "url": url, "eligibility": "partners", "topics": [], "source": "manual",
        "addedAt": "2026-01-01", "verifiedAt": "2026-01-01",
    }


def fetched(id_, url, **extra):
    item = g.base_item(SOURCE, id=id_, kind="course", title=id_, description="d", url=url)
    item.update(extra)
    return item


def data(*items):
    return {"schemaVersion": 1, "lastUpdated": "", "sources": [], "providers": {}, "items": list(items)}


class MergeTest(unittest.TestCase):
    def run_merge(self, d, items, ok=("src",)):
        return g.merge(copy.deepcopy(d), {"src": items}, list(ok), VOCAB, {"src": "Src"}, {"Acme": {}})

    def test_keeps_manual_entries_and_skips_duplicates_of_them(self):
        d = data(manual("m", "https://x.test/cert"))
        out = self.run_merge(d, [fetched("acme-dup", "https://x.test/cert/"), fetched("acme-new", "https://x.test/new")])
        self.assertEqual([i["id"] for i in out["items"]], ["m", "acme-new"])
        self.assertEqual(out["items"][0], d["items"][0])

    def test_failed_source_keeps_previous_entries(self):
        old = fetched("acme-old", "https://x.test/old", addedAt="2026-01-01", verifiedAt="2026-01-01")
        out = self.run_merge(data(old), [], ok=())
        self.assertEqual([i["id"] for i in out["items"]], ["acme-old"])

    def test_answering_source_replaces_its_entries_and_keeps_added_at(self):
        old = fetched("acme-a", "https://x.test/a", addedAt="2026-01-01", verifiedAt="2026-01-01")
        gone = fetched("acme-gone", "https://x.test/gone", addedAt="2026-01-01", verifiedAt="2026-01-01")
        out = self.run_merge(data(old, gone), [fetched("acme-a", "https://x.test/a")])
        self.assertEqual([i["id"] for i in out["items"]], ["acme-a"])
        self.assertEqual(out["items"][0]["addedAt"], "2026-01-01")
        self.assertEqual(out["items"][0]["verifiedAt"], g.today())

    def test_drops_entries_outside_the_vocabularies(self):
        out = self.run_merge(data(), [fetched("acme-bad", "https://x.test/b", categories=["CI/CD"]), fetched("acme-http", "http://x.test")])
        self.assertEqual(out["items"], [])

    def test_unpublished_price_stays_absent(self):
        src = {k: v for k, v in SOURCE.items() if k != "price"}
        self.assertNotIn("price", g.base_item(src, id="a"))
        self.assertIsNone(g.base_item(SOURCE, id="a")["price"])


class HelpersTest(unittest.TestCase):
    def test_item_id_does_not_repeat_the_provider(self):
        self.assertEqual(g.item_id("GitHub", "github-copilot"), "github-copilot")
        self.assertEqual(g.item_id("GitHub", "agentic-ai-developer"), "github-agentic-ai-developer")

    def test_title_rules_first_match_per_field(self):
        src = {"rules": [
            {"match": "agent", "categories": ["AI & Agents"]},
            {"match": "next\\.js", "categories": ["Frontend"]},
            {"match": "professional", "level": "Advanced"},
        ]}
        self.assertEqual(g.title_rules(src, "Agents with Next.js Professional"), {"categories": ["AI & Agents"], "level": "Advanced"})
        self.assertEqual(g.title_rules(src, "Build with Next.js"), {"categories": ["Frontend"]})
        self.assertEqual(g.title_rules(src, "Other"), {})

    def test_url_slug_keeps_ids_stable_across_renames(self):
        self.assertEqual(g.url_slug("https://vercel.com/academy/ai-sdk", "https://vercel.com/academy"), "ai-sdk")
        self.assertIsNone(g.url_slug("https://cursor.com/learn", "https://cursor.com/learn/"))

    def test_invalid_fetched_items_do_not_count(self):
        self.assertTrue(g.is_valid_fetched(fetched("acme-ok", "https://x.test/ok"), VOCAB))
        self.assertFalse(g.is_valid_fetched(fetched("acme-bad", "https://x.test/b", categories=["CI/CD"]), VOCAB))

    def test_clean_url_drops_tracking(self):
        self.assertEqual(g.clean_url("https://learn.microsoft.com/a/?WT.mc_id=api_CatalogApi"), "https://learn.microsoft.com/a/")

    def test_vocabularies_come_from_the_dashboard_contract(self):
        self.assertIn("AI & Agents", VOCAB["CATEGORIES"])
        self.assertEqual(VOCAB["LEVELS"], ["Entry", "Intermediate", "Advanced"])

    def test_current_data_passes_the_python_contract(self):
        d = g.read_json(g.DATA_PATH)
        for item in d["items"]:
            self.assertEqual(g.validate_item(item, VOCAB), [], item["id"])


GOOGLE_LIST = """
<a href="/learn/certification/agentic-architect">Agentic Architect</a>
<h3 class="x">Foundational certification</h3>
<a href="/certification/cloud-digital-leader" class="dS49Hc">Cloud Digital Leader</a>
<a href="/learn/certification/generative-ai-leader" class="dS49Hc">Generative AI Leader</a>
<h3 class="x">Professional certification</h3>
<a href="https://cloud.google.com/learn/certification/agentic-architect/" class="dS49Hc">Agentic Architect</a>
<a href="/certification/cloud-architect" class="dS49Hc">Cloud Architect</a>
<a href="/certification/machine-learning-engineer" class="dS49Hc">Machine Learning Engineer</a>
"""


def google_page(title, desc, fee="<b>Registration fee:</b> $200 (plus tax where applicable)"):
    return (
        f'<meta property="og:title" content="{title} &nbsp;|&nbsp; Learn &nbsp;|&nbsp; Google Cloud">'
        f'<meta name="description" content="{desc} Find out how to prepare for the exam.">'
        f"<li>{fee}</li>"
        '<a href="https://services.google.com/fh/files/misc/x_exam_guide_english.pdf">Exam guide</a>'
        '<a href="https://partner.skills.google/paths/9">Partners</a>'
        '<a href="https://www.skills.google/paths/4525?utm_source=cgc">Learning path</a>'
    )


class GoogleCloudTest(unittest.TestCase):
    SOURCE = {
        "id": "gc", "label": "Gc", "provider": "Google Cloud", "categories": ["AI & Agents"],
        "url": "https://cloud.google.com/learn/certification", "match": "agentic|generative ai|machine learning",
        "rules": [{"match": "architect", "role": "Architect"}, {"match": "leader", "role": "Business"}],
    }

    def fetch(self, url):
        if url == self.SOURCE["url"]:
            return GOOGLE_LIST
        pages = {
            "agentic-architect": google_page("Professional Agentic Architect Certification", "Designs agents &amp;amp; workflows."),
            "generative-ai-leader": google_page("Generative AI Leader", "Leads gen AI.", fee="<b>Registration fee:</b> $99"),
            "machine-learning-engineer": google_page("Professional ML Engineer Certification", "Builds ML.", fee=""),
        }
        return pages[url.rsplit("/", 1)[-1]]

    def test_picks_matching_certifications_with_the_section_level(self):
        items = g.fetch_google_cloud(self.SOURCE, fetch=self.fetch)
        by_id = {i["id"]: i for i in items}
        self.assertEqual(list(by_id), ["google-cloud-generative-ai-leader", "google-cloud-agentic-architect", "google-cloud-machine-learning-engineer"])
        aa = by_id["google-cloud-agentic-architect"]
        self.assertEqual((aa["title"], aa["level"], aa["role"]), ("Professional Agentic Architect", "Advanced", "Architect"))
        self.assertEqual(aa["description"], "Designs agents & workflows.")
        self.assertEqual(aa["url"], "https://cloud.google.com/learn/certification/agentic-architect")
        self.assertEqual(aa["price"], {"amount": 200, "currency": "USD"})
        self.assertEqual(aa["prepUrl"], "https://www.skills.google/paths/4525")
        self.assertTrue(aa["examGuideUrl"].endswith("_exam_guide_english.pdf"))
        self.assertEqual(by_id["google-cloud-generative-ai-leader"]["level"], "Entry")
        self.assertEqual(by_id["google-cloud-generative-ai-leader"]["price"]["amount"], 99)
        self.assertNotIn("price", by_id["google-cloud-machine-learning-engineer"])  # no fee on the page: "See price"
        for item in items:
            self.assertTrue(g.is_valid_fetched(item, VOCAB))

    def test_layout_change_fails_the_source(self):
        with self.assertRaises(RuntimeError):
            g.fetch_google_cloud(self.SOURCE, fetch=lambda url: "<html></html>")


class ClaudeAcademyTest(unittest.TestCase):
    SOURCE = {"id": "ca", "label": "Ca", "provider": "Anthropic", "categories": ["AI & Agents"],
              "url": "https://academy.claude.com/courses"}
    LIST = ('<a href="/courses/claude-101">x</a><a href="/courses/claude-101">again</a>'
            '<a href="/courses/claude-101/a-lesson">lesson</a><a href="/courses/paid">y</a>'
            '<a href="/courses/broken">z</a><a href="/courses/gone">d</a>')
    gone_status = 404

    @staticmethod
    def course(name, free):
        block = {"@type": "Course", "name": name, "description": "Learn &amp; build.", "isAccessibleForFree": free}
        return ('<script type="application/ld+json">{"@type":"BreadcrumbList"}</script>'
                f'<script type="application/ld+json">{json.dumps(block)}</script>')

    def fetch(self, url):
        if url.endswith("/gone"):
            raise HTTPError(url, self.gone_status, "x", {}, None)
        return {
            self.SOURCE["url"]: self.LIST,
            self.SOURCE["url"] + "/claude-101": self.course("Claude 101", True),
            self.SOURCE["url"] + "/paid": self.course("Paid", False),
            self.SOURCE["url"] + "/broken": '<script type="application/ld+json">{oops</script>',
        }[url]

    def test_reads_each_course_page_and_skips_broken_ones(self):
        items = g.fetch_claude_academy(self.SOURCE, fetch=self.fetch)
        self.assertEqual([i["id"] for i in items], ["anthropic-claude-101", "anthropic-paid"])
        self.assertEqual(items[0]["description"], "Learn & build.")
        self.assertIsNone(items[0]["price"])  # free
        self.assertNotIn("price", items[1])  # "See price"
        self.assertTrue(all(g.is_valid_fetched(i, VOCAB) for i in items))

    def test_temporary_page_failure_fails_the_source(self):
        self.gone_status = 503  # main() then keeps every previous entry
        with self.assertRaises(HTTPError):
            g.fetch_claude_academy(self.SOURCE, fetch=self.fetch)

    def test_layout_change_fails_the_source(self):
        with self.assertRaises(RuntimeError):
            g.fetch_claude_academy(self.SOURCE, fetch=lambda url: "<html></html>")


class MainRetentionTest(unittest.TestCase):
    """main() keeps a source's previous entries when a fetch shrinks, fails or is skipped."""

    def setUp(self):
        import tempfile
        self.dir = tempfile.mkdtemp()
        self.sources = os.path.join(self.dir, "sources.json")
        self.data = os.path.join(self.dir, "data.json")
        self.cache = os.path.join(self.dir, "cache.json")
        src = dict(SOURCE, type="fake", url="https://acme.test/")
        fc = dict(SOURCE, id="fc", label="Fc", type="firecrawl", url="https://acme.test/")
        with open(self.sources, "w") as f:
            json.dump({"providers": {"Acme": {}}, "sources": [src, fc]}, f)
        prev = [fetched(f"acme-{n}", f"https://acme.test/{n}") for n in range(10)]
        prev_fc = [dict(fetched("acme-fc", "https://acme.test/fc"), source="fc")]
        with open(self.data, "w") as f:
            json.dump(data(*prev, *prev_fc), f)
        self.fetchers = dict(g.FETCHERS)
        self.env = os.environ.pop("FIRECRAWL_API_KEY", None)

    def tearDown(self):
        g.FETCHERS.clear()
        g.FETCHERS.update(self.fetchers)
        if self.env is not None:
            os.environ["FIRECRAWL_API_KEY"] = self.env

    @staticmethod
    def read(path):
        with open(path, encoding="utf-8") as f:
            return json.load(f)

    def run_main(self, fetcher):
        g.FETCHERS["fake"] = fetcher
        g.main([], self.sources, self.data, self.cache)
        items = self.read(self.data)["items"]
        return {i["id"] for i in items if i["source"] == "src"}, {i["id"] for i in items if i["source"] == "fc"}

    def test_shrunk_fetch_keeps_previous_entries(self):
        src_ids, fc_ids = self.run_main(lambda s, k: [fetched("acme-0", "https://acme.test/0")])
        self.assertEqual(len(src_ids), 10)
        self.assertEqual(fc_ids, {"acme-fc"})  # firecrawl skipped without a key
        self.assertEqual(self.read(self.cache)["ok"], [])

    def test_raising_fetcher_keeps_previous_entries(self):
        def boom(s, k):
            raise RuntimeError("HTTP 402")
        src_ids, _ = self.run_main(boom)
        self.assertEqual(len(src_ids), 10)

    def test_renamed_source_drops_its_old_label(self):
        config, d = self.read(self.sources), self.read(self.data)
        config["sources"][0]["replacesLabel"] = "Old Src"
        d["sources"] = ["Hand-written", "Old Src"]
        for path, obj in ((self.sources, config), (self.data, d)):
            with open(path, "w") as f:
                json.dump(obj, f)
        self.run_main(lambda s, k: [])
        self.assertEqual(self.read(self.data)["sources"], ["Fc", "Hand-written", "Src"])

    def test_full_fetch_replaces_entries(self):
        new = [fetched(f"acme-new-{n}", f"https://acme.test/new-{n}") for n in range(8)]
        src_ids, _ = self.run_main(lambda s, k: new)
        self.assertEqual(src_ids, {i["id"] for i in new})


if __name__ == "__main__":
    unittest.main()
