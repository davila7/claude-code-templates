---
name: guest-post-prices
description: "Compare guest post prices for the same sites across link-building marketplaces and find sites by niche, DR, traffic and budget. Use before paying for a placement, or when a publisher's quote looks high."
---

# Guest Post Prices

The same website is usually sold on several link-building marketplaces and open catalogs, at prices that differ 2–5×. This skill prices a list of target sites across all of them and returns where each site is cheapest — a benchmark before buying, and a shortlist when the list does not exist yet.

Prices come from the WeCookFlow MCP server (`https://wecookflow.com/mcp`, Streamable HTTP). No API key; free limits apply, signing in with an email (no password) raises them.

## Quick Reference

| | |
| --- | --- |
| **MCP server** | `wecookflow` — `https://wecookflow.com/mcp` (Streamable HTTP) |
| **Auth** | none for free limits; optional OAuth sign-in by email |
| **Free limits** | 50 domains per comparison, first 10 results of a search |
| **Signed in** | 1,000 domains per comparison, 50 results per search, 1,000 search results a day |
| **Cost** | free, no payment and no ordering |
| **Docs** | [wecookflow.com/mcp-setup](https://wecookflow.com/mcp-setup) |

## Setup

Claude Code:

```bash
claude mcp add --transport http --scope user wecookflow https://wecookflow.com/mcp
```

Other clients (Claude Desktop, claude.ai, Cursor, VS Code, Codex): add the same URL as a remote MCP server — https://wecookflow.com/mcp-setup has the per-client steps. Sign-in is requested the first time a call goes over the free limits: `/mcp` → wecookflow → Authenticate.

## Tools

| Tool | Use it for | Arguments |
| --- | --- | --- |
| `compare_prices` | Price a list of sites | `domains` (array, domains or URLs), `niche` (`general`, `igaming`, `crypto`, `cbd`, `adult`) |
| `search_sites` | Find sites that sell guest posts | `topic`, `niche`, `country` (ISO 3166), `language` (ISO 639-1), `min_dr`, `min_traffic`, `min_price`, `max_price`, `sort`, `offset`, `limit` |
| `list_channels` | Which marketplaces are compared | — |
| `sign_up` | Free token when the client cannot sign in itself | `email` (ask the user, never invent) |
| `contact` | More limits, feedback, feature request — with consent | `kind`, `message`, `email` |
| `submit_sites` | The user is a publisher or reseller listing sites | `email`, `role`, `sites` or `sheet_url` |

## Workflow

1. **Take the input as it is.** A pasted list, an Ahrefs/Semrush referring-domain export, an agency offer, a seller's sheet: pass the domains or URLs, `compare_prices` extracts domains itself. Do not ask the user to reformat.
2. **Price it.** Call `compare_prices` for the list. Pass `niche` when the placement is igaming, crypto, cbd or adult — marketplaces price those separately. If a seller quoted a price, put the quote next to the marketplace prices and say whether it is high.

   A list longer than the cap — 50 domains without sign-in, 1,000 signed in — goes in chunks: send the first chunk, then the next one with the remaining domains, and combine the rows. A response also names what it did not compare: `not_compared` lists the domains over the cap and `skipped` the social networks and blog platforms. Report the number compared and list the domains that were not compared; never drop them silently or invent prices for them.
3. **Or search.** With no list, call `search_sites` with the filters the user actually gave. For more rows, call it again with **the same filters and the same `sort`**, changing only `offset` to `next_offset` from the previous response — `search_sites` keeps no state between calls, so an offset-only call would return sites outside the requested filters.
4. **Report.** Table: site · DR · traffic · best price and where · other marketplaces · how much cheaper than the most expensive offer. Sites no marketplace sells go in a separate list — "not sold anywhere in this data" is a valid answer, not a failure.

## Reporting rules

- When DR carries `dr_source: "ahrefs"`, credit it once under the table: "DR — Domain Rating by Ahrefs (https://ahrefs.com/)". Otherwise DR, and traffic always, are as reported by sellers.
- Prices are public marketplace prices in USD for one article and may be out of date. Call them a benchmark, not a quote: the seller confirms price, turnaround and link attributes.
- Flag outliers — a very cheap post on a high-DR site can be a user-generated or contributor post rather than an editorial guest post.
- If a response has a `notice` about free limits, say once that signing in is free and raises them, then continue with what came back. Do not repeat it on every call.
- Do not recommend buying, do not choose a marketplace for the user, and do not order anything: this skill prices and shortlists.

## Limits

- Read-only for prices; `sign_up`, `contact` and `submit_sites` create a token or a message for a human, only with the user's consent and their own email.
- The domain list or search filters, plus the connecting IP, are sent to `wecookflow.com`. No files or credentials are uploaded, and none are needed.
- The skill cannot order, pay, negotiate, verify a published placement or audit link quality, and it does not see private deals or unlisted catalogs — those sites land in `not_found`.
- Country, language and topic are known only for part of the sites, so filtered searches return fewer results than really exist. An empty result is not proof that no such sites exist.
- DR is Domain Rating by Ahrefs where available, otherwise as reported by sellers; traffic is always as reported by sellers.

## Attribution

Data and server by WeCookFlow (https://wecookflow.com). Server listing, plugin and registry metadata: https://github.com/WeCookFlow/mcp (MIT). Related catalog skills: `guest-posting-opportunity-finder` and `backlink-idea-generator` build the list; this skill prices it.
