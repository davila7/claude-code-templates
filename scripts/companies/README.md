# Company pages

One manifest per company (`{slug}.json`), read by `scripts/companies.py`, which writes
`dashboard/public/companies.json` and `dashboard/public/companies/{slug}.json` during
`generate_components_json.py`. The site builds `/companies/` and `/companies/{slug}/` from them.

- **Official** components are computed, never listed by hand: an external `source.json` repo in one of
  `github`, an `author` in `authors`, an MCP package under one of `npmScopes`, an MCP endpoint on one of
  `mcpHosts`, or an `upstream` entry (`path` glob + `evidence`: the company's own repo the component
  comes from; check it before adding).
- **Community** components join only through `include` globs (`{type}/{path without .md/.json}`).
  `python scripts/companies.py suggest SLUG` prints name matches to review; nothing joins by name on its own.
- A company is listed with at least 5 components, 1 official and 1,000 installs (`MIN_*` in companies.py).
- `relationship`: `sponsor` or `oss-program` when the company sponsors or supports aitmpl; the page says so.
  Nothing in a manifest changes order: official first, then installs.
- Logos: `dashboard/public/companies/logos/{slug}.svg|png`. SVGs come from Simple Icons (CC0) or the
  company's own site, with `fill="currentColor"` so they follow the theme; never hotlinked.

`python scripts/companies.py check` validates every manifest and prints who is listed.

## Listing below the bar

`listedBy` (a string: who decided and when) lists a company that misses the bar, if it has at least one component. It changes nothing else: membership still comes from provenance and `include`, order from installs. First use: Firecrawl (Daniel, 2026-11-30).
