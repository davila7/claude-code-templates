---
name: sendly-transactional-email
description: Send transactional email (password resets, receipts, notifications) from an app through the Sendly REST API or its TypeScript and Python SDKs, prove it works with a sandbox test send before any DNS exists, verify a sending domain, and handle errors and retries safely. Use when a project needs to send email by API, when moving from Resend, SendGrid, Postmark or Mailgun to Sendly, or when a first send is failing.
---

# Sendly transactional email

Sendly is an email API built on AWS SES (https://docs.sendly.now). This skill takes a project from "no email" to a verified domain that sends real mail, in the order that avoids the usual dead ends: sandbox test first, domain second, production send last.

Facts below come from https://docs.sendly.now and its OpenAPI document (https://docs.sendly.now/openapi.json), read on 2026-12-27. If a call is refused in a way this file does not explain, read the error's `code` and the docs page it links to instead of guessing.

## Before writing code

1. Ask which language the project uses and whether it already sends mail through another provider.
2. The user needs a Sendly API key. A secret key starts with `sk_` and holds every scope. A public key starts with `pk_` and holds only `emails:send`, so it can make the production send in step 3 but is refused (403) in steps 1 and 2, which need `emails:test` and `domains:write`. Use an `sk_` key for setup. Ask them to create one in the dashboard (https://app.sendly.now) and put it in the environment as `SENDLY_API_KEY`. Never ask them to paste a key into chat and never write one into a file, a test or a commit.
3. Decide where sends happen. Send from the server only. A `pk_` key is the only kind that is acceptable in client-side code, and even then prefer a server route.

## Step 1: prove sending works with the sandbox (no domain needed)

A new project can send 20 free test emails from its sandbox address. They only reach the project owner's own verified account email.

```sh
curl -sS -X POST https://api.sendly.now/api/v1/emails/test \
  -H "Authorization: Bearer $SENDLY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"subject": "Sendly test", "body": "<p>It works.</p>"}'
```

- `subject` and `body` (HTML) are required. `to` is optional and defaults to the owner's own email. Naming any other recipient is refused with 403, and naming a `from` is refused with 422, because the sender is always the sandbox address.
- The response carries `test_allowance` (`limit`, `used`, `remaining`). The 21st test is refused with `quota_exhausted` and `next: add_domain`, which means it is time for step 2.

SDK equivalents are `emails.sendTest` in TypeScript and `send_test` in Python (sendly-sdk and sendly-python 1.0.0 or newer).

## Step 2: add and verify a sending domain

A verified domain is what lets Sendly send to anyone.

1. Register it: `POST /api/v1/domains` with `{"domain": "mail.example.com"}`. Prefer a subdomain such as `mail.` so the domain keeps its own sender reputation. The first domain a project adds locks the project to one AWS SES region, so ask before passing `region`.
2. Publish the DNS records Sendly returns. There are three groups: 3 DKIM CNAME records (these decide verification), a custom MAIL FROM pair (an MX and an SPF TXT on `sendly.<domain>`), and one DMARC TXT record. The `POST /api/v1/domains` and `/verify` responses carry the status only, not the records. Read them with `GET /api/domains/{id}/verify` (the list is `data.dnsRecords`, each with `type`, `name`, `value` and `purpose`) or from the domain tab in the dashboard, and copy the values exactly.
3. Poll `POST /api/v1/domains/{id}/verify`. This call does not verify anything by itself: it re-reads what SES and DNS currently show. Verification happens when the records are live, and DNS can take time to propagate. Do not loop faster than once a minute.
4. Sendly can also publish the records for the user through guided DNS setup (`domains.startSetup(id)` in TypeScript or `domains.start_setup(id)` in Python returns a `connectUrl` that a person must open and approve). See https://docs.sendly.now/guides/guided-dns-setup.

Never claim a domain is verified until the response says so.

## Step 3: send a real email

REST, one recipient per request:

```sh
curl -sS -X POST https://api.sendly.now/api/v1/emails \
  -H "Authorization: Bearer $SENDLY_API_KEY" \
  -H "Idempotency-Key: order-1042-receipt" \
  -H "Content-Type: application/json" \
  -d '{
    "from": "Acme <hello@mail.example.com>",
    "to": "customer@example.org",
    "subject": "Your receipt",
    "body": "<p>Thanks for your order.</p>"
  }'
```

- `to` is required and names one recipient. Copy others with `cc` and `bcc` (up to 50 addresses in total per request).
- Either `subject` and `body` (HTML) or a `template` id is required.
- The `202` response has `id`, `status`, `from` and `to`, plus `duplicate: true` only when identical content went to the same recipient seconds ago and nothing new was sent. `202` means the message is queued: `status` is usually `PENDING`, not delivered. Later states (`DELIVERED`, `BOUNCED` and others) arrive by webhook, or read them with `emails.get(id)` using the returned `id`. Read `from` too: a template may have supplied the sender.
- `Idempotency-Key` makes a retry safe. Use a key built from the business event (order id plus message type), never a random value generated on each attempt.

TypeScript (`npm install sendly-sdk`):

```ts
import { Sendly } from "sendly-sdk";

const sendly = new Sendly({ apiKey: process.env.SENDLY_API_KEY! });

const receipt = await sendly.emails.send({
  from: "hello@mail.example.com",
  to: "customer@example.org",
  subject: "Your receipt",
  body: "<p>Thanks for your order.</p>",
}, { idempotencyKey: "order-1042-receipt" });
console.log(receipt.id, receipt.status);
```

Python (`pip install sendly-python`, import name `sendly`, needs Python 3.10 or newer):

```python
from sendly import Sendly

sendly = Sendly()  # reads SENDLY_API_KEY

receipt = sendly.emails.send(
    {
        "from": "hello@mail.example.com",
        "to": "customer@example.org",
        "subject": "Your receipt",
        "body": "<p>Thanks for your order.</p>",
    },
    idempotency_key="order-1042-receipt",
)
print(receipt["id"], receipt["status"])
```

`emails.get(id)` returns the delivery events behind a status. Attachments go in the `attachments` array as base64 (up to 10 files, 10 MB in total); on a paid project an email with attachments counts as two emails.

## Moving from Resend

Sendly also accepts Resend's send calls. Keep the Resend SDK and change the base URL and the key:

```js
import { Resend } from "resend";

const resend = new Resend(process.env.SENDLY_API_KEY, {
  baseUrl: "https://api.sendly.now/api/compat/resend",
});
```

In Python set `resend.api_url = "https://api.sendly.now/api/compat/resend"`. The environment variables are `RESEND_BASE_URL` (JavaScript) and `RESEND_API_URL` (Python). Only `POST /emails`, `POST /emails/batch` and `GET /emails/:id` are implemented, and `scheduled_at`, `attachments[].path`, `template` and `topic_id` are refused with a 422, so check the call sites for them before switching. SendGrid, Postmark, Mailgun and Plunk have similar compatibility paths, described at https://docs.sendly.now/migrate.

## Errors

`/api/v1` errors are RFC 9457 `application/problem+json` documents with a lowercase `code` (for example `validation_error`, `quota_exhausted`), a `request_id` and, for validation failures, an `errors` list with JSON pointers. Switch on the status for the category and on `code` for the cause, and log `request_id`. Do not retry a 4xx other than 429. Retry 429 and 5xx with backoff and the same `Idempotency-Key`.

## Rules to keep

- Do not send from a domain that is not verified, and do not send bulk marketing mail through the transactional endpoint. Campaigns have their own API and unsubscribe handling.
- Do not log full message bodies or recipient lists.
- Do not put the key in source control, a client bundle or a screenshot.
- Free-tier mail carries a small "Sent with Sendly" footer. Pricing and limits change, so read https://sendly.now/pricing before quoting a number to the user. At the time of writing the free tier is 5,000 emails per calendar month, with no card.
