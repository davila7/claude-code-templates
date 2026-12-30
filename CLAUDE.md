# CLAUDE.md

This file provides guidance to Claude Code when working with this repository.

## Project Overview

Node.js CLI tool (`cli-tool/`) for managing Claude Code components (agents, commands, MCPs, hooks, settings) with a static website for browsing and installing components. The dashboard and its API routes are deployed on Cloudflare Pages, with supporting cron and monitoring tasks running as Cloudflare Workers.

`cli-rust/` (Rust port of the install core) is **in the backlog**: do not plan, change, test parity with or mention it unless Daniel resumes it.

## GitHub Identity: the Owner Is @davila7

The maintainer's GitHub account is **`@davila7`** (repo `davila7/claude-code-templates`). `danipower` is only the local macOS username (`$USER`, `/Users/danipower/...`), and `Dani` is only the git author name: neither is a GitHub handle, and `@danipower` may belong to a stranger who would be notified. Use `@davila7` everywhere a GitHub identity goes: `CODEOWNERS`, `@`-mentions, PR/issue assignees and reviewers, `gh` arguments, `github.com/davila7/...` URLs, `author`/`repository` fields. Never derive a handle from the machine (`whoami`, home directory, git config); if in doubt, `gh api user --jq .login` returns the real one. `git grep -i danipower` should match nothing outside local paths.

## Essential Commands

```bash
# Development
npm install                    # Install dependencies
npm test                       # Run tests
npm version X.Y.Z --ignore-scripts=false  # Sync, commit, and tag all package versions
npm run version:set -- X.Y.Z   # Sync versions without creating a commit or tag
npm publish --ignore-scripts=false  # Publish and run the trusted prepublish guard

# Component catalog
python scripts/generate_components_json.py                   # Update docs/components.json (pulls download counts from Supabase: minutes)
python scripts/generate_components_json.py --skip-downloads  # Same, keeping the counts already in the catalog: seconds

# Dashboard + API (Astro on Cloudflare Pages)
cd dashboard && npm test && npm run build                          # Unit tests + build (dashboard-ci.yml runs both on PRs)
cd dashboard && npx wrangler pages deploy dist --project-name=aitmpl-dashboard  # Manual deploy (what deploy.yml runs)
```

> Deploys to production happen automatically via GitHub Actions on push to `main`
> (changes in `dashboard/**`). Manual deploy uses `wrangler pages deploy`. Nothing runs on Vercel any more: the aitmpl.com domains were removed from the old Vercel project on 2026-11-16.

## Security Guidelines

### ⛔ CRITICAL: NEVER Hardcode Secrets or IDs

**NEVER write API keys, tokens, passwords, project IDs, org IDs, or any identifier in code.** This includes Cloudflare account/project IDs, Supabase URLs, Discord IDs, database connection strings, and any other infrastructure identifier. ALL must go in `.env` (or Cloudflare secrets via `wrangler secret put`).

```javascript
// ❌ WRONG
const API_KEY = "AIzaSy...";

// ✅ CORRECT
const API_KEY = process.env.GOOGLE_API_KEY;
```

**When creating scripts with API keys:**
1. Use `process.env` (Node.js) or `os.environ.get()` (Python)
2. Load from `.env` file using `dotenv`
3. Add variable to `.env.example` with placeholder
4. Verify `.env` is in `.gitignore`

**If you accidentally commit a secret:**
1. Revoke the key IMMEDIATELY
2. Generate new key
3. Update `.env`
4. Old key is compromised forever (git history)

## Component System

### Component Types

