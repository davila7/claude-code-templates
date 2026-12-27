# Service map: what moves to which Cloudflare product

Use this to fill the "Target" and "Verdict" columns of the plan. Verdicts:

- **Move**: a direct equivalent exists; mostly config and SDK swaps.
- **Move + rewrite**: an equivalent exists but code or data model must change.
- **Hybrid**: keep the provider, put Cloudflare in front (Hyperdrive, CDN, Workers as an API layer).
- **Keep**: no equivalent, or moving gains nothing. Say so; it builds trust in the rest of the plan.

Effort: **S** under a day, **M** a few days, **L** a week or more. Always add data-migration time
separately.

## Hosting and compute

| From | To | Verdict | Effort | Watch out for |
|---|---|---|---|---|
| Static site anywhere (GitHub Pages, Netlify, Vercel, S3+CloudFront, Firebase Hosting) | Workers static assets | Move | S | Redirects and headers files (`_redirects`, `_headers` work on Workers assets); SPA fallback (`not_found_handling = "single-page-application"`). Static requests are free and unlimited. |
| Cloudflare Pages | Workers static assets | Move (optional) | S | Cloudflare now points new projects to Workers; Pages keeps working. Only move if the user wants Workers-only features (Durable Objects, Cron on the same script). |
| Next.js on Vercel | Workers via vinext (beta, Cloudflare's current guide) or the OpenNext adapter `@opennextjs/cloudflare` | Move + rewrite | M | Run `npx vinext check` first. ISR needs an incremental cache (R2/KV). `next/image` optimization is partial: use Cloudflare Images or a loader. `@vercel/og` (→ `workers-og` or Satori + resvg-wasm), `@vercel/analytics` (→ Web Analytics), Edge Config (→ KV), `vercel.json` crons (→ Cron Triggers) need replacements. Node-only libraries need `nodejs_compat`. |
| Astro, SvelteKit, Nuxt, Remix / React Router, TanStack Start, Hono | Workers with the framework's Cloudflare adapter | Move | S–M | Swap the adapter, move env access to bindings (`env.X` / `platform.env`), check SSR-only Node APIs. |
| Netlify / Vercel Functions, AWS Lambda behind API Gateway, Supabase Edge Functions (Deno) | Workers | Move + rewrite | S–M | Handler signature becomes `fetch(request, env, ctx)`. Deno-specific imports (`npm:`/`jsr:` URLs, `Deno.env`) must change. Lambda layers, VPC access and >128 MB memory do not exist on Workers. |
| Express / Fastify / Koa / NestJS API | Workers with Hono (rewrite routes) or Express via `nodejs_compat` + `httpServerHandler` | Move + rewrite | M | `app.listen()` goes away. Check every flagged `fs`, `child_process`, native module. |
| Long-running server, background worker, anything that needs a process, a filesystem, a native binary or a non-JS runtime (Python/Go/Ruby/PHP app, ffmpeg, Puppeteer with custom Chrome) | Cloudflare Containers (driven from a Worker) | Move + rewrite | M–L | Paid plan only; billed per 10 ms of provisioned memory/disk and active CPU; egress is charged (unlike R2). Compare against the current VM honestly: a busy always-on box can be cheaper on a VPS. Headless Chrome alone: Browser Rendering. |
| Cron jobs (Vercel crons, GitHub Actions schedules, node-cron, Heroku Scheduler, EventBridge) | Cron Triggers | Move | S | Free plan: 5 per account; Paid: 1,000. UTC only. Paid CPU limit: 30 s default (raisable to 5 min) for intervals under 1 hour, 15 min for intervals of 1 hour or more. Longer work belongs in Workflows or a Queue consumer. |
| Multi-step jobs (Inngest, Trigger.dev, Step Functions, Temporal-light uses) | Workflows | Move + rewrite | M | Durable steps with retries and sleeps; rewrite each step as `step.do()`. |

## Data

| From | To | Verdict | Effort | Watch out for |
|---|---|---|---|---|
| Turso / libSQL, any SQLite | D1 | Move | S–M | Same SQL dialect, the easiest database move. Export with `turso db shell <db> .dump`, import with `wrangler d1 execute <db> --remote --file`. 10 GB hard cap per database; split per tenant if larger. Vector columns / libSQL extensions do not carry over (use Vectorize). |
| Postgres (Supabase, Neon, RDS, Railway, Render) **kept as Postgres** | Hyperdrive in front of the existing database | Hybrid | S | Lowest-risk option: no data move, pooled connections and query caching from Workers. Does not reduce the database bill. Only for SQL-driver access (`pg`, `postgres`, Prisma, Drizzle): `supabase-js` / Neon's HTTP driver already work from Workers without it. Recommend this first when the database is large, uses Postgres features (extensions, PostGIS, pgvector, RLS, triggers, LISTEN/NOTIFY), or the savings are small. |
| Postgres **moved to** D1 | D1 | Move + rewrite | L | Only for small schemas (well under 10 GB) without Postgres-only features. Types (`jsonb`, arrays, `uuid`, `timestamptz`, enums), `SERIAL`, `RETURNING` nuances, RLS policies and stored procedures all need rework; RLS logic moves into Worker code. Each D1 database runs one query at a time: check peak QPS × query time. Prisma and Drizzle both have D1 drivers. |
| MySQL / PlanetScale | Hyperdrive (keep) or D1 (rewrite) | Hybrid / Move + rewrite | S / L | Same reasoning as Postgres. |
| MongoDB, DynamoDB, Firestore | Keep (Hyperdrive does not apply), or D1 / Durable Objects with a data-model rewrite | Keep / Move + rewrite | L | No document database on Cloudflare. Only propose the rewrite if the cost gap is large and the data model is simple. |
| Redis as a cache (Upstash, Vercel KV, ElastiCache) | Workers KV | Move + rewrite | S–M | KV is eventually consistent (changes can take up to ~60 s to reach every location) and has no data structures, TTL per key only. Fine for cache, sessions, flags. |
| Redis for counters, rate limits, locks, queues, pub/sub, leaderboards | Durable Objects (strongly consistent) or the Rate Limiting binding; BullMQ → Queues | Move + rewrite | M | Atomic operations live inside one Durable Object. The Rate Limiting binding counts per Cloudflare location (approximate, not global): fine for abuse protection, not for billing quotas. Check its pricing page before counting it as free. |
| Vercel Edge Config | KV | Move | S | |
| Supabase Realtime, Pusher, Ably, Socket.IO, Liveblocks-style rooms | Durable Objects with WebSocket hibernation (or PartyKit-style libraries) | Move + rewrite | M | One object per room/channel. Postgres change-data-capture (Supabase "postgres_changes") has no drop-in; emit events from the write path instead. |
| Pinecone, Qdrant, Weaviate, pgvector | Vectorize | Move + rewrite | M | Re-insert vectors (same embedding model) via the Vectorize API; metadata filtering exists but query syntax differs. |
| Algolia / Meilisearch / Typesense | AI Search (RAG over R2) for semantic search; keep the provider for faceted/typo-tolerant product search | Keep / Move + rewrite | M | Not a like-for-like replacement for faceted search. |

## Files and media

| From | To | Verdict | Effort | Watch out for |
|---|---|---|---|---|
| AWS S3, GCS, Azure Blob, Supabase Storage, Vercel Blob, Netlify Blobs, UploadThing, DigitalOcean Spaces | R2 | Move | S–M | S3-compatible API: usually only endpoint + keys change (`https://<account_id>.r2.cloudflarestorage.com`, region `auto`). Bulk copy with Super Slurper, or Sippy to copy on first read and avoid paying source egress all at once. **Zero egress is usually the biggest saving in the whole plan.** Presigned URLs work; S3 features like Object Lock modes, Glacier tiers or event notifications differ (R2 has event notifications to Queues). |
| Cloudinary, imgix, ImageKit, `next/image` optimization | Cloudflare Images (transformations on any image, or stored images) | Move + rewrite | M | Rewrite image URLs/loaders. Price per unique transformation: fetch live pricing. |
| Mux, Vimeo OTT, video on S3 | Stream | Move + rewrite | M | Price per minute stored and delivered: fetch live pricing. |

## Platform services

| From | To | Verdict | Effort | Watch out for |
|---|---|---|---|---|
| OpenAI / Anthropic / other LLM APIs | AI Gateway in front of the same provider (caching, rate limits, logs, fallbacks) | Hybrid | S | Does not replace the model provider; it adds caching and visibility. Workers AI is an option for open models, not a drop-in for frontier models. |
| SQS, BullMQ, QStash | Queues | Move + rewrite | M | At-least-once delivery, batches, dead-letter queues. |
| Google reCAPTCHA, hCaptcha | Turnstile | Move | S | Free; swap the widget and server-side verify call. |
| Auth0, Clerk, Supabase Auth, Firebase Auth | **Keep** in most plans; self-hosted Better Auth / Auth.js on D1 if the user wants it | Keep / Move + rewrite | L | Cloudflare has no hosted end-user auth product. Migrating users means password-hash export (not always possible), OAuth app re-registration and session invalidation. Only propose it when the auth bill is a real line item. Cloudflare Access (Zero Trust) protects internal/admin apps, not customer sign-in. |
| SendGrid, Postmark, SES, Resend | Keep, or Cloudflare Email Sending for transactional mail | Keep / Move | S | Check the current state of Cloudflare's email product (it was transactional-only at launch, without open/click tracking). Inbound mail → Email Routing + Email Workers. |
| DNS at the registrar / Route 53 / other DNS | Cloudflare DNS (free) | Move | S | Lower TTLs 24–48 h before, import records, verify every record (MX, TXT/SPF/DKIM/DMARC, verification TXTs), then switch nameservers. DNSSEC must be disabled at the registrar before the switch and re-enabled after. |
| CloudFront, Fastly, Akamai | Cloudflare CDN + Cache Rules | Move | S–M | Translate cache behaviors and edge functions (CloudFront Functions / Lambda@Edge → Workers or Snippets). |
| WAF / DDoS from AWS Shield, Imperva | Cloudflare WAF (managed rules need Pro or higher), DDoS (included on every plan) | Move | S | |
| Vercel Analytics, Plausible, GA for basic traffic | Web Analytics (free, no cookies) | Move | S | Fewer features than product analytics; keep PostHog/GA if they use funnels or events. |
| Datadog / Logtail for edge logs | Workers Logs, Tail Workers, Logpush | Move | S | |

## What Workers cannot do (say it in the plan when it applies)

- 128 MB memory per isolate; no persistent local disk; no child processes.
- CPU time: 10 ms per invocation on Free; 30 s default and up to 5 min on Paid (wall time while waiting on I/O is not billed).
- Six simultaneous outgoing connections per invocation (waiting for headers).
- Native Node addons do not load (sharp, bcrypt, canvas, better-sqlite3, Prisma's binary engine): use the WASM/JS alternatives (`bcryptjs`, Prisma's D1/driver adapters, Cloudflare Images instead of sharp) or Containers.
- TCP to arbitrary hosts works through `connect()`; inbound non-HTTP protocols need Spectrum (Enterprise for most ports).
