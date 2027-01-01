# Migration runbooks

Each runbook has the same shape: **prepare → build on Cloudflare in parallel → copy data → verify →
cut over → keep the old side as rollback**. Nothing in the source provider is deleted by this skill.
Commands use `npx wrangler`; check the flags with `npx wrangler <cmd> --help` on the installed
version before running them, since wrangler changes often.

Before any runbook:

```bash
npx wrangler whoami                         # logged in? which account?
git switch -c migrate/cloudflare            # all code changes on a branch
```

If `whoami` fails: interactive → `npx wrangler login`; CI/agent → set `CLOUDFLARE_API_TOKEN`
(and `CLOUDFLARE_ACCOUNT_ID` when the token sees several accounts). Never print the token.

## 1. Static site or SPA → Workers static assets

1. Add `wrangler.jsonc`:
   ```jsonc
   {
     "name": "<project>",
     "compatibility_date": "<today, YYYY-MM-DD>",
     "assets": { "directory": "./dist", "not_found_handling": "single-page-application" }
   }
   ```
   (`"404-page"` instead of SPA fallback for multi-page sites.)
2. Port redirects/headers: Netlify `_redirects`/`_headers` work as-is in the assets directory;
   convert `vercel.json` `redirects`/`headers`/`rewrites` to those files.
3. `npm run build && npx wrangler deploy` → test on the `*.workers.dev` URL.
4. Cut over: add the custom domain under the Worker (Settings → Domains & Routes, or `routes` with
   `custom_domain: true`) once the zone is on Cloudflare DNS (runbook 9).

Official guides: Vercel, Netlify, Firebase Hosting, GitHub Pages and Pages → Workers under
<https://developers.cloudflare.com/workers/static-assets/migration-guides/>.

## 2. Framework app (SSR) → Workers

1. Install the framework's Cloudflare adapter (Astro `@astrojs/cloudflare`, SvelteKit
   `@sveltejs/adapter-cloudflare`, Nuxt preset `cloudflare_module`, React Router / Remix
   Cloudflare template, Next.js: vinext (`npx vinext check`, then `npx vinext init`) or
   `@opennextjs/cloudflare`).
2. Enable `"compatibility_flags": ["nodejs_compat"]` if any dependency needs Node APIs.
3. Replace `process.env.X` reads in server code with bindings where the adapter requires it; put
   secrets in with `npx wrangler secret put X` (the user types the value) and local values in
   `.dev.vars` (gitignored).
4. Replace platform SDKs found by the scan: `@vercel/kv` → KV binding, `@vercel/blob` → R2 binding,
   `@vercel/og` → `workers-og` or Satori in a Worker, `vercel.json` crons → `triggers.crons` +
   a `scheduled()` handler.
5. `npx wrangler dev` locally, then `npx wrangler versions upload` (preview URL) or
   `npx wrangler deploy` to `workers.dev`. Compare pages and API responses against production.

## 3. Functions / Express API → Worker

- Small APIs: rewrite routes in Hono (`app.get(...)`, `export default app`).
- Large Express/Koa apps: keep the app, enable `nodejs_compat` with a compatibility date after
  2025-08-15, and export `httpServerHandler` from `cloudflare:node` around the server. Then fix each
  `fs`, `child_process` and native-module flag from the scan.
- Anything left that needs a process or disk → Containers.

## 4. Turso / SQLite → D1

Dumps hold production data: keep them outside the repository and delete them once counts match.

```bash
WORK=$(mktemp -d)                                         # never inside the project
turso db shell <db> .dump > "$WORK/dump.sql"              # or: sqlite3 local.db .dump > "$WORK/dump.sql"
npx wrangler d1 create <db>                               # add the binding it prints to wrangler.jsonc
# D1 rejects BEGIN/COMMIT and some PRAGMAs in imports: strip them
grep -v -E '^(BEGIN TRANSACTION|COMMIT|PRAGMA)' "$WORK/dump.sql" > "$WORK/d1.sql"
npx wrangler d1 execute <db> --remote --file="$WORK/d1.sql"
npx wrangler d1 execute <db> --remote --command="SELECT name FROM sqlite_master WHERE type='table'"
rm -rf "$WORK"                                            # after the row counts match
```