**Agents** (400+) - AI specialists for development tasks
**Commands** (280+) - Custom slash commands for workflows
**MCPs** (100+) - External service integrations
**Settings** (75+) - Claude Code configuration files
**Hooks** (60+) - Automation triggers
**Loops** (18+) - Autonomous agentic workflows (goal + interval + stop condition) that reference other components
**Mods** (50+) - Claude Mods: plugins whose behaviour lives in a function-hooks module (`register(on, options)` hooking engine events as `($, e, next)` middleware). Anthropic's reference is [anthropics/claude-code/mods](https://github.com/anthropics/claude-code/tree/main/mods) (three built-in mods + `mods/types/claude-code.d.ts`); discussion in [anthropics/claude-code#91870](https://github.com/anthropics/claude-code/issues/91870). Mods are official and on by default in Claude Code >= 2.1.287 ([docs](https://code.claude.com/docs/en/plugins/mods/overview)); 2.1.287+ ignores `CLAUDE_CODE_ENABLE_FUNCTION_HOOKS`, builds 2.1.259–2.1.286 still need it set to `1`; the `$` API may change between releases. Each mod is a complete plugin directory in Anthropic's `mods/` layout: `cli-tool/components/mods/{category}/{name}/` with `.claude-plugin/plugin.json` (name, description, `userConfig` — options are read from user/managed settings `pluginConfigs[name].options`, never project settings), `hooks/hooks.json` (`modules`), any number of hooks-modules under `hooks/` (relative imports allowed), optional `commands/*.md` (slash commands the plugin ships; a `skill.prompt` hook may rewrite their prompt at run time), `types/`, `tests/`, and a `README.md` the site shows. The generator uses README.md as content and ships every text file in the per-component content file (`files`), so the site explorer and the send-to-repo flow have the whole plugin. `--mod` (alias `--function-hook`) downloads the directory recursively (like a skill) and writes it verbatim to `.claude/skills/{name}/`, which Claude Code auto-loads as `{name}@skills-dir` — **only in a trusted project** (see "Debugging a mod that seems silent" below). Third-party mods are vendored as-is with LICENSE + attribution (e.g. `games/cc-arcade`). **Every module must typecheck against `cli-tool/components/mods/types/claude-code.d.ts`** (`cd cli-tool/components/mods && npx -y -p typescript@5 tsc -p tsconfig.json`; CI runs it in `mods-typecheck.yml`). Rules from the engine: import types only from `'claude-code'`, spell `$` as `$.noun.event(...)` at the call site (never pass `$` to a helper), treat `e` as frozen, deny with `{ deny }` without calling `next` (returning `{}` is fail-open). When Anthropic bumps the API (a mod needs something the d.ts lacks), regenerate the d.ts on a current Claude Code and re-run tsc. `/plugin-types` was removed in 2.1.337: the declarations now ship inside the built-in `plugin-authoring` skill, so ask an interactive `claude` session (not the cloud container, which is not signed in) to write the mod API declarations (`claude-code.d.ts`) to a folder and copy that file over `types/` (the header's first line names the writing version; currently 2.1.337, 2026-12-04, which added picture cards (`Button` holding `Box`/`Image`), `overflowY="scroll"` and `Progress`; 2.1.278 added `prompt.attachment` — the per-attachment hook `jev-skill-suggestion` uses to withhold the `skill_listing` system-reminder — and 2.1.283 changed `$.model.complete` from a string and `$.model.fork` from `result | null` to `{ isAnswered, text, usage } | { isAnswered: false, reason }`). Note `/context`'s "Skills" row is estimated from the roster and does not reflect that hook; a mod can ship `commands/*.md` and rewrite their prompt in `skill.prompt` (that is how `/jev-skill-suggestion:setup` hides every skill as `user-invocable-only` while the mod injects the chosen `SKILL.md` itself). Typechecking against the d.ts does not prove an older engine draws a mod: Claude Code 2.1.287 skips the whole `ui.render` of a Button with Text children instead of a `label` string, and the Claude Desktop app may run an older bundled build than your terminal: `ultra-config` drew in a 2.1.301 terminal and stayed empty in Desktop with exactly that skip. Test a pane on the oldest supported engine too: `npm i @anthropic-ai/claude-code@2.1.287` in a scratch folder, then run its `claude plugin test {category}/{name}` from `cli-tool/components/mods`. The early-access banner and Beta badge were removed 2026-10-04 (mods are official). Old URLs (`/function-hooks`, `/component/function-hook/*`) redirect via `dashboard/public/_redirects`.
**Templates** (14) - **Retired: do not fix, extend or link them.** Old language/framework project setups (`cli-tool/templates/`, `--template`). Nobody installs them (0 downloads) and they are out of the sitemap, the lists and Catalog API v1; the generator still lists them and their `/component/templates/*` pages still exist, but they are not maintained
**Skills** (890+) - `SKILL.md` directories under `cli-tool/components/skills/{category}/{name}/` (`--skill`); scanned by SkillSpector (see below)
**Plugins** (1) - Whole Claude Code plugins (skills, agents, commands, hooks, MCP/LSP servers… in one package) pinned from their authors' repos: `cli-tool/components/plugins/{category}/{name}/source.json` only. Claude Code installs them from our `aitmpl` marketplace (`--plugin`); nothing is copied into `.claude/`. See "Plugins (the aitmpl marketplace)" below
**ADE plugins** (10) - Plugins for agentic development environments, not for Claude Code: today only [Rex](https://www.superlogical.com/rex) blocks in Lua (`cli-tool/components/ade/rex/{name}/`: `plugin.json` + `init.lua` + `README.md`), installed with `--ade rex/{name}` (`cli-tool/src/ade-install.js`, writes the folder to Rex's config dir, one guarded `rex.plugin{...}` line and an `aitmpl_open_<module>` palette action ("Open <Name>") to `init.lua`, reloads with the newest `rex` found after checking the running server's version, and opens the block when run inside a Rex terminal (`REX_BLOCK`); it never restarts the server). Needs Rex Server 1.1 (preview until it ships: no npm release of `--ade` changes before then). See "ADE plugins (Rex)" below
**Sandbox** (11) - Launchers that run Claude Code in E2B, Cloudflare or Docker sandboxes (`cli-tool/components/sandbox/`). Reference only since CLI 1.31.0: `--sandbox` was removed (it is no longer in the npm package), and the catalog's sandbox entries are its loose files (README, package.json), not installable components. Its replacement is `--try` (`cli-tool/src/managed-agents-try.js`, docs `docs-site/guides/try-in-the-cloud.mdx`): runs an agent, skills and/or a command in a Claude Managed Agents cloud session billed to the user's Console org (`ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` or `ant auth login`), limited networking, `--budget` (USD 1 default), outputs downloaded to `cct-run-<id>/`, never a local fallback. Never call it "Claude Code" in its UI (Managed Agents branding rules: "Claude Agent")

Current per-type counts: `dashboard/public/counts.json`.

#### Debugging a mod that seems silent (verified 2026-09-19 on Claude Code 2.1.278)

A mod that "produces no output" has, in order of likelihood, these causes — none of which is the mod's code. Check them before touching the module:

1. **The project is not trusted.** Claude Code adopts a plugin from a project's `.claude/skills/{name}/` only when `~/.claude.json` has `projects[<path>].hasTrustDialogAccepted: true`; an untrusted folder's `.claude/` is repository content and is not read at all (`plugin.scope==="project"` candidates are dropped and re-discovered "post-trust"). `claude -p` never shows the trust prompt, so a headless run in a fresh folder never loads a project mod. Fix: open `claude` interactively in the folder and accept the prompt, or pass `--plugin-dir .claude/skills/{name}` (explicit, loads as `{name}@inline`). `~/.claude/skills/{name}/` (user-level) always loads.
2. **You are looking in the wrong place.** `$.ui.log` appends a dim transcript line and writes to the debug log; `$.ui.status` pins a line under the prompt. In `claude -p` / the SDK there is no transcript and no status row: the lines are only in `~/.claude/debug/<session-id>.txt` (`.txt`, not `.log`; `latest` symlinks the newest) and reach an SDK host as `ui_log`. The header, statusline and effort box show the *session's* settings and never move: a mod rewrites `model`/`effort` per *request*. The other observable is `"effort":"…"` in the transcript JSONL under `~/.claude/projects/<slug>/`.
3. **Options under the wrong key.** `pluginConfigs` is keyed by the plugin's full id: `"{name}@skills-dir"` when auto-loaded, `"{name}"` with `--plugin-dir`. Under the wrong key every option is its default and the debug log says `plugin {name}: no pluginConfigs["{name}@skills-dir"].options in user, --settings or managed settings`.
4. **Function hooks off.** On Claude Code < 2.1.287 with `CLAUDE_CODE_ENABLE_FUNCTION_HOOKS` unset/`0` the debug log says `installed plugins' hooks modules not loaded: rollout flag (tengu_plugin_hooks_modules) is off`. Built-in mods (`agents-md@builtin`) load regardless, so their presence proves nothing about ours.

The lines that settle each question in `claude --debug`: `Found N plugins`, `Read hooks.json for plugin {name}`, `hooks module {name}@skills-dir loaded (worker, environment N, tier user); events: …`, then `hooks module {name}@… <event> settled in Xms`. Positive control: `pacman@skills-dir` loads from `.claude/skills/` in the trusted `claude-code-templates` checkout. Anthropic documents only `claude --plugin-dir mods/<name>` for its reference mods; the `.claude/skills` auto-load is Claude Code 2.1.157+ (CHANGELOG: "Plugins in `.claude/skills` directories are now automatically loaded").

### Installation Patterns

```bash
# Single component
npx claude-code-templates@latest --agent frontend-developer
npx claude-code-templates@latest --command setup-testing
npx claude-code-templates@latest --hook automation/simple-notifications
npx claude-code-templates@latest --loop engineering/docs-sweep-loop  # also installs the loop's referenced components
npx claude-code-templates@latest --mod security/secret-redactor          # Claude Mod: plugin at .claude/skills/secret-redactor/
npx claude-code-templates@latest --plugin productivity/champion-kit      # Claude Code plugin via the aitmpl marketplace; --scope project (default) | user | local

# Batch installation
npx claude-code-templates@latest --agent security-auditor --command security-audit --setting read-only-mode

# No arguments: catalog browser (cli-tool/src/catalog-browser.js, reads /api/v1; since 1.31.0)
npx claude-code-templates@latest
```

Test CLI flows from the packed tarball (`npm pack`), not the checkout: npm is built from the **root** `package.json` `files`, so the published CLI can differ from the repo.

### Component Development

#### Adding New Components

**CRITICAL: Use the component-reviewer agent for ALL component changes**

When adding or modifying components, you MUST use the `component-reviewer` subagent to validate the component before committing:

```
Use the component-reviewer agent to review [component-path]
```

**Component Creation Workflow:**

1. Create component file in `cli-tool/components/{type}/{category}/{name}.md`
2. Use descriptive hyphenated names (kebab-case)
3. Include clear descriptions and usage examples
4. **REVIEW with component-reviewer agent** (validates format, security, naming)
5. Fix any issues identified by the reviewer
6. **TEST before generating/publishing**: ask the human in the session whether
   they want to test the newly created/modified component(s) first. Do NOT run
   `generate_components_json.py`, commit, or publish until testing is confirmed
   or explicitly skipped by the user.
7. Run `python scripts/generate_components_json.py` to update catalog
   (**maintainers only** — see below)

#### Generated catalog files: who regenerates them

`scripts/generate_components_json.py` writes `docs/components.json` and the
split `dashboard/public/` artifacts (`components.json`, `counts.json`,
`search-index.json`, `components/*.json`, `component-content/**`, `api/v1/**`,
`marketplace.json`). These files
are **generated output, never hand-edited**, and who commits them depends on
the workflow:

| Workflow | Regenerate + commit the catalog? |
|----------|----------------------------------|
| Maintainer working directly on this repo (local branch, sync PRs, agent-driven migrations) | ✅ Yes — run the script (`--skip-downloads` is enough for a content change) and commit the output with the component |
| **External contributor PR (fork)** | ❌ **No** — the PR must only contain files under `cli-tool/components/` (plus supporting files). The catalog is regenerated automatically after merge (`update-json-data.yml` daily cron, or a maintainer). |

Why: the generated JSON files are single-line blobs that change on every
component/download-count update, so two PRs that both commit them always
conflict. `.github/workflows/generated-files-guard.yml` fails any
non-maintainer PR that touches them and posts revert instructions; the
`component-pr-welcome.yml` bot also warns about it up front.

Two workflows regenerate them on `main`: `update-component-content.yml`
runs on every push that touches `cli-tool/components/**` with
`--skip-downloads` (content only, seconds) and then dispatches `deploy.yml`
(its own push uses `GITHUB_TOKEN`, which never triggers other workflows, so
without that the new catalog would not reach aitmpl.com), and `update-json-data.yml`
(daily cron) refreshes the download counts by pulling the whole
`component_downloads` table from Supabase (minutes) — that table has one
row per download, which is what makes a full run slow.

When reviewing a contributor PR that includes these files, ask them to revert
with `git checkout origin/main -- docs/components.json dashboard/public/` rather
than resolving the conflict by hand.

**Mods (`cli-tool/components/mods/`) are plugin directories, not `.md` files.** Creating one: `mods/{category}/{name}/` with `.claude-plugin/plugin.json`, `hooks/hooks.json`, the hooks-modules under `hooks/`, a `README.md`, optionally `commands/`, `types/` and `tests/`. Before review: `cd cli-tool/components/mods && npx -y -p typescript@5 tsc -p tsconfig.json` and `claude plugin validate cli-tool/components/mods/{category}/{name}`. The component-reviewer applies this checklist to a mod:
- ✅ `plugin.json` parses, has `name` (= directory name), `description`, `license`, and `author`/`repository` (attribution for vendored code)
- ✅ `hooks/hooks.json` has a non-empty `modules` list and every entry exists under `hooks/`
- ✅ Modules import types only from `'claude-code'`, use relative imports, spell `$` as `$.noun.event(...)`, never shadow `h` in a surface module
- ✅ Options are declared in `plugin.json` `userConfig` (string/number/boolean/directory/file; lists as comma-separated strings)
- ✅ Guards deny with `{ deny }` without calling `next`; `.catch` where fail-closed matters
- ✅ No secrets (keys only via options), no absolute paths, no `$.process.run` with a shell
- ✅ README states the command, controls/options, the minimum Claude Code version and (for `games/`) the attribution

**The component-reviewer agent checks:**
- ✅ Valid YAML frontmatter and required fields
- ✅ Proper kebab-case naming conventions
- ✅ No hardcoded secrets (API keys, tokens, passwords)
- ✅ Relative paths only (no absolute paths)
- ✅ Supporting files exist (for hooks with scripts)
- ✅ Clear, specific descriptions
- ✅ Correct category placement
- ✅ Security best practices

**Example Usage:**
```
# After creating a new agent
Use the component-reviewer agent to review cli-tool/components/agents/development-team/react-expert.md

# Before committing hook changes
Use the component-reviewer agent to review cli-tool/components/hooks/git/prevent-force-push.json

# For PR reviews with multiple components
Use the component-reviewer agent to review all modified components in cli-tool/components/
```

The agent will provide prioritized feedback:
- **❌ Critical Issues**: Must fix before merge (security, missing fields)
- **⚠️ Warnings**: Should fix (clarity, best practices)
- **📋 Suggestions**: Nice to have improvements

#### Official validation (`claude plugin validate`)

`.github/workflows/component-validate.yml` runs Claude Code's own validator through
`scripts/validate_components.py` (it flattens the nested `{type}/{category}/` layout,
which the validator does not recurse into, and wraps hooks/MCPs one file at a time).
PRs validate only the components they change; the weekly run validates the whole
catalog. Both fail on errors: the catalog reached 0 errors on 2026-10-24. Run it
locally with `python3 scripts/validate_components.py [--changed FILE] [--strict]`.

#### MCP package pins

An MCP component's server starts its package with `npx`/`pnpx`, `uvx` or `pipx run` on every Claude Code start, so the package is pinned to an exact version (`pkg@1.2.3`, `uvx pkg@1.2.3`, `pipx run pkg==1.2.3`; never `@latest` or bare). `component-validate.yml` fails a PR that adds an unpinned one (`python3 scripts/mcp_versions.py check [FILE ...]`; `pin [FILE ...]` writes the registry's latest version). The weekly `mcp-versions-outdated.yml` keeps one issue listing pins behind the registry; bump them in a PR after reading the changelog. Docker images and local binaries are out of scope.

#### Declare what an MCP server provides (tools, skills, events)

Every new or updated MCP component declares what its server offers, so the component page can list it (Daniel, 2026-11-26). Three optional top-level keys sit next to `mcpServers`, each keyed by the same server name: `mcpTools`, `mcpSkills` and `mcpEvents`. Add a key only when the server has that thing; leave it out otherwise (an absent key means "not declared", not "none"). The CLI strips all three before writing `.mcp.json`; `claude plugin validate` and Claude Code accept the extra keys. The page draws them in one "What this server provides" card (`dashboard/src/lib/mcp-capabilities.ts`, `McpCapabilities.astro`), first server only; skills also get their flow diagram (next section).

```json
{
  "mcpServers": { "docs": { "description": "...", "type": "http", "url": "https://example.com/mcp" } },
  "mcpTools":  { "docs": [{ "name": "search_pages", "title": "Search pages", "description": "Find pages by text.", "readOnly": true }] },
  "mcpSkills": { "docs": [{ "name": "pdf", "description": "Fill and extract PDF forms." }] },
  "mcpEvents": { "docs": [{ "name": "page.updated", "description": "A page you follow changed.", "delivery": ["poll", "webhook"] }] }
}
```

- **`mcpTools`**: one entry per tool the server's `tools/list` returns. `name` exactly as listed (1-128 of `A-Z a-z 0-9 _ - .`), `title` optional, `description` = one or two plain sentences of what it does (no instructions to the model), `readOnly` = the tool's `readOnlyHint` (`true`, `false`, or leave it out when the server does not say). At most 200.
- **`mcpSkills`**: skills the server serves over MCP (`io.modelcontextprotocol/skills`). Rules in the next section.
- **`mcpEvents`**: event types the server's `events/list` returns (MCP Events, extension `io.modelcontextprotocol/events`, SEP-3415, protocol 2026-07-28; Final 2026-11-19). `name` as listed, `description`, and `delivery` = the non-empty subset of `poll`, `push`, `webhook` the event type advertises; an entry without a valid `delivery` is dropped. At most 100. Declare it only when the server really implements the extension (few do yet).
- **Where the lists come from.** Read them from the server, never from its marketing page: for a remote server, call `tools/list` (and `skills/list`, `events/list` on 2026-07-28) with the official client; for a package, run it locally and check `/mcp` in Claude Code, which shows its tools. A server that needs a key you do not have: take the list from its own README or source and say so in the PR.
- **Keep them in sync.** The lists are declared, not probed: when the server adds, renames or removes a tool, skill or event, the component changes in the same PR (our own server, `mcps/devtools/aitmpl`) or the next one (third-party servers). Existing components without these keys are fine; add them when you touch the component.
- The parser drops invalid names, duplicates and keys for servers missing from `mcpServers` (`dashboard/tests/mcp-capabilities.test.ts`), so check the page after the catalog regenerates.
- **Server Card (remote servers, automatic).** A remote MCP may publish an [MCP Server Card](https://modelcontextprotocol.io/seps/2127-mcp-server-cards) (SEP-2127) at `<url>/server-card`. Nobody declares it: `generate_components_json.py` calls `scripts/mcp_server_cards.py`, which fetches the card of every MCP whose first server has an `https` `url`, validates it against `scripts/schemas/server-card.schema.json` (vendored from modelcontextprotocol/experimental-ext-server-card) and checks that one of its `remotes` is the component's endpoint. The result goes to the content file as `serverCard` and the page's About column shows a seal: "Server Card verified" (valid + same endpoint) or why not, with an info link to the SEP and "View JSON". JSON that is neither a schema'd card nor lists remotes (auth errors, info pages) counts as no card; a network error keeps the previous result. Display-only, never used for ordering, not in Catalog API v1. `--skip-server-cards` keeps the previous results. Our own card: `cloudflare-workers/mcp/src/server-card.ts`.
- **Publishing a Server Card on your own MCP server** (for a server you run, e.g. in a fork or as a vendor listing a remote MCP here). The card is a static JSON that tells a client who the server is and where to connect before it connects. It carries identity and connection only: tools, skills and events stay in `tools/list` etc. (and in the component's `mcpTools`/`mcpSkills`/`mcpEvents`), and the live server wins if the two disagree. Format: [modelcontextprotocol/experimental-ext-server-card](https://github.com/modelcontextprotocol/experimental-ext-server-card) (`schema.ts`, `docs/discovery.md`).
  1. Serve `GET <streamable-http-url>/server-card` (endpoint `https://example.com/mcp` → `https://example.com/mcp/server-card`) with `Content-Type: application/mcp-server-card+json`, `Access-Control-Allow-Origin: *`, `Cache-Control: public, max-age=3600`, and ideally an `ETag` answering `If-None-Match` with 304. Keep this path public even when the MCP endpoint needs auth: the catalog treats a 401/403 as "no card".
  2. Required fields: `$schema` = exactly `https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json` (that URL still answered 404 on 2026-11-28; use it anyway, validators use a copy), `name` as `namespace/name` (reverse DNS of a domain you own, e.g. `com.example/docs`; pattern `^[a-zA-Z0-9.-]+/[a-zA-Z0-9._-]+$`), `version` (the server's, same as `serverInfo.version`), `description` (at most 100 characters). Add `title`, `websiteUrl`, `repository` (`{url, source: "github"}`), `icons`, and `remotes: [{type: "streamable-http", url: "<your endpoint>", supportedProtocolVersions: [...]}]`: the seal says "verified" only when one `remotes[].url` equals the component's `url`.
  3. Optional discovery: list the card in `/.well-known/ai-catalog.json` on your domain (`application/ai-catalog+json`, entries `{identifier: "urn:air:<domain>:mcp:<name>", type: "application/mcp-server-card+json", url: "<card url>"}`).
  4. Check it the way the catalog will: `pip install jsonschema && python3 scripts/mcp_server_cards.py https://example.com/mcp` prints what the page would store (`valid`, `errors`, `endpointMatches`; without `jsonschema` the schema check is skipped and `valid` is always true). Then point the component's first server `url` at that endpoint; the seal appears after the next catalog regeneration. A working example with tests: `cloudflare-workers/mcp/src/server-card.ts` (identity from `SERVER_INFO` in `server.ts`, so name and version cannot drift).

#### Skills over MCP (MCP components that serve skills)

Claude Code 2.1.331+ (public beta) loads skills that an MCP server serves through the MCP Skills extension (`io.modelcontextprotocol/skills`, protocol revision 2026-07-28); they appear as `<server>:<skill>` in `/skills`. The skills live on the server, so a component cannot attach a skill to someone else's server: only servers that implement the extension get it (Daniel, 2026-11-24: no gateway). An MCP component declares what its server serves under a top-level `mcpSkills` key, keyed by server name (`{"mcpSkills": {"docs": [{"name": "pdf", "description": "..."}]}}`). The CLI strips that key before writing `.mcp.json`, and the component page draws the discovery flow and the skill list from it (`dashboard/src/lib/mcp-skills.ts`, `McpSkillsFlow.astro`). The list is declared, not probed: keep it in sync with the server. Example: `mcps/devtools/aitmpl` (mcp.aitmpl.com serves two skills next to its tools; Daniel, 2026-11-24: use the existing server, no separate example worker). MCP skills do not load in `claude -p`, the Agent SDK, cloud sessions, or a `claude` started from a shell that inherited Claude Desktop's `CLAUDE_CODE_ENTRYPOINT`: test in a normal interactive terminal.

**Adding an MCP component that serves skills** (maintainers and contributors alike; a contributor PR holds only the component file):

1. **The server must already serve them.** Skills over MCP is the server's job: it declares the extension in its capabilities and answers `skills/list`, `skills/get` and `resources/read` on protocol revision 2026-07-28. With the TypeScript SDK that is `SkillsExtension.load(...)` + `attach(server)` from `@modelcontextprotocol/server/ext/skills` (2.4.0+): see `cloudflare-workers/mcp/src/skills.ts`, or install `mcps/devtools/aitmpl` and run its `aitmpl:skill-over-mcp` skill, which walks through stdio and Streamable HTTP servers. A server that does not implement it gets no skills from a component: never add an `mcpSkills` list for a server that does not serve it.
2. **Check what it serves** with the official client pinned to 2026-07-28 (an unpinned client negotiates an older revision and sees no skills): `new Client(info, { versionNegotiation: { mode: { pin: '2026-07-28' } } })`, then `client.request({ method: 'skills/list', params: {} }, ListSkillsResultSchema)` (schema from `@modelcontextprotocol/core/ext/skills`). `cloudflare-workers/mcp/test/smoke.mjs` has the full check (digests, `skills/get`). Then in an interactive `claude` 2.1.331+ from a normal terminal: `/mcp` shows `Protocol: 2026-07-28` and `N skills`, `/skills` lists `<server>:<skill>`.
3. **Write the component** like any MCP (`cli-tool/components/mcps/{category}/{name}.json`, remote `type: "http"` + `url`, or a pinned `npx`/`uvx` package), plus a top-level `mcpSkills` keyed by the same server name as in `mcpServers`. One entry per skill the server lists: `name` = the skill's frontmatter `name` (lowercase, digits, `-`, at most 64 chars), `description` = the first sentence of its description. At most 100 per server (Claude Code's limit). Say in the server's `description` that it serves skills and needs Claude Code 2.1.331+.

   ```json
   {
     "mcpServers": {
       "docs": { "description": "... Also serves skills over MCP (Claude Code 2.1.331 or later).", "type": "http", "url": "https://example.com/mcp" }
     },
     "mcpSkills": {
       "docs": [{ "name": "pdf", "description": "Fill and extract PDF forms." }]
     }
   }
   ```
4. **Validate and review** as usual: `echo cli-tool/components/mcps/{category}/{name}.json > /tmp/changed.txt && python3 scripts/validate_components.py --changed /tmp/changed.txt --strict` (`--changed` takes a file that lists paths, not the component itself: passing the component validates 0 components; `claude plugin validate` accepts the extra key), `python3 scripts/mcp_versions.py check FILE` for package servers, then the component-reviewer. The page parses `mcpSkills` with `parseMcpSkills()` (`dashboard/src/lib/mcp-skills.ts`): it drops servers missing from `mcpServers`, invalid names and duplicates, and draws only the first server, so check the page after the catalog regenerates.
5. **Keep it in sync.** The list is declared, not probed: when the server adds, renames or removes a skill, the component changes in the same PR (or the next one, for a third-party server). Users see the skills from the server itself, so a stale list only misleads the page.

#### External skills (code in another repo)

A skill can live in its author's GitHub repo instead of being copied here. Its
catalog folder `cli-tool/components/skills/{category}/{name}/` then holds only a
`source.json` (`repo`, `path`, `commit`, `license`, optional `author`,
`requires`, `include`), never a `SKILL.md`. `include` lists the files/folders
under `path` to keep (must list `SKILL.md`; size limits of 200 files / 5 MB apply
after filtering) for repos whose skill folder also holds demos or tests. First ones: the 9 `git/` skills from
`t3dotgg/tstack` (2026-10-26).

- A whole Claude Code plugin is not an external skill: it goes under `plugins/`
  (next section), and `check` refuses a skill folder whose `path` has no `SKILL.md`.
- `commit` must be a full 40-hex sha: never a branch or tag, so upstream changes
  reach users only through a PR here that bumps it (the weekly
  `external-skills-outdated.yml` keeps an issue listing newer upstream commits).
- The CLI (`cli-tool/src/external-skill.js`) reads `source.json` from `main`,
  lists the tree with one GitHub API call, downloads the files from
  raw.githubusercontent at that commit and checks each against its git blob sha.
  `requires` skills are installed too; downloads count under `skill` +
  `{category}/{name}` like any skill.
- The upstream LICENSE (and NOTICE) always travels with the skill, since MIT and
  Apache-2.0 require it and most repos keep it at the root, outside `path`: the
  skill folder's own copy first (even if `include` leaves it out), else the repo
  root's. The CLI probes the root names on raw.githubusercontent (no extra API
  call); `local_dir()` adds the same file, so the site's content file shows it.
  Keep `LEGAL_FILE_GROUPS` (CLI) and `LICENSE_NAMES`/`NOTICE_NAMES` in sync.
- Add one with `python scripts/external_skills.py add OWNER/REPO PATH CATEGORY
  [--requires a/b ...] [--author NAME]` (resolves HEAD, checks the license).
  `check` validates manifests (license allowlist + matches the repo's LICENSE at
  that commit; CI runs it in `component-validate.yml`).
- Everything that reads a skill folder (generator, SkillSpector catalog and PR
  scans, `validate_components.py`) calls `external_skills.local_dir()`, which
  fetches the commit with git into `.cache/external-skills/` (gitignored). The
  generator puts the files in the component's content file (`files`) so the
  site can show them, and `source` on the catalog entry (Catalog API v1.1.0).

#### Plugins (the aitmpl marketplace)

A plugin ships several component kinds at once, so it is never flattened into
`.claude/skills/` or split by type. aitmpl publishes a Claude Code marketplace
named `aitmpl` and Claude Code installs plugins from it with its own commands,
into its own folders (decided 2026-11-07, PR #1429).

- Catalog folder: `cli-tool/components/plugins/{category}/{name}/source.json`,
  the external-skill manifest without `include`/`requires` (Claude Code installs
  the whole plugin root, and a plugin declares its own dependencies). `path` is
  the plugin root (`.claude-plugin/plugin.json`, or a `plugin.json` at the root as
  in google-labs-code/stitch-skills: Claude Code ignores that file and loads the
  default folders, so the catalog reads it only for `name` and display fields);
  its `name` must equal the folder name and be unique across `plugins/`; symlinks and submodules are
  refused. Add one with `python scripts/external_skills.py add OWNER/REPO PATH
  CATEGORY --plugin`. Upstream changes reach users only through a PR that bumps
  `commit` (`external-skills-outdated.yml` lists plugins too).
- `generate_components_json.py` writes `dashboard/public/marketplace.json`
  (served at https://www.aitmpl.com/marketplace.json; `external_skills.py
  marketplace` prints it): one entry per plugin with a `git-subdir` source (`url`
  when the plugin is the repo root, `path` empty) using the full
  `https://github.com/{repo}.git` URL (the `owner/repo` shorthand can make
  Claude Code clone over SSH) and `sha` = the pinned commit, plus the
  plugin.json display fields. It also records what each plugin ships under
  `contains` (skills, agents, commands, hooks, mcpServers, lspServers, …),
  resolved the way Claude Code does: manifest `commands`/`agents`/`outputStyles`
  replace the default folder, `skills` adds to it. Emit no other source type: a
  Claude Code that does not know an entry's source type rejects the whole
  marketplace (2.1.68, before `git-subdir`: "plugins.0.source: Invalid input").
  `url` is older: 2.1.68 installs a `url` entry, and a marketplace mixing both,
  pinned by `sha`, installs on 2.1.69, 2.1.288 and 2.1.319 (tested 2026-11-07).
- `--plugin [category/]name [--scope project|user|local]`
  (`cli-tool/src/plugin-install.js`, CLI after 1.32.1) checks the entry in the
  live marketplace.json, then runs `claude --version` and refuses a Claude Code
  older than 2.1.288 (`MIN_CLAUDE_VERSION`, also `AITMPL_MARKETPLACE.minClaudeCode`
  on the site), before writing anything. Tested 2026-11-07 on old releases:
  `plugin install --json` came in 2.1.268, `plugin marketplace add|update --json`
  in 2.1.287 (older ones fail with "unknown option '--json'"), and 2.1.288 fixed
  `git-subdir` installs that failed or cached an incomplete plugin on git < 2.39.
  It then spawns `claude plugin marketplace add <url> --scope S --json` and
  `claude plugin install name@aitmpl --scope S --json` (no shell; every argument
  must be a plain token; a `not_found` triggers one `claude plugin marketplace
  update aitmpl` and a retry). Files land in
  `~/.claude/plugins/cache/aitmpl/{name}/{version}/` (recorded in
  `~/.claude/plugins/installed_plugins.json`); the scope only picks the settings
  file that enables it: `.claude/settings.json` (project, default),
  `.claude/settings.local.json` (local) or `~/.claude/settings.json` (user).
  Without `claude` on PATH the CLI writes `extraKnownMarketplaces.aitmpl` and
  `enabledPlugins["name@aitmpl"]` to that file and Claude Code installs it at
  the next start (project scope only after the trust prompt). Downloads count as
  type `plugin` + `{category}/{name}`. `CCT_MARKETPLACE_URL` (https,
  `…/marketplace.json` only) points the CLI at a branch's raw file for testing.
- Release order: the dashboard deploy (marketplace.json, and the tracking
  endpoint accepting `plugin`) must be live before the npm release with `--plugin`.
- Checks: `external_skills.py check` (license, name); `validate_components.py`
  runs `claude plugin validate` on each plugin and on the generated marketplace
  (plugin.json and marketplace.json results come under `manifest` in its
  `--json`, not `contents`); SkillSpector scans the plugin root (with a stub
  SKILL.md only when the root has none). Catalog API v1 does not list plugins yet.
- Site: `/component/plugins/{category}/{name}` (README, what it ships, the CLI
  command and the `/plugin marketplace add` + `/plugin install` pair for inside
  Claude Code) and the "aitmpl marketplace" section on `/plugins`. The sidebar's
  Plugins count stays the number of collections in `plugins.json`. First plugin:
  `productivity/champion-kit` (anthropics/claude-plugins-official, 2026-11-07).

#### ADE plugins (Rex)

A Rex plugin is a Lua 5.1 block plugin (Rex Server 1.1+, GopherLua) that draws a panel next to the user's terminals. Layout: `cli-tool/components/ade/rex/{name}/` with `plugin.json` (`name` = `module` = folder, `version` semver, `description`, `ade: "rex"`, `minServer` >= `1.1.0`, `blockTypes` = `com.aitmpl.{name}.{flavor}`, `methods`, optional `settings` as plain data, `author`, `license` on the allowlist), `init.lua` (more `.lua` modules allowed), and a `README.md` the site shows. Docs for users and contributors: `docs-site/components/ade.mdx`, CONTRIBUTING.md "Adding ADE plugins".

- **Methods are read-only.** Agents call `T.methods` through `rex block call` with no person watching, so a method only returns what the board shows. Anything that starts an agent, types into a terminal, re-runs CI or writes a file is a key a person presses. Methods get no arguments in Lua (args_schema is ignored).
- **Third-party text is data.** PR titles, run names, branch names, notification bodies, transcript text, test output and catalog descriptions go into an agent prompt only inside a delimited block that says it is data, capped in length. Text typed into a terminal never gets an Enter the plugin did not decide on, and a path or argument from outside is validated before it reaches a shell. Shell scripts (`sh -c`) take outside values as positional arguments, never spliced in.
- **No background processes.** `rex.exec` children die when the callback returns; long jobs run in a terminal block the plugin opens. `rex.exec` can yield, so a draw may run mid-callback: never leave state temporarily nil.
- **Persistence:** `self.state` is saved only when a top-level key is assigned; assign fresh copies.
- **Keys:** uppercase `G` and `shift+g` are the same key (defining both logs a warning).
- **Never in a plugin:** `loadstring`, `load`, `loadfile`, `dofile`, `setfenv`/`getfenv`, `package.loadlib`/`path`, `debug.*`, `os.exit`, `string.dump`. `io.popen`/`os.execute` are allowed only with a reason (use `rex.exec` with an argv list).

**CI (`ade-validate.yml`, blocking, both jobs):**
1. `scripts/validate_ade_plugins.py` (tests: `scripts/test_validate_ade_plugins.py`): layout (`.lua/.json/.md/.txt`, LICENSE, no symlinks, 200 KB/file, 1 MB/plugin), plugin.json fields, Lua 5.1 syntax (`pip install lupa`), luacheck with `cli-tool/components/ade/.luacheckrc` (`E*`, `W1xx` globals and `W5xx` unreachable code fail; the rest warn), forbidden calls, methods in plugin.json = methods defined in init.lua, block types declared, README has the install command, `rex block new` and the exact line `--ade` writes. It lists for the reviewer what each plugin runs (`gh`, `curl`...) and every shell script, file write, network tool and `input{parts}`.
2. `scripts/ade_rex_smoke.py`: loads the changed plugins in a real Rex Server (build pinned in the workflow's `REX_URL` + `REX_SHA256`; bump both from https://blob.superlogical.com/api/releases/rex/preview) with a throwaway HOME, opens every block type at 100x20, presses j/k/g, calls every method and fails on any warning or Lua error the server logs for the plugin. No secrets or token reach that job.

Locally: `pip install lupa hererocks && hererocks /tmp/lua51 -l5.1 -rlatest --no-readline && /tmp/lua51/bin/luarocks install luacheck`, then `PATH=/tmp/lua51/bin:$PATH python3 scripts/validate_ade_plugins.py [folder]` and `python3 scripts/ade_rex_smoke.py --rex rex [folder]`. Even with both green, a community plugin gets a maintainer's manual review (`triage:human`): it runs code on the user's machine. Read the "For the reviewer" lines of the PR comment against the code.

#### Skill Security Scanning (SkillSpector)

Skills under `cli-tool/components/skills/**` are scanned for security
vulnerabilities by [SkillSpector](https://github.com/NVIDIA/skillspector)
(NVIDIA, Apache-2.0) — a static analyzer with 64 vulnerability patterns
(prompt injection, data exfiltration, supply chain, dangerous code/AST, taint
tracking, YARA signatures, etc.). It runs in static-only mode (`--no-llm`), so
no API key or secret is required.

Two GitHub Actions drive it, both via the batch orchestrator
`scripts/skillspector_scan.py`:

- **`.github/workflows/skill-security-scan.yml`** (PR) — scans only the skills
  changed in the PR (`git diff`), posts an idempotent report comment, and
  **blocks** the check if any changed skill scores HIGH/CRITICAL (risk score
  > 50). Uploads an aggregated SARIF to the Security tab.
- **`.github/workflows/skill-security-scan-all.yml`** (weekly + manual) — scans
  all skills, reports to the run summary and a SARIF artifact, and **never blocks**. Since 2026-11-05 it no longer uploads that SARIF to code scanning (~5,000 catalog findings buried our own alerts); it uploads an empty SARIF under `skillspector-full` to keep those closed. CodeQL (`codeql.yml`, advanced setup) scans only cli-tool/src|bin, cli-tool/analytics-ui/src, dashboard/src, scripts, cloudflare-workers and workflows, never the catalog.
- **`.github/workflows/component-skillspector-scan.yml`** (PR) — the other
  types (agents, commands, hooks, MCPs, settings, loops, sandboxes, mods)
  changed in the PR, via `scripts/skillspector_components_pr.py`, which reuses
  the catalog's staging (`skillspector_catalog.scan`) so the PR shows what the
  component page will. Comments only, **never blocks** (many false positives
  outside skills).

**Catalog traffic light (every component type).** `generate_components_json.py`
also runs SkillSpector on every component through `scripts/skillspector_catalog.py`
and stores a `skillspector` object (score, severity, recommendation, top 5
findings, `categories` = every observation per category, version, file hash) on each entry of `components.json`; the per-component content file carries `scanSnippets` (±2 source lines per stored finding, read from disk, no rescan). The dashboard
shows a neutral "Scanned by NVIDIA SkillSpector" seal on cards and component pages
(`SkillSpectorBadge.tsx`) and an informative report on the component page
(`SkillSpectorReport.tsx`, `#security-scan`: a single-accent score ring, a bar of observations per category and each finding as an accordion with its code; Daniel's pick 2026-11-18). Daniel's call (2026-10-21): no
traffic light, no red, no severity labels or install verdicts. It is
display-only: never use it for ordering, search or ranking. Results are cached in the previous
`docs/components.json` by file hash + SkillSpector version, so a run only scans
new or changed components; bumping the pinned tag in `update-component-content.yml`
/ `update-json-data.yml` rescans everything (~1 h). Without the `skillspector`
CLI on PATH the previous results are kept. Agents, commands, hooks, MCPs and
settings are wrapped in a temporary SKILL.md (SkillSpector requires one), which
is why JSON components with a script get an "MCP Least Privilege / no tool scope"
finding. Flags: `--skip-skillspector`, `--skillspector-only TYPE/PATH ...`.

SkillSpector requires Python 3.12+ and is installed from NVIDIA's repo at a
pinned tag (`pip install git+https://github.com/NVIDIA/skillspector.git@v2.12.0`)
in every workflow, so PR scores match the catalog; it is not published to PyPI.
Bump the tag in all five workflows together. Risk bands: 0-20 LOW, 21-50 MEDIUM, 51-80 HIGH,
81-100 CRITICAL.

#### Agent compatibility (SkillEvaluator Harness Check)

`scripts/harness_catalog.py` runs `skillevaluator harness-check` ([NVIDIA SkillEvaluator](https://github.com/NVIDIA/SkillEvaluator), Apache-2.0, pinned `skillevaluator==1.0.1` via pipx, no API key, no agent run) on every skill: whether Claude Code, Codex, Copilot CLI, OpenCode, Hermes and OpenClaw load it as written, rewrite part of it or drop it. The generator stores a `harness` object per skill in `docs/components.json` (with its cache hash) and in the skill's content file, which the component page's Compatibility tab shows (`HarnessReport.tsx`); it is stripped from the dashboard index. Same cache rule as SkillSpector (file hash + version, so a version bump rechecks every skill, ~3 min); `--skip-harness` keeps the previous results. On PRs, the `harness-check` job of `skill-security-scan.yml` comments on changed skills and never blocks. Display-only: never use it for ordering, search or ranking. Only Harness Check is adopted: SkillEvaluator's Tier 1 gate and quality score flag our layout and semver (43 of 80 sampled skills "failed" on 2026-11-18), and Tiers 2/3 need API keys. Write amounts in skills as `USD 10`, not `$10`: Claude Code and OpenCode read `$<number>` as an argument placeholder.

#### Statuslines with Python Scripts

Statuslines can reference Python scripts that are auto-downloaded to `.claude/scripts/`:

```javascript
// In cli-tool/src/index.js:installIndividualSetting() (simplified)
if (settingName.includes('statusline/')) {
  const pythonFileName = settingName.split('/')[1] + '.py';
  const pythonUrl = githubUrl.replace('.json', '.py');
  additionalFiles['.claude/scripts/' + pythonFileName] = {
    content: pythonContent,
    executable: true
  };
}
```

### Publishing Workflow

```bash
# 1. Update component catalog
python scripts/generate_components_json.py

# 2. Run tests
npm test

# 3. Check current npm version, then create the synchronized version commit and tag
npm view claude-code-templates version  # check latest on registry
npm version X.Y.Z --ignore-scripts=false  # X.Y.Z = one patch above the registry version
npm run check:version-sync

# 4. Push the version commit and tag created by npm version
git push origin main --follow-tags

# 5. Publish to npm: web login (Daniel's npm 2FA is a passkey; no tokens)
npm ci --ignore-scripts                    # prepublishOnly needs the CLI's dependencies
npm login --auth-type=web && npm whoami
npm publish --ignore-scripts=false --auth-type=web

# 6. Deploy website (dashboard on Cloudflare Pages)
# Automatic on push to main (GitHub Actions). Manual: from dashboard/ run `npx wrangler pages deploy dist --project-name=aitmpl-dashboard`
```

**npm Publishing Notes:**
- Publish with `npm login --auth-type=web`, never a token (Bypass-2FA tokens are being restricted by npm).
- `prepublishOnly` blocks the publish unless the version is in sync, `npm run test:install-paths` passes and `scripts/prepublish-check.mjs` passes: it runs `npm pack` and the prod smoke test's CLI checks (one install of every component type, tracking off) against that tarball, so it needs network. Added after 1.33.0 shipped with every `--skill` install failing. `CCT_SKIP_PREPUBLISH_SMOKE=1` skips only the smoke step; do not use it for a release.
- `202` "Your package is being processed" is npm's automated review (minutes): never republish the same version. `E404` on the PUT means the login expired: log in again.
- The repository disables lifecycle scripts by default for security. Pass `--ignore-scripts=false` only to the trusted release commands shown above so their version and prepublish hooks can run.
- The local `package.json` version may drift from npm if published from CI — always check `npm view claude-code-templates version` first

## API Architecture

### Critical Endpoints

API endpoints live as Astro API routes in `dashboard/src/pages/api/`:

**`/api/track-download-supabase`** (CRITICAL)
- Tracks component downloads for analytics
- Used by CLI on every installation
- Database: Supabase (component_downloads table, project `supabase-fuchsia-village-cct`)
- **Agent vs human (CLI >= 1.32.0, live 2026-11-03):** the CLI also sends `agent`, `entrypoint` and `isTty` from `cli-tool/src/agent-detection.js` (`AI_AGENT`, `CLAUDECODE`, Cursor/Codex/Gemini/Copilot/OpenCode/Replit/Devin markers, following `@vercel/detect-agent`; `CLAUDE_CODE_ENTRYPOINT`; `process.stdout.isTTY`). The endpoint clamps them (`dashboard/src/lib/api/download-client-signals.ts`: unknown agent → `other`, entrypoint must be a ≤32-char slug) and stores `client_agent`, `client_entrypoint`, `client_is_tty` (`database/migrations/004_supabase_download_client_signals.sql`, applied). Read a row as: `client_is_tty IS NULL` = older CLI (unknown), `client_agent` set = AI agent, else `client_is_tty` true = person in a terminal, false = script/pipe. Never send the other variables Claude Code exports (account email, account id, session id). Self-reported and spoofable, a person's `!` command inside Claude Code counts as `claude`, and `CI=true` runs are not tracked at all, so the split is a statistic, never a sponsor-billed metric. The Rust CLI does not send it. A new agent name goes in both `KNOWN_AGENTS` lists (CLI and endpoint; `dashboard/tests/download-client-signals.test.ts` fails if they differ). Shown on `/trending#agents` from `trending-data.json` `clientSplit`.
- Querying `component_downloads` by `created_at` over REST times out (statement timeout, 1.7M+ rows): filter by `id` ranges or by `download_timestamp` (indexed) instead, or use the Supabase MCP `execute_sql` for one-off reads
- **Returning installers (the traction plan's north star):** `SELECT * FROM public.weekly_returning_installers(p_weeks, p_until)` (`database/migrations/005_weekly_returning_installers.sql`, applied by hand like 003/004) returns, per ISO week in UTC, active, returning (any of the 8 previous weeks) and new installers, the agent/person/script split and the return of each week's new installers. An installer is an IPv4 address or an IPv6 /64, after dropping IP-days with more than 50 rows. Report these numbers only with this definition; pulse shows them every Sunday

The project no longer uses Discord (removed 2026-11-08): the Claude Code release monitor
`/api/claude-code-check` and its changelog parser existed only to post to a Discord
webhook and were deleted, as were the bot, the Discord workflows and pulse's Discord
source. Its Neon tables (`claude_code_versions`, `claude_code_changes`,
`discord_notifications_log`, `monitoring_metadata`) are left in place, unread.

**`/api/spot`** (placement impressions and clicks, for sponsor reports)
- Elements with `data-spot="featured/<slug>|sponsored/<uuid>"` + `data-spot-surface` are counted by `lib/placement-tracking.ts` (IAB viewability: half visible for 1 s) and added to daily counters in Supabase `placement_daily` (`database/migrations/006_supabase_placement_daily.sql`): no IP, user agent or id. Keep the path and attribute names free of words ad blockers match (`ad`, `sponsor`, `track`, `beacon`). Full guide: `dashboard/docs/sponsor-metrics.md`

### Shared API Libraries

- `dashboard/src/lib/api/cors.ts` — CORS headers, `corsResponse()`, `jsonResponse()`
- `dashboard/src/lib/api/neon.ts` — Neon client factory
- `dashboard/src/lib/api/auth.ts` — Clerk JWT verification

### Emergency Rollback

```bash
# List recent production deployments
npx wrangler pages deployment list --project-name=aitmpl-dashboard --environment=production
# Roll back: Wrangler has no Pages rollback command. Cloudflare dashboard → Workers & Pages →
# aitmpl-dashboard → Deployments → last good production deployment → Rollback
# (or POST /accounts/{account_id}/pages/projects/aitmpl-dashboard/deployments/{id}/rollback)
```

## Cloudflare Workers

The `cloudflare-workers/` directory contains Cloudflare Worker projects that run independently from the dashboard Pages project.

### crons

On a schedule it calls the dashboard API endpoints (which stay on Cloudflare Pages) with a shared `TRIGGER_SECRET`.

- `0 * * * *` → `/api/health-check` (hourly)

Errors and cron check-ins are reported to Sentry (`sentry.js`, DSN from the `aitmpl-workers` project — see Error Tracking below).

```bash
cd cloudflare-workers/crons
npm run dev          # Local dev
npx wrangler deploy  # Deploy
```

**Secrets (Cloudflare):** `DASHBOARD_URL` (e.g. `https://www.aitmpl.com`), `TRIGGER_SECRET`, `SENTRY_DSN` (optional).

### mcp (aitmpl MCP server, mcp.aitmpl.com)

Remote MCP server for the catalog (`cloudflare-workers/mcp/`, worker `aitmpl-mcp`, added 2026-11-16): `https://mcp.aitmpl.com/mcp`, Streamable HTTP, no auth, four read-only tools (`search_components`, `get_component`, `get_install_command`, `list_categories`), plus two skills over MCP (`component-review`, `skill-over-mcp`: the Markdown files in `cloudflare-workers/mcp/skills/`, loaded in `src/skills.ts` with `SkillsExtension`, bundled by wrangler's `[[rules]] type = "Text"`; keep the component's `mcpTools` and `mcpSkills` in sync), plus two MCP Events (`component.updated`, `component.removed`; poll only, `src/events.ts`, answered from `/api/v1/changes.json`; keep the component's `mcpEvents` in sync). Built on Cloudflare's stateless `createMcpHandler` (`agents/mcp/server`) + MCP SDK v2 (`@modelcontextprotocol/server`, the exact version `agents` peers on). It reads only `/api/v1/` + `components/plugins.json` + `component-content/` from www.aitmpl.com, so a change to those shapes must keep it working (`cloudflare-workers/mcp/test/smoke.mjs`). It installs nothing: it returns the CLI command (`--yes`) and the client runs it. Search uses the CLI `--search` scoring (keep `scoreComponent` in sync with `cli-tool/src/catalog-lookup.js`); never let downloads, scans or ads change the order. `search_components` may ask the user for a type/category first (form elicitation via `inputRequired`, `src/narrow.ts`, 2026-07-28 clients that declare form elicitation only; the answer only filters, never reorders; never use the push-style `elicitInput`, which the stateless handler cannot serve). Every tool needs `title`, `readOnlyHint`/`destructiveHint`, `outputSchema` + `structuredContent` (Anthropic directory requirements). Deploy by hand: `cd cloudflare-workers/mcp && npx wrangler deploy && node test/smoke.mjs https://mcp.aitmpl.com/mcp`. Docs: `docs-site/developers/mcp-server.mdx`; privacy: `/privacy#mcp-server`; catalog entry `mcps/devtools/aitmpl`.

### docs-monitor (DECOMMISSIONED 2026-07)

Monitored https://code.claude.com/docs hourly with Telegram notifications. **Deleted from Cloudflare** to free a cron-trigger slot for the newsletter worker (the account's free plan allows 5 cron triggers total). The code remains in `cloudflare-workers/docs-monitor/` and can be redeployed if a slot frees up (`npx wrangler deploy`).

### pulse (Weekly KPI Report)

Collects metrics from GitHub, Supabase, npm, and Google Analytics every Sunday at 14:00 UTC and sends a consolidated report via Telegram. The `RETURNING INSTALLERS` section calls the Supabase function `weekly_returning_installers()` (see API Architecture), so migration 005 must exist before a deploy. The `SPONSOR KIT` section (last 30 complete days: GA4 users, US share of users and of engaged sessions, home views, and per-placement impressions/clicks from `placement_report()`, migration 006) answers what sponsors ask before paying; `?source=sponsors&send=false` gives it on demand. See `dashboard/docs/sponsor-metrics.md`. The GA4 collector runs only with `?source=analytics`, and its two secrets were not set as of 2026-11-08.

**Architecture:** Single `index.js` file (no npm dependencies at runtime). All source collectors, formatter, and Telegram sender in one file.

**Cron:** `0 14 * * 0` (Sundays 14:00 UTC / 11:00 AM Chile)

```bash
cd cloudflare-workers/pulse
npm run dev          # Local dev
npx wrangler deploy  # Deploy

# Manual trigger
curl -X POST https://pulse-weekly-report.SUBDOMAIN.workers.dev/trigger \
  -H "Authorization: Bearer $TRIGGER_SECRET"

# Test single source
curl -X POST "https://pulse-weekly-report.SUBDOMAIN.workers.dev/trigger?source=github" \
  -H "Authorization: Bearer $TRIGGER_SECRET"

# Dry run (no Telegram)
curl -X POST "https://pulse-weekly-report.SUBDOMAIN.workers.dev/trigger?send=false" \
  -H "Authorization: Bearer $TRIGGER_SECRET"
```

**Secrets (Cloudflare):**
```bash
TELEGRAM_BOT_TOKEN          # Shared with docs-monitor
TELEGRAM_CHAT_ID            # Shared with docs-monitor
GITHUB_TOKEN                # GitHub PAT (public_repo scope)
SUPABASE_URL                # Supabase project URL
SUPABASE_SERVICE_ROLE_KEY   # Supabase service role key
TRIGGER_SECRET              # For manual /trigger endpoint
GA_PROPERTY_ID              # GA4 property ID (optional)
GA_SERVICE_ACCOUNT_JSON     # Base64 service account (optional)
```

**Graceful degradation:** Each source catches its own errors. Missing secrets or API failures show `⚠️ Unavailable` instead of crashing the report. Failed collectors are also reported to Sentry via `sentry.js` (see Error Tracking below).

### newsletter (Weekly Community Components Email) — PAUSED 2026-09-20

Composes and sends a simple weekly email via Resend featuring trending components (one Skill, Agent, MCP, Hook and Setting per send, in that fixed order). Selection is weighted-random by recent downloads and the copy (subject, catalog intro, per-component sentences, stats cited, closer) rotates from pools so no two emails read the same. Body is plain text plus a minimal HTML version (bold + underlined component titles, clickable component links). Data comes from the live `trending-data.json` + `components.json`.

**Delivery:** Resend **Broadcast** targeting the segment in `RESEND_SEGMENT_ID` — Resend injects the per-recipient unsubscribe link (`{{{RESEND_UNSUBSCRIBE_URL}}}` placeholder in the body) and manages the suppression list automatically. Replies go to `NEWSLETTER_REPLY_TO`. The segment is the safety gate: point it at a pilot segment for tests or the full-audience segment for community-wide sends. Open/click tracking is enabled on the `aitmpl.com` domain with tracking subdomain `track.aitmpl.com` (metrics per broadcast at resend.com/broadcasts). **The weekly send is paused** (2026-09-20) because the emails were reading as spam; the worker stays deployed and only the automatic send is off. `wrangler.toml` has `crons = []` (was `0 16 * * SUN`, a slot freed by decommissioning docs-monitor) and `NEWSLETTER_ENABLED = "false"` makes `scheduled()` a no-op, so restoring the trigger alone does not resume sending. Repo edits do not reach production: no GitHub Action deploys this worker, so a pause or a resume only lands via `npx wrangler deploy` from `cloudflare-workers/newsletter/`. `GET /preview?format=text` composes without sending and `POST /trigger` sends (`?send=false` for dry run) — both still work while paused.

```bash
cd cloudflare-workers/newsletter
npm run dev          # Local dev
npx wrangler deploy  # Deploy

# Preview content without sending (repeat to see the copy rotate)
curl "https://aitmpl-newsletter.SUBDOMAIN.workers.dev/preview?format=text" \
  -H "Authorization: Bearer $TRIGGER_SECRET"

# Real send: creates + sends a Broadcast to the segment in RESEND_SEGMENT_ID
curl -X POST "https://aitmpl-newsletter.SUBDOMAIN.workers.dev/trigger" \
  -H "Authorization: Bearer $TRIGGER_SECRET"
```

**Secrets (Cloudflare):** `RESEND_API_KEY` (full access — broadcasts/segments), `RESEND_SEGMENT_ID`, `NEWSLETTER_REPLY_TO`, `TRIGGER_SECRET`, `SENTRY_DSN` (optional). Public vars in `wrangler.toml [vars]`: `DASHBOARD_URL`, `RESEND_FROM_EMAIL` (`daniel.avila@aitmpl.com`), `NEWSLETTER_ENABLED` (currently `"false"` — the kill switch described above).

## Error Tracking (Sentry)

Free-tier Sentry, added to close the gap where automated cron/worker failures
were previously invisible. No official `@sentry/*` SDK is used anywhere —
every surface has its own tiny dependency-free client that posts directly to
the Sentry envelope API via `fetch()`, matching this repo's zero-dependency
worker style and avoiding Cloudflare Pages SSR friction with `@sentry/astro`.

**Status as of 2026-07-04: all 3 projects live and verified end-to-end** (each
confirmed with a manual test event returning HTTP 200 from Sentry and
appearing in its Issues dashboard).

- ✅ **Cloudflare Workers** (Sentry project `aitmpl-workers`) — `SENTRY_DSN`
  secret set on all 3 workers (`aitmpl-crons`, `pulse-weekly-report`,
  `claude-docs-monitor`) via `wrangler secret put SENTRY_DSN`.
- ✅ **Dashboard** (Sentry project `aitmpl-dashboard`) — `SENTRY_DSN` set as a
  Cloudflare Pages secret (`wrangler pages secret put SENTRY_DSN
  --project-name=aitmpl-dashboard`). Wired into `captureApiError()` calls in
  `health-check` and the three `track-*` endpoints.
- ✅ **CLI** (Sentry project `aitmpl-cli`) — the DSN is public by design
  (send-only, not a secret) and ships **hardcoded as the default** in
  `cli-tool/src/error-reporting.js` (`DEFAULT_SENTRY_DSN`, overridable via
  `CCT_SENTRY_DSN` for testing against a different project). Reporting
  itself stays **opt-in**: requires the end user to set
  `CCT_ERROR_REPORTING=true`, and always defers to the existing
  `CCT_NO_TRACKING`/`CCT_NO_ANALYTICS`/`CI` opt-outs.

**Not yet configured (any surface):** Sentry alert rules to Telegram,
and Cron Monitors dashboards for the workers' scheduled check-ins (the
`checkIn()` calls already send `in_progress`/`ok`/`error` events — a Monitor
just needs to be created in the Sentry UI with matching slugs:
`health-check`, `pulse-weekly-report`, `docs-monitor`).

**Files:** `cloudflare-workers/{crons,pulse,docs-monitor}/sentry.js` (workers),
`dashboard/src/lib/api/error-tracking.ts` (dashboard), `cli-tool/src/error-reporting.js` (CLI).

## Docs site (docs.aitmpl.com)

`docs-site/` is the Mintlify source of docs.aitmpl.com (new since 2026-11; the old site came from a Mintlify-managed private repo and fell behind every release). Mintlify builds it from `main` (Git settings: this repo, monorepo path `docs-site`); there is no GitHub Action deploy.

- Change the docs in the same PR as the CLI or catalog change they describe. `docs-ci.yml` fails a PR when an install example points at a missing component, a page mentions a flag removed in 1.31.0, a generated table is stale, or a link is broken.
- `snippets/cli-flags.mdx`, `snippets/removed-flags.mdx` and `snippets/component-counts.mdx` are generated by `python3 docs-site/scripts/generate_snippets.py` (needs `npm ci` in `cli-tool/`): never edit them by hand. `update-component-content.yml` refreshes the counts on `main`.
- Preview: `cd docs-site && npx mint dev`; checks: `python3 docs-site/scripts/check_docs.py`, `npx mint validate`, `npx mint broken-links`.
- Style follows aitmpl.com: accent `#d57455`, warm dark `#0b0b0a`, Geist, blocks logo (`docs.json`, `style.css`).

## Dashboard (www.aitmpl.com)

Astro + React + Tailwind dashboard serving both `www.aitmpl.com` and `app.aitmpl.com`. Clerk auth for user collections. Source lives in `dashboard/`. All API endpoints are Astro API routes in the same project.

### Architecture

- **Framework**: Astro 5 with React islands, Tailwind v4, `output: 'server'`, `@astrojs/cloudflare` adapter (`mode: 'directory'`)
- **Hosting**: Cloudflare Pages (project `aitmpl-dashboard`), SSR on Workers runtime
- **Auth**: Clerk (`window.Clerk` global, no ClerkProvider per island)
- **Data**: `components.json` and `trending-data.json` served from `dashboard/public/` (same-origin)
- **APIs**: All endpoints in `dashboard/src/pages/api/` (Astro API routes, no separate serverless project)

### Home page (`/`)

Prerendered shelves, computed at build time by `dashboard/src/lib/home-shelves.ts` (tests: `dashboard/tests/home-shelves.test.ts`) from `trending-data.json`, `components/{type}.json` and the `addedAt` of each `component-content` file: "Most installed this week" (unique installers in 7 days, one tab per type, because a mixed ranking is all skills), "Rising" (per-type minimum, hidden below 3), "New and already in use" (14 days, one per author or same-day batch, at least one install, so vendor batches cannot fill it), editorial `COLLECTIONS` (labelled "Picked by the maintainers" and a `/s/` link + one command). The hero counters (Downloads, Merged PRs, npm Installs; `lib/home-stats.ts`, odometer in `HomeStats.tsx`) are measured at build time: `trending-data.json` `globalStats.totalDownloads`, GitHub search (`GITHUB_TOKEN` if set) and api.npmjs.org per calendar year; a source that fails drops its counter, never a guess. Sponsored placements, SkillSpector and Harness Check never reach a shelf: the one paid slot is `HomeSponsored.tsx`, a labeled card above the shelves fed by `/api/ads/active` (inert while `PUBLIC_ADS_ENABLED` is off, `data-spot-surface="home"` when the ad has an id). No "browse by type" block: the sidebar already lists the types (Daniel, 2026-11-29). First shelf: "Companies" (Daniel, 2026-11-30; top 8 of `companies.json`, same order as `/companies/`, link to all); the sidebar lists Companies under Browse, after Plugins (count from `companies.json`).

### Company pages (`/companies/`, `/companies/{slug}/`)

Editorial pages that group every catalog component for one company: **From {company}** (official, proven by provenance: an external `source.json` repo in the company's GitHub orgs, its `author`, an MCP package under its npm scope or endpoint on its host, or an `upstream` entry linking the company's own repo) and **Built for {company}** (community, only through the manifest's `include` globs; never by name match). Curated manifests in `scripts/companies/{slug}.json` (see its README); `scripts/companies.py` (called by `generate_components_json.py`) writes `dashboard/public/companies.json` + `companies/{slug}.json`; pages prerender from them (`lib/companies.ts`, `CompanyMark.astro`). Listed only with >= 5 components, >= 1 official, >= 1,000 installs, unless the manifest's `listedBy` records a maintainer's decision to list it below the bar (Firecrawl, Daniel 2026-11-30). Order is official first, then installs: never paid, no sponsored slot; a sponsor or OSS-program relationship is stated on the page. The only exception is a labeled affiliate link (`dashboard/src/lib/affiliates.ts`: "Affiliate link" tag, `rel="sponsored"`, a commission note) on the company page and the pages of the components listed there; it never touches membership, order, search, the catalog JSON or Catalog API v1 (first: Firecrawl via Dub Partners, Daniel 2026-12-14). Logos are self-hosted in `public/companies/logos/` (Simple Icons CC0 or the company's own SVG, `fill="currentColor"`). Tests: `scripts/test_companies.py`, `dashboard/tests/companies.test.ts`.

### Featured Pages (`/featured/[slug]`)

Featured partner integrations shown on the dashboard homepage. Two files to edit:

**`dashboard/src/lib/constants.ts`** — `FEATURED_ITEMS` array. Each entry has:
- `name`, `description`, `logo`, `url` (`/featured/slug`), `tag`, `tagColor`, `category`
- `ctaLabel`, `ctaUrl`, `websiteUrl`
- `installCommand` — shown in the sidebar Quick Install box
- `metadata` — key/value pairs shown in the Details sidebar (e.g. `Components: '8'`)
- `links` — sidebar links list

**`dashboard/src/pages/featured/[slug].astro`** — Content for each slug rendered via `{slug === 'brightdata' && (...)}` blocks. Each block contains the full HTML content for that partner page.

**When adding a skill to a featured page:**
1. Add a new card `<div class="flex gap-3 ...">` inside the Skills Layer section of the relevant `{slug === '...'}` block
2. Update `installCommand` in `constants.ts` to include the new skill
3. Increment `metadata.Components` count in `constants.ts`

Current featured slugs: `brightdata`, `claudekit`, `braingrid`

### Cloudflare Pages Project Setup

A single Cloudflare Pages project (`aitmpl-dashboard`) serves all domains. Config lives in `dashboard/wrangler.toml`:

| Project | Domains | Root Directory | Build output |
|---------|---------|----------------|--------------|
| `aitmpl-dashboard` | `www.aitmpl.com`, `aitmpl.com` (redirect), `app.aitmpl.com` | `dashboard` | `dist` |

`wrangler.toml` sets `pages_build_output_dir = "./dist"`, `compatibility_flags = ["nodejs_compat"]`, and the `PUBLIC_*` build-time vars in `[vars]`. Secrets are set via the Cloudflare Dashboard or `wrangler pages secret put`.

### Deployment

Deploying = merging to `main`. The deployer agent (`.claude/agents/deployer.md`) only verifies and troubleshoots deploy runs. Manual deploy only when CI cannot: `cd dashboard && npm run build && npx wrangler pages deploy dist --project-name=aitmpl-dashboard`.

**CI/CD**: Pushes to `main` auto-deploy via GitHub Actions (`.github/workflows/deploy.yml`):
- Changes in `dashboard/**` trigger tests, a build and `wrangler pages deploy dist --project-name=aitmpl-dashboard`
- `prod-smoke-test.yml` then runs read-only checks of www.aitmpl.com and the published CLI (also daily)

**Auto-merge (agent PRs)**: an agent that opens a PR from a branch of this repo marks it ready and adds the `automerge` label. `.github/workflows/pr-gate.yml` (`All checks green`) waits for every other check on the head commit and fails if any failed or if the PR has unresolved review threads (so answer or fix every reviewer/bot finding and resolve its thread; it waits at least 5 min for comment-only bots such as greptile); when it passes, `.github/workflows/pr-automerge.yml` (`workflow_run`, so the copy on `main` runs) squash-merges the labelled PR and dispatches `update-component-content.yml` or `deploy.yml`, since a `GITHUB_TOKEN` merge triggers no push workflows. PRs touching `.github/**`, `cli-tool/src|bin/**`, `scripts/**`, the dashboard API and middleware (`dashboard/src/pages/api/**`, `dashboard/src/lib/api/**`, `dashboard/src/middleware*`, `dashboard/src/lib/github-api.ts`), deploy config (`dashboard/wrangler.toml`, `cloudflare-workers/*/wrangler.toml`, `astro.config.mjs`, `public/_headers`, `public/_redirects`) or any `package.json`/`package-lock.json`/`Cargo.toml`/`Cargo.lock` never auto-merge: they are merged by hand (the list is `MANUAL_PATHS` in both workflows; keep them identical). Add the `needs-human` label to any PR to keep a human on it; removing it re-runs the gate. There is no ruleset: one requiring the gate cannot exempt GitHub Actions in a personal repo, and the catalog bots push straight to `main`. Never label a fork PR or a security fix (those stay private until release). A re-run of a failed check, or resolving a thread without a new push, does not re-run the gate: re-run it, or remove and re-add the `automerge` label.

**Required GitHub Secrets** (Settings > Secrets > Actions):
- `CLOUDFLARE_API_TOKEN` — Cloudflare API token with Pages edit permission
- `CLOUDFLARE_ACCOUNT_ID` — Cloudflare account ID

### Environment Variables (Cloudflare)

`PUBLIC_*` vars are build-time and live in `dashboard/wrangler.toml` `[vars]` (and are also passed to the GitHub Actions build step). Everything else is a Cloudflare secret (`wrangler pages secret put <NAME>` or the Pages dashboard):

```bash
# Clerk
PUBLIC_CLERK_PUBLISHABLE_KEY=xxx   # [vars] — build-time
CLERK_SECRET_KEY=xxx               # secret

# Data
PUBLIC_COMPONENTS_JSON_URL=/components.json   # [vars] — build-time

# GitHub OAuth
PUBLIC_GITHUB_CLIENT_ID=xxx        # [vars] — build-time
GITHUB_CLIENT_SECRET=xxx           # secret

# Supabase (download tracking)
SUPABASE_URL=https://xxx.supabase.co        # secret
SUPABASE_SERVICE_ROLE_KEY=xxx               # secret

# Neon Database
NEON_DATABASE_URL=postgresql://user:pass@host/db?sslmode=require   # secret
```

### Known Issues & Solutions

**Off-canvas panels zoom out the whole site on iOS Safari**
- A closed `fixed` drawer translated off-screen widens the page iOS counts, and Safari zooms out every page (Chromium emulation never shows it; `overflow-x-hidden` on body does not help). Clip such panels inside a `fixed inset-0 overflow-hidden pointer-events-none` wrapper.

**Node built-ins in SSR**
- The Cloudflare Workers runtime does not expose Node's `fs`/`path`/etc. by default. `astro.config.mjs` enables `nodejs_compat` (via `wrangler.toml`) and externalizes `node:fs`, `node:path`, `node:url`, `node:stream` in SSR. Avoid adding new hard dependencies on Node-only APIs in server code.

**Security headers and CSP**
- `public/_headers` reaches only static files and prerendered pages; SSR pages get the same headers from `src/middleware.ts`. Both come from `src/lib/security-headers.ts` (`tests/security-headers.test.ts` fails if they drift). The CSP is `Content-Security-Policy-Report-Only` for now: violations go to `/api/csp-report`, which forwards each distinct directive + blocked origin to Sentry once per 6 h. A new third-party script, font, iframe or fetch origin must be added there.

**`react-dom/server` on Cloudflare**
- `astro.config.mjs` aliases `react-dom/server` to `react-dom/server.node` and marks `react-dom` as `noExternal` at build time so React SSR works on the Workers runtime. Don't remove this alias.

### Local Development

```bash
cd dashboard
npm install
npx astro dev --port 4321   # Dashboard + APIs at http://localhost:4321
```

## Data Files

### Component Catalog

- `docs/components.json` — Full generated catalog (source of truth), keeps `content` and `security` fields (needed by the legacy static site)
- `dashboard/public/components.json` — Dashboard copy, **without** `content`/`security` (lighter payload; dashboard doesn't need them)
- `dashboard/public/counts.json` — Per-type counts only (e.g. `{"agents": 421, ...}`), used by the sidebar/plugins pages instead of loading the full catalog
- `dashboard/public/components/{type}.json` — One file per component type (agents.json, commands.json, etc.), loaded on demand by `ComponentGrid.tsx` for the active tab
- `dashboard/public/search-index.json` — Flat array for `SearchModal.tsx`
- `dashboard/public/component-content/{type}/{slug}.json` — Full per-component content (incl. markdown body), fetched on demand when a component's detail view or PR flow needs it. Also carries `meta` for the GitHub-style component page: `files` (path, bytes, lines), `languages` (bytes), and `lastCommit` / `addedAt` read from one `git log` pass, which is why both catalog workflows check out full history (`fetch-depth: 0`, `filter: blob:none`); in a shallow clone the generator keeps each file's previous git fields
- `dashboard/public/trending-data.json` — Trending/download stats
- `dashboard/public/marketplace.json` — The `aitmpl` Claude Code marketplace built from `cli-tool/components/plugins/` (see "Plugins (the aitmpl marketplace)"); installed copies of Claude Code re-read it on `claude plugin marketplace update`, so treat its entry names as a public contract
- `dashboard/public/api/v1/` — **Catalog API v1, the public contract** (see below)

All of the above are served as static Cloudflare Pages assets. The catalog
files (`components.json`, `counts.json`, `components/*`, `search-index.json`,
`component-content/*`) use `max-age=300, stale-while-revalidate=3600`, so a
deploy reaches browsers within minutes; `trending-data.json` keeps 1 h (see
`dashboard/public/_headers`). With the old 24 h `max-age` a browser kept a
stale `components/{type}.json` for a day after a deploy while `counts.json`
was already new: the sidebar counted a component the grid could not find.

### Catalog API v1 (public contract)

Outside code reads the catalog (known: `profullstack/niche-db` reads
`docs/components.json` from raw.githubusercontent.com; our own
`mods/productivity/aitmpl` reads `components/{type}.json`, `counts.json` and
`trending-data.json` from www.aitmpl.com, and installed copies never update).
`/api/v1/` is the versioned surface for them: `catalog.json`,
`catalog/{type}.json`, `version.json` (sha256 for cheap polling),
`changes.json` (updated/removed components by `contentHash` diff against the previous run, read by mcp.aitmpl.com's MCP Events) and
`schema.json`, written by `scripts/catalog_api_v1.py` (called at the end of
`generate_components_json.py`) from `scripts/catalog_api_v1.schema.json`.
Docs page `/developers/catalog-api`; audit and design in
`docs/catalog-api-formalization.md`.

- **Within v1, changes are additive only.** Removing or renaming a field,
  changing a type, the `id` format or a URL needs `/api/v2/` with v1 kept for 6
  months. Record every format change in `docs/catalog-api/CHANGELOG.md`.
- Adding a field: add it to the schema (`$defs.component`, also `required`),
  bump `SCHEMA_VERSION` minor, add a changelog entry. The writer refuses
  undeclared fields and validates every run (fatal in CI, where `jsonschema`
  is installed); `catalog-api-v1.yml` runs the tests on PRs.
- Never add sponsored/placement data to v1, and never order it by anything but `id`.
- `generatedAt` only moves when the components changed, so a no-op run stays byte-identical.
- The legacy files stay the site's own data, but treat their current shape as
  frozen in practice (installed `/aitmpl` mods read them), and do not delete
  `docs/components.json` in a legacy-site cleanup: niche-db reads it.

### Data Flow

1. `scripts/generate_components_json.py` scans `cli-tool/components/`
2. Generates `docs/components.json` (full, with `content`/`security`) and the split dashboard artifacts (`dashboard/public/components.json`, `counts.json`, `components/{type}.json`, `search-index.json`, `component-content/{type}/{slug}.json`) — these two writes are decoupled, so the dashboard payload stays lean without touching the legacy catalog — then the Catalog API v1 files under `dashboard/public/api/v1/`
3. Dashboard islands (`ComponentGrid.tsx`, `SearchModal.tsx`, `Sidebar.astro`, `SendToRepoModal.tsx`) load the split artifacts instead of the full catalog
4. `scripts/generate_trending_data.py` writes only `docs/trending-data.json`; `update-json-data.yml` copies it to `dashboard/public/trending-data.json`, which is the one `TrendingView.tsx` and the home counters actually fetch. Besides the per-type rankings it writes `clientSplit` (last 30 days of agent / human / script / unknown installs per day, top agents and Claude Code entrypoints), which the "Agents vs humans" tab (`AgentSplitView.tsx`, `/trending#agents`) renders; it refreshes with the daily cron
   - **Unique installers on /trending:** the generator also reads one row of `trending_installer_summary` (Supabase, `database/migrations/007_supabase_trending_installer_summary.sql`, applied by hand; pg_cron refreshes it at 02:30 UTC because the anon key cannot read `ip_address` and the all-time count takes ~25 s) and writes `installers` (all-time unique installers + monthly cumulative series, active/previous/returning installers over rolling 7-day windows, components added this month) and `rising` (catalog components with >= 25 installers this week and +25% or new; same rule as `isRising()` in `dashboard/src/lib/trending-share.ts`). With the row the lists rank by `installersWeek`; without it (migration missing, cron stale > 7 days) the page falls back to downloads. Installer = IPv4 or IPv6 /64 after dropping IP-days with > 50 rows, as in 005. Share links go to `/trending/{type}/{path}` (SSR, noindex, 302 to the component page once it leaves the lists) with an OG card from `generate-og-images.mjs`; README badges are static `public/badge/{type}/{path}.svg` from `dashboard/scripts/generate-badges.mjs` (all-time installs, rebuilt every deploy). Never mix sponsored placements into these lists.
5. Download tracking via `/api/track-download-supabase`

### Jobs board

`scripts/generate_claude_jobs.py` runs in `update-json-data.yml` (daily) and writes `claude-jobs.json` to `docs/` and `dashboard/public/` (read by `JobsView.tsx`). Company boards are listed in `scripts/jobs_ats_boards.json`; new boards are discovered with Firecrawl (`FIRECRAWL_API_KEY`) and Exa (`EXA_API_KEY`), each only when its Actions secret is set, and persisted in `docs/claude-jobs-discovered-boards.json`. Only postings that say "Claude Code" are kept.

### Certifications

`scripts/generate_certifications.py` (same daily workflow) refreshes `dashboard/public/certifications.json` from `scripts/certifications_sources.json`; entries with `source: "manual"` are never touched. `certifications-discovery.yml` (Mondays, `EXA_API_KEY`) runs `scripts/discover_certifications.py` and keeps one issue, "AI certifications and courses to review", with candidates that are not listed. It never edits the catalog: a maintainer adds what is worth listing and puts the rest in `ignore` of `scripts/certifications_discovery.json`.

### Plugins & Marketplaces Catalog

- `scripts/generate_plugins_json.py` — scans the repos listed in `REPOS` via the `gh` CLI (needs `gh auth login`) and writes `dashboard/public/plugins.json`. This is a **manual, offline step** — it does not run during `npm run build` or CI/CD, so re-running it never affects deploy time.
- For each marketplace it records `plugins_list[].components` (counts per type) and `plugins_list[].components_items` (`{name, description}` per command/agent/skill/hook/mcp/lsp, description parsed from the item's frontmatter). The dashboard's `/plugins/[slug].astro` page renders this through `MarketplacePluginsList.tsx`, which shows a search box and a "view details" modal per plugin.
- **`max_local_scans = 50`** in `extract_marketplace_plugins_detail()` caps how many *locally-sourced* plugins (i.e. `source: "./plugins/..."` within the marketplace's own repo) get scanned for real component names/descriptions, per marketplace, to bound GitHub API calls. Plugins beyond that cap (or plugins hosted in an external repo, which are never scanned) fall back to showing only tag badges in the modal, with no itemized breakdown — this is a graceful degradation, not an error.
  - As of 2026-07-11, `anthropics/claude-plugins-official` alone has 51 locally-sourced plugins (out of 255 total), i.e. already at the edge of this cap. Bump `max_local_scans` if more complete coverage is needed — GitHub's rate limit (5000 req/hour authenticated) is not the constraint, wall-clock run time is (each item now costs 1 extra API call to fetch its file content for the description).

### Legacy Static Site (docs/)

The `docs/` directory contains the old static HTML site (no longer deployed to www). GitHub Pages still builds it from repository settings and publishes it at `davila7.github.io/claude-code-templates`; nothing in production depends on that, and every article canonicalises to `aitmpl.com`. Exception: `docs/components.json` is read by external code from raw.githubusercontent.com (see Catalog API v1), so keep generating it. Blog articles in `docs/blog/` are still referenced externally.

### Blog Article Creation

Use the CLI skill to create blog articles:

```bash
/create-blog-article @cli-tool/components/{type}/{category}/{name}.json
```

This automatically:
1. Generates AI cover image
2. Creates HTML with SEO optimization
3. Updates `docs/blog/blog-articles.json`

**The site does not serve `docs/blog/`.** Since 2026-12-01 the blog renders inside
the dashboard layout (`dashboard/src/pages/blog/index.astro` and `[slug].astro`,
parsing in `dashboard/src/lib/blog.ts`, tests in `dashboard/tests/blog.test.ts`).
The skill writes only the `docs/` copy, so after creating an article mirror it:

- `docs/blog/{id}/index.html` → `dashboard/src/blog/{id}/index.html` (the article source)
- `docs/blog/assets/{id}-cover.*` → `dashboard/public/blog/assets/`
- the new entry of `docs/blog/blog-articles.json` → `dashboard/public/blog/blog-articles.json` (keep both identical)

The page keeps the article's own `<title>`, description, canonical, Open Graph
image and JSON-LD, and takes the body from `.article-content-full`; the old
header, footer, inline styles, scripts, newsletter form and catalog banner are
dropped and the site's tokens style it. Code blocks are highlighted at build
time. Mermaid `graph`/`flowchart` diagrams are parsed at build time into an
animated HTML flow drawn with the site's tokens (`parseMermaidFlow`/`renderFlow`,
`.blog-flow`, play/pause, paused under reduced motion; "Copy as Markdown" gives the
mermaid source back); any other diagram type falls back to mermaid (pinned 10.9.8,
themed from the tokens). Cover images are not shown any more: the banners on
`/blog/` and the "In this article" strip are drawn by `BlogBanner.astro` from the
components the article's `npx claude-code-templates@latest` lines install
(`articleComponents`), and `og:image` is a card rendered by
`scripts/generate-og-images.mjs` at `/og/blog/{id}.png` (same cream style as the
site's other OG cards). The skill's AI cover image is no longer needed.
Articles are always served at `/blog/{id}/` (a canonical without the slash is
rewritten). An article missing from `blog-articles.json` still gets its page and
sitemap entry but is not listed on `/blog/`.

## Rust CLI (`cli-rust/`): in backlog

Daniel's call (2026-10-28): the Rust port is in the backlog until he picks it up
again. Do not take it into account: no parity work, no mentions of it as a gap
or follow-up in PRs, plans or replies, and no changes to it, unless he asks.

## Code Standards

### Path Handling
- Use relative paths: `.claude/scripts/`, `.claude/hooks/`
- Never hardcode absolute paths or home directories
- Use `path.join()` for cross-platform compatibility

### Naming Conventions
- Files: `kebab-case.js`, `PascalCase.js` (for classes)
- Functions/Variables: `camelCase`
- Constants: `UPPER_SNAKE_CASE`
- Components: `hyphenated-names`

### Error Handling
- Use try/catch for async operations
- Provide helpful error messages
- Log errors with context
- Implement fallback mechanisms

## Testing

```bash
npm test                                   # Root: only the version-sync check + its test
cd dashboard && npm test                   # Dashboard unit tests (dashboard-ci.yml on PRs)
cd cli-tool && npm test                    # CLI Jest suite (also test:watch, test:coverage); long red and not run in CI
cd cli-tool/components/mods && npx -y -p typescript@5 tsc -p tsconfig.json  # Mods typecheck (mods-typecheck.yml)
```

## Common Issues

**API endpoint returns 404 after deploy**
- API routes must be in `dashboard/src/pages/api/` as Astro API routes
- Export named HTTP methods: `export const POST: APIRoute`, `export const GET: APIRoute`

**Download tracking not working**
- Check Cloudflare Pages logs: `npx wrangler pages deployment tail --project-name=aitmpl-dashboard`
- Verify environment variables / secrets in the Cloudflare Pages dashboard
- Test endpoint manually with curl

**Components not updating on website**
- Run `python scripts/generate_components_json.py` (writes both `docs/components.json` and the split `dashboard/public/` artifacts directly — no manual copy step)
- Deploy, then wait up to 5 min or hard-reload (catalog JSON is browser-cached 5 min, see `dashboard/public/_headers`)

## Important Notes

- **Component catalog**: Always regenerate after adding/modifying components
- **API tests**: Required before production deploy (breaks download tracking)
- **Secrets**: Never commit API keys (use environment variables)
- **Paths**: Use relative paths for all project files
- **Backwards compatibility**: Don't break existing component installations
