# aitmpl MCP server

Remote MCP server for the [aitmpl.com](https://www.aitmpl.com) catalog of Claude Code components.
Endpoint: **`https://mcp.aitmpl.com/mcp`** (Streamable HTTP, no sign-in, read-only).

```bash
claude mcp add --transport http aitmpl https://mcp.aitmpl.com/mcp
```

In claude.ai or Claude Desktop: Settings > Connectors > Add custom connector, URL `https://mcp.aitmpl.com/mcp`.

## Tools

All four are read-only (`readOnlyHint: true`), declare `title`, `inputSchema` and `outputSchema`, and return `structuredContent`.

| Tool | What it returns |
| --- | --- |
| `search_components` | Components matching a text query (optional `type`, `category`, `limit` ≤ 25): id, description, page, install command, whether it runs code, SkillSpector scan |
| `get_component` | One component by id: full content (cut at 12,000 characters), files, what it writes, license, upstream pin, scan and top findings |
| `get_install_command` | One `npx claude-code-templates@latest … --yes` command for up to 20 ids, what each writes, and the `/plugin` pair for plugins |
| `list_categories` | Types and categories with counts |

**The server installs nothing.** A remote server cannot write to the user's machine: Claude runs the
returned command in a terminal (Claude Code), or the user copies it (claude.ai, Desktop, other clients
without a shell). The CLI then tracks the install like any other, with the agent signal (CLI ≥ 1.32).

**Ranking:** text match only, then id, the same scoring as the CLI's `--search`. With no match for every word, it falls back to the components matching the most words (`match: "partial"`)
(`cli-tool/src/catalog-lookup.js`). Downloads and sponsored placements never change the order, and the
server does not read any ads data.

## Narrowing a search (form elicitation)

`search_components` can ask the user for a type and/or category before answering (`src/narrow.ts`). It asks
only when all of these hold: the request is on protocol revision 2026-07-28 and its client capabilities
declare form elicitation (`elicitation.form`, or a bare `elicitation: {}`); `type` or `category` was left out;
the search matches more components than `limit`; and the matches span more than one value of a missing
field. The form lists those values with their match counts (at most 15 categories, most matches first).

The worker is stateless, so it uses the 2026-07-28 multi-round-trip flow: the tool returns
`inputRequired({ inputRequests: { narrow_search: inputRequired.elicit(...) } })`, the client shows the form
and retries the same `tools/call` with `inputResponses`. A retry carries the `narrow_search` key, so the
server never asks twice. The answer only adds filters; the order stays text match, then id. Decline, cancel,
an empty or invalid answer all search as asked. The push-style `elicitInput` is not used: on 2026-07-28 it
throws, and `createMcpHandler`'s legacy lane refuses server-to-client requests. Clients on 2025-11-25 and
older, or without form elicitation, get the results directly, exactly as before. The smoke test covers
each case. Note the SDK answers `-32021` if a handler returns an input request the client did not declare,
which is why `canElicitForm` checks first.

## Skills (Skills over MCP)

Clients on protocol revision 2026-07-28 also get two skills through the MCP Skills extension
(`io.modelcontextprotocol/skills`). In Claude Code 2.1.331 or later (interactive terminal, VS Code,
Desktop local sessions) `/mcp` shows `2 skills` and `/skills` lists:

| Skill | What it does |
| --- | --- |
| `aitmpl:component-review` | Reviews a Claude Code component before sharing it (supporting file: `references/checklist.md`) |
| `aitmpl:skill-over-mcp` | Shows how to build an MCP server that serves skills (supporting file: `references/server.md`) |

The skills are the Markdown files in `skills/`, bundled as text by wrangler (`[[rules]] type = "Text"`)
and loaded once in `src/skills.ts` with `SkillsExtension.load(memorySkillFiles(...), { strict: true })`
(`@modelcontextprotocol/server/ext/skills`), which computes each file's sha256 digest and checks every
`SKILL.md`. `createServer` calls `attach(server)`. Older clients connect as before and see only the tools.
The catalog entry's `mcpSkills` key (`cli-tool/components/mcps/devtools/aitmpl.json`) lists them for the
component page, and its `mcpTools` key lists the four tools: keep both in sync with `skills/` and `src/server.ts`. MCP skills do not load in `claude -p`, the
Agent SDK or cloud sessions, nor in a `claude` started from a shell with Claude Desktop's
`CLAUDE_CODE_ENTRYPOINT`.

## Events (MCP Events, poll only)

Clients on protocol revision 2026-07-28 that implement the MCP Events extension
(`io.modelcontextprotocol/events`, SEP-3415) can poll two event types for the ids they pass in `arguments.ids`:
`component.updated` (the component's `contentHash` moved) and `component.removed` (the id left the catalog).
`src/events.ts` registers `events/list` and `events/poll` by hand (SDK 2.4.0 has no events helper; it lives on the
TS SDK branch `feature/ext-events-sep-3415`) and declares the extension. Each poll is answered from
`https://www.aitmpl.com/api/v1/changes.json`, which `scripts/catalog_api_v1.py` writes by diffing each new catalog
against the previous one. The cursor (`seq:<n>`) is a position in that feed, so the worker keeps no state per
client. Push and webhook are not offered: webhook requires an authenticated principal and this server has no sign-in.
The catalog entry's `mcpEvents` key lists both events: keep it in sync with `EVENT_TYPES`.

## Server Card (pre-connection discovery)

The worker publishes an [MCP Server Card](https://modelcontextprotocol.io/seps/2127-mcp-server-cards)
(SEP-2127, extension `io.modelcontextprotocol/server-card`) at **`https://mcp.aitmpl.com/mcp/server-card`**
(`application/mcp-server-card+json`), and an AI Catalog that lists it at
`https://mcp.aitmpl.com/.well-known/ai-catalog.json`. The same catalog is a static file on
www.aitmpl.com (`dashboard/public/.well-known/ai-catalog.json`), for discovery from the `aitmpl.com` domain.

The card (`src/server-card.ts`) carries identity and transport only: name `com.aitmpl/aitmpl`, version,
title, website, icons, repository and the `/mcp` remote with the protocol revisions it answers. Tools and
skills are not in it, because the spec leaves primitives to `tools/list` and `skills/list`; the catalog
entry's `mcpTools`/`mcpSkills` keys cover the component page. Title, version, website and icons come from
`SERVER_INFO` in `src/server.ts`, the same object the SDK reports in `server/discover`, so they cannot drift.
URLs are built from `ALLOWED_HOSTNAMES`, never from a foreign `Host`. Responses send the CORS, `Cache-Control:
public, max-age=3600` and `ETag` headers the spec asks for and answer `If-None-Match` with 304.
`test/server-card.test.ts` validates the card against the extension's `schema.json` (vendored in
`test/fixtures/`, commit `28db12c`); the smoke test checks it against the live connection.

## Data

Only what www.aitmpl.com already publishes: `/api/v1/version.json` and `/api/v1/catalog.json`
(Catalog API v1), `/components/plugins.json` (plugins are not in v1 yet) and
`/component-content/…` for `get_component`. The catalog is kept in the isolate and re-checked
against `version.json` at most once a minute; fetches go through the Cloudflare cache (300 s).
Retired templates are not in v1, so they never appear.

## Develop

```bash
npm ci
npm test                 # unit tests (vitest)
npm run type-check
npx wrangler dev         # http://localhost:8787/mcp
npm run smoke            # end-to-end with the official MCP client against localhost
node test/smoke.mjs https://mcp.aitmpl.com/mcp   # same checks against production
npx @modelcontextprotocol/inspector             # manual testing
```

Built on Cloudflare's stateless `createMcpHandler` (`agents/mcp/server`) with MCP SDK v2
(`@modelcontextprotocol/server`); `agents` pins the exact SDK version it needs, so bump them together.
`ALLOWED_HOSTNAMES` (in `wrangler.toml`) is the Host/Origin allowlist against DNS rebinding;
a browser Origin outside it gets 403.

## Deploy

No GitHub Action deploys this worker. From this folder:

```bash
npx wrangler deploy
node test/smoke.mjs https://mcp.aitmpl.com/mcp
```

`mcp.aitmpl.com` is a Workers Custom Domain on the `aitmpl.com` zone (`routes` in `wrangler.toml`).
Logs: Workers observability (`npx wrangler tail aitmpl-mcp`). No secrets.

## MCP Registry

`server.json` is the listing on the official registry (`com.aitmpl/aitmpl`). Published versions are immutable, so publish after deploying a new `SERVER_VERSION` and bump `version` here to match (a test compares it with the Server Card).

The `com.aitmpl` namespace uses DNS authentication: a TXT record on the apex of `aitmpl.com` with the public half of a new Ed25519 key, needed only while publishing.

```bash
openssl genpkey -algorithm Ed25519 -out key.pem
echo "v=MCPv1; k=ed25519; p=$(openssl pkey -in key.pem -pubout -outform DER | tail -c 32 | base64)"   # TXT value
```

Add the TXT record and wait until `dig +short TXT aitmpl.com` shows it. Then log in and publish as one command, so a failed login never publishes with a session saved earlier:

```bash
mcp-publisher logout
MCP_PRIVATE_KEY="$(openssl pkey -in key.pem -noout -text | sed -n '/priv:/,/pub:/p' | sed '1d;$d' | tr -d ' :\n')" mcp-publisher login dns --domain aitmpl.com &&
  mcp-publisher publish
```

## Privacy

The server stores nothing. Tool arguments (search words, component ids) are used to answer the call
and are not logged or kept; Cloudflare processes request metadata to serve and protect the endpoint.
Policy: https://www.aitmpl.com/privacy#mcp-server
