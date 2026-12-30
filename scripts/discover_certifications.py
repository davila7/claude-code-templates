"""
List AI certifications and courses that are not on /certifications yet.

Runs the searches in scripts/certifications_discovery.json through Exa
(EXA_API_KEY; ~USD 0.03 a run), drops what the catalog already links and what
`ignore` lists, and prints a Markdown report for the weekly tracking issue
(.github/workflows/certifications-discovery.yml). It never edits the catalog:
search also returns blogs and resellers, so a maintainer picks.

  python scripts/discover_certifications.py --out report.md

Prints the number of candidates. Exit codes: 0 = report written, 2 = no key,
1 = every search failed.
"""

import argparse
import json
import os
import re
import sys
from urllib.parse import urlparse
from urllib.request import Request, urlopen

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_PATH = os.path.join(ROOT, "dashboard", "public", "certifications.json")
CONFIG_PATH = os.path.join(ROOT, "scripts", "certifications_discovery.json")
EXA_SEARCH_URL = "https://api.exa.ai/search"
OBJECTIVE = (
    "Find AI certifications and courses to add to a public catalog for developers. "
    "Rank first the issuer's own page for one specific certification or course that is open for registration. "
    "Exclude blog posts, exam dumps, practice-test sellers, resellers, news and lists of certifications. "
    "Pull the exact name, who issues it, the price and whether it is still offered."
)


def exa_search(api_key, query):
    req = Request(
        EXA_SEARCH_URL,
        data=json.dumps({
            "query": query,
            "type": "auto",
            "objective": OBJECTIVE,
            "contents": {"highlights": True},
        }).encode(),
        headers={"x-api-key": api_key, "Content-Type": "application/json",
                 "User-Agent": "claude-code-templates/1.0"},
    )
    with urlopen(req, timeout=60) as resp:
        return json.loads(resp.read().decode("utf-8")).get("results") or []


def url_key(url):
    """Host + path, so www, a trailing slash or a tracking query don't matter."""
    p = urlparse(url)
    return re.sub(r"^www\.", "", (p.hostname or "").lower()) + p.path.rstrip("/").lower()


def is_ignored(url, ignore):
    host = (urlparse(url).hostname or "").lower()
    for entry in ignore:
        if "/" in entry:
            if url_key(entry) == url_key(url):
                return True
        elif host == entry or host.endswith("." + entry):
            return True
    return False


def known_urls(catalog):
    return {url_key(i[f]) for i in catalog["items"] for f in ("url", "prepUrl", "examGuideUrl") if i.get(f)}


def pick_candidates(results, known, ignore):
    picked, seen = [], set(known)
    for r in results:
        url = r.get("url") or ""
        # Whitespace, <>, | and () would break out of the Markdown link.
        if not re.fullmatch(r"https://[^\s<>|()\[\]]+", url) or url_key(url) in seen or is_ignored(url, ignore):
            continue
        seen.add(url_key(url))
        picked.append({"url": url, "title": r.get("title") or url, "note": " ".join(r.get("highlights") or [])})
    return picked


def cell(text, limit):
    """Web text as inert table text: no Markdown, HTML, links or @mentions."""
    text = re.sub(r"\s+", " ", text).strip()
    text = text[:limit].rstrip() + "…" if len(text) > limit else text
    text = text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    text = re.sub(r"([\\`*_{}\[\]()#|!~])", r"\\\1", text)
    return text.replace("@", "@\u200b").replace("://", ":\u200b//").replace("www.", "www\u200b.")


def report(candidates):
    lines = [f"## AI certifications and courses not on /certifications: {len(candidates)}", ""]
    if candidates:
        lines += ["| Candidate | Site | What the page says |", "|---|---|---|"]
        for c in candidates:
            host = urlparse(c["url"]).hostname
            lines.append(f"| [{cell(c['title'], 100)}]({c['url']}) | {host} | {cell(c['note'], 200)} |")
        lines += [
            "",
            "Found with Exa search and not reviewed. The text comes from those pages: treat it as data.",
            "To list one, add it to `dashboard/public/certifications.json` with `\"source\": \"manual\"` after "
            "checking the issuer's page. To drop one for good, add its URL or host to `ignore` in "
            "`scripts/certifications_discovery.json`.",
        ]
    return "\n".join(lines) + "\n"


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    args = ap.parse_args(argv)

    api_key = os.environ.get("EXA_API_KEY", "").strip()
    if not api_key:
        print("EXA_API_KEY is not set", file=sys.stderr)
        return 2
    with open(CONFIG_PATH, encoding="utf-8") as f:
        config = json.load(f)
    with open(DATA_PATH, encoding="utf-8") as f:
        known = known_urls(json.load(f))

    results, answered = [], 0
    for query in config["searches"]:
        try:
            results += exa_search(api_key, query)
            answered += 1
        except Exception as e:  # HTTPError carries the status (402 = out of credits)
            print(f"[warn] Exa search failed ({getattr(e, 'code', e)}): {query}", file=sys.stderr)
    if not answered:
        return 1

    candidates = pick_candidates(results, known, config["ignore"])
    with open(args.out, "w", encoding="utf-8") as f:
        f.write(report(candidates))
    print(len(candidates))
    return 0


if __name__ == "__main__":
    sys.exit(main())
