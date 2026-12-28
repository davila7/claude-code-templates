# Pricing reference

List prices in USD, before tax. They change: before you show the user a final number, fetch the
official page for every product in the plan (WebFetch, or ask the user to paste it) and update
`scripts/estimate_cost.py` `PRICES` (or pass `--prices`) if anything differs. If you cannot check,
say in the plan that the figures come from this table and may be out of date.

## Cloudflare

Official pages: <https://developers.cloudflare.com/workers/platform/pricing/>,
<https://developers.cloudflare.com/r2/pricing/>, <https://developers.cloudflare.com/workers-ai/platform/pricing/>,
<https://developers.cloudflare.com/containers/pricing/>, <https://www.cloudflare.com/plans/>.

**Workers Paid is USD 5/month per account** and unlocks the included amounts below for every
product at once. Most small projects land at exactly USD 5.

| Product | Free plan | Included on Paid | Paid overage |
|---|---|---|---|
| Workers requests | 100,000/day | 10M/month | USD 0.30 per M |
| Workers CPU time | 10 ms per invocation | 30M CPU ms/month | USD 0.02 per M CPU ms |
| Static assets | unlimited, free | unlimited, free | — |
| KV | 100k reads, 1k writes/day, 1 GB | 10M reads, 1M writes, 1M deletes, 1M lists, 1 GB | USD 0.50/M reads, USD 5/M writes/deletes/lists, USD 0.50/GB-month |
| D1 | 5M rows read, 100k written/day, 5 GB | 25B rows read, 50M written, 5 GB | USD 0.001/M read, USD 1/M written, USD 0.75/GB-month |
| Durable Objects | 100k requests/day, 13,000 GB-s/day, SQLite storage 5 GB | 1M requests, 400,000 GB-s, 5 GB | USD 0.15/M requests, USD 12.50/M GB-s, USD 0.20/GB-month |
| Queues | 10,000 ops/day, 24 h retention | 1M ops | USD 0.40/M ops |
| Hyperdrive | 100,000 queries/day | unlimited | — |
| Vectorize | 30M queried dims, 5M stored dims | 50M queried, 10M stored | USD 0.01/M queried, USD 0.05 per 100M stored |
| Workers AI | 10,000 neurons/day | same free allocation | USD 0.011 per 1,000 neurons |
| R2 Standard | 10 GB-month, 1M Class A, 10M Class B (on any plan) | same | USD 0.0185/GB-month ⚠️, USD 4.50/M Class A, USD 0.36/M Class B, **egress free** |
| R2 Infrequent Access | — | — | USD 0.01/GB-month, USD 9/M A, USD 0.90/M B, USD 0.01/GB retrieval, 30-day minimum |
| Containers | not available | 25 GiB-h memory, 375 vCPU-min, 200 GB-h disk | per second (see page); egress USD 0.025/GB in NA/EU after 1 TB |
| DNS, CDN, DDoS, Universal SSL, Web Analytics, Turnstile | free | free | — |

⚠️ R2 Standard storage is USD 0.015/GB-month until 2027-01-01, then USD 0.0185 for new
subscriptions; existing pay-as-you-go subscriptions keep USD 0.015 until 2027-03-15. Estimates use
USD 0.0185 because a migration finishes after that date; pass the lower rate with `--prices` if
the user's account still has it.

Notes for the estimate:

- Only dynamic requests count as Worker requests. A static site with a few API routes is mostly free.
- CPU time is not wall time: waiting on a database or fetch costs nothing. Typical: 1–5 ms for a JSON
  API, 10–50 ms for SSR of a heavy React page. Mark the figure as an assumption unless measured
  (Workers dashboard or `wrangler tail` after a preview deploy gives real numbers).
- WebSocket messages to a Durable Object are billed 20 messages = 1 request.
- ⚠️ Cloudflare zone plans (Pro about USD 20–25/month per domain, Business more) are separate
  from Workers Paid and only needed for features like WAF managed rules or image Polish.

## Common source providers

Fetch the live page for any provider not listed here, and for these before the final number.

| Provider | Official page | What usually drives the bill |
|---|---|---|
| Vercel | <https://vercel.com/pricing> | Pro USD 20 per developer seat/month with USD 20 usage credit; Functions USD 0.60/M invocations + active CPU (from USD 0.128/CPU-hour) + provisioned memory; Blob from USD 0.023/GB; bandwidth/edge requests under the Pro flat-rate CDN. Seats are often the real cost for teams. |
| Supabase | <https://supabase.com/pricing> | Pro USD 25/month per org incl. USD 10 compute credit (one Micro). Every extra project pays its own compute (Micro USD 10, Small USD 15, Medium USD 60). Egress USD 0.09/GB after 250 GB, storage USD 0.0213/GB after 100 GB, disk USD 0.125/GB after 8 GB, MAU USD 0.00325 after 100k. **Several small projects = several compute bills**: often the whole saving. |
| Turso | <https://turso.tech/pricing> | Developer USD 4.99/month, Scaler USD 24.92/month (annual billing); overage on rows read/written and storage. |
| Neon | <https://neon.com/pricing> | Launch: USD 0.106/CU-hour + USD 0.35/GB-month storage; Scale USD 0.222/CU-hour; egress USD 0.09/GB after 500 GB. Scale-to-zero keeps idle projects cheap: the saving from moving to D1 is often small. |
| Upstash Redis | <https://upstash.com/pricing/redis> | Pay-as-you-go USD 0.20 per 100k commands, USD 0.25/GB storage; fixed plans from USD 10/month. |
| AWS S3 | <https://aws.amazon.com/s3/pricing/> | ⚠️ Typically about USD 0.023/GB-month storage and USD 0.09/GB egress to the internet after 100 GB free per month (us-east-1; verify). Egress is usually the line that R2 removes. |
| Netlify, Render, Railway, Fly.io, Heroku, Firebase, Cloudinary, Pusher, Algolia | each provider's pricing page | Fetch live; use the user's invoice when they have it. |

## Formulas (what `estimate_cost.py` does)

```
workers   = 5 + max(0, requests − 10M) × 0.30/M + max(0, cpu_ms − 30M) × 0.02/M
d1        = max(0, rows_read − 25B) × 0.001/M + max(0, rows_written − 50M) × 1/M + max(0, GB − 5) × 0.75
r2        = max(0, GB − 10) × 0.0185 + max(0, classA − 1M) × 4.50/M + max(0, classB − 10M) × 0.36/M   (egress 0)
kv        = max(0, reads − 10M) × 0.50/M + max(0, writes − 1M) × 5/M + max(0, GB − 1) × 0.50
savings   = Σ current line items being replaced − Cloudflare total
payback   = migration_hours × hourly_rate ÷ monthly savings   (only when both are in the usage file)
```

Count only the current line items that the plan actually removes. A provider that stays (auth, a
kept Postgres behind Hyperdrive) stays in both columns.