Verify row counts table by table against the source. Swap `@libsql/client` calls for the D1 binding
(`env.DB.prepare(...).bind(...).all()`), or switch the ORM driver (Drizzle `drizzle-orm/d1`,
Prisma `@prisma/adapter-d1`). For a zero-downtime move, freeze writes (maintenance flag), take the
final dump, import, switch, unfreeze.

## 5. Postgres → Hyperdrive (keep the database)

Ask the user to run this in their own terminal (the connection string holds the password and
would end up in the process list and your transcript):

```bash
npx wrangler hyperdrive create <name> --connection-string="<their connection string>"
```

Add the binding, connect with `postgres`/`pg` using `env.HYPERDRIVE.connectionString`, keep
`nodejs_compat`. Supabase: use the direct (or session pooler) connection string, not the
transaction pooler. Nothing else changes: this is the safe default for Postgres.

## 6. Postgres → D1 (only when the plan chose it)

1. Inventory: `pg_dump --schema-only`, list extensions, enums, triggers, functions, RLS policies.
   Any of these is a line item in the plan.
2. Translate the schema to SQLite types; move RLS rules into Worker code (every query filtered by the
   authenticated user).
3. Export data per table as CSV or INSERTs into a `mktemp -d` folder outside the repository, transform types (booleans → 0/1, `jsonb` → TEXT with
   `json_*` functions, timestamps → ISO TEXT or integers), import in batches.
4. Run the app's test suite against D1 locally (`wrangler dev` uses a local D1) before any cutover.

## 7. Object storage → R2

```bash
npx wrangler r2 bucket create <bucket>
```

- Bulk copy: Super Slurper (dashboard → R2 → Data Migration) from S3, GCS or S3-compatible sources.
- Gradual: Sippy on the bucket so objects copy on first read; reads keep working during the move.
- Code: change the S3 client endpoint to `https://<account_id>.r2.cloudflarestorage.com`, region
  `auto`, R2 access keys; or use the R2 binding inside Workers.
- Public files: attach a custom domain to the bucket (not the `r2.dev` URL, which is rate limited
  and for development).
- Verify object count and total bytes match before pointing traffic at R2.

## 8. Redis / KV / queues / realtime

- Cache keys → KV namespace (`npx wrangler kv namespace create <name>`); warm nothing, let it fill.
- Counters/locks/rate limits → a Durable Object class or the Rate Limiting binding.
- BullMQ/SQS → `npx wrangler queues create <name>`, producer binding + `queue()` consumer handler.
- Pusher/Socket.IO → Durable Object per room with the WebSocket hibernation API; run both
  transports side by side behind a flag during the switch.

## 9. DNS to Cloudflare (always last, always confirmed)

1. Lower TTLs at the current DNS host to 300 s, 24–48 h before.
2. Add the zone in Cloudflare; review the imported records line by line against the old zone
   (MX, SPF/DKIM/DMARC TXT, verification TXTs, CAA). Missing mail records break email.
3. If DNSSEC is on at the registrar, turn it off and wait for the DS TTL to expire.
4. Change nameservers at the registrar to the pair Cloudflare assigned. Watch with
   `dig NS <domain> +short` and `dig <domain> @1.1.1.1`.
5. Re-enable DNSSEC from Cloudflare, add the DS record at the registrar.

## Verification checklist (every cutover)

- [ ] Smoke test of the critical paths on the Cloudflare URL (sign-in, checkout, uploads, webhooks).
- [ ] Webhook senders (Stripe, GitHub, auth providers) point to URLs that resolve to the new stack.
- [ ] Secrets set with `wrangler secret put`, none in `wrangler.jsonc` or git.
- [ ] Row/object counts match the source.
- [ ] `npx wrangler tail` shows no exceptions under real traffic for 30 min.
- [ ] Rollback written down: which DNS record / env var to flip back, and the old stack still running.
- [ ] Decommission date for the old provider agreed with the user (the user deletes; this skill does not).
