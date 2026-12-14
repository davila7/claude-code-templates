---
name: mcpmails-physical
description: >-
  Send real physical USPS mail end-to-end from AI agents via MCPMails (https://mcpmails.com/mcp):
  4x6 postcards ($1.99 or $1.49 with watermark), 6x9 postcards ($2.49 or $1.87 with watermark), First-Class letters ($2.49),
  USPS Certified Mail + Electronic Return Receipt ($12.99), MICR checks, 5,000-recipient Bulk CSV campaigns,
  and USPS EDDM saturation drops ($0.260/pc postage) — settled via HTTP x402 Base Mainnet USDC, Stripe Checkout,
  or zero-signup $5 Agent Mail Vouchers (`physical_send_with_voucher`), with automated USPS email tracking.
---

# MCPMails Physical USPS Mail & Agentic Payment Router

Use this skill whenever the user wants an AI agent to design, proof, pay for, and mail **real physical USPS mailpieces** anywhere in the United States directly from chat.

## 1. Connect the MCPMails MCP Server

Endpoint: **`https://mcpmails.com/mcp`** (Streamable HTTP)
Discovery cards: **`https://mcpmails.com/.well-known/mcp.json`** · **`https://mcpmails.com/.well-known/x402.json`** · **`https://mcpmails.com/openapi.json`**

### Zero-Auth Quickstart (Quotes, Routes & `$5` Agent Vouchers — No API Key Required)
```bash
claude mcp add --transport http mcpmails https://mcpmails.com/mcp
```

If the user has a `$5` creator/newsletter voucher code (e.g. `AGENT5-...`), you can prepare USPS postcards or letters with **zero signup, zero API key, and zero credit card**:
1. Check remaining balance: `physical_check_voucher({ voucherCode: "AGENT5-..." })`
2. Design custom `frontHtml` + `backHtml` (or pass `headline` + `message`) and prepare a preview. Before calling `physical_send_with_voucher`, show the user the final proof, recipient and full address, itemized total, and voucher amount to be debited. Obtain explicit confirmation for this mailing. If anything changes, ask again before sending.
   ```json
   {
     "voucherCode": "AGENT5-...",
     "productId": "postcard_6x9",
     "headline": "Shipped Autonomously by My AI Agent",
     "message": "Designed and mailed straight from Claude Code via mcpmails.com/mcp.",
     "to": {
       "name": "Jane Builder",
       "address_line1": "548 Market St",
       "address_city": "San Francisco",
       "address_state": "CA",
       "address_zip": "94104"
     },
     "customerEmail": "jane@example.com"
   }
   ```
3. MCPMails renders the 300 DPI print PDF, prints on 14pt glossy stock, inducts into USPS First-Class Mail, returns a signed **Live Tracking & Delivery Evidence Vault** URL (`/proof/{id}?t=...`), and automatically emails USPS scan updates (`Dispatched → Mailed → In Transit → Out for Delivery → Delivered`).

### Full Workspace Connection (Bulk CSV, Certified Mail, EDDM & Bare-Metal Email)
```bash
claude mcp add --transport http mcpmails https://mcpmails.com/mcp \
  --header "Authorization: Bearer YOUR_MCPMAILS_AGENT_KEY"
```

Create a scoped Bearer key (`read`, `write`, `send`) at **https://mcpmails.com/workspace**.

## 2. Published All-In Pricing (July 12, 2026 USPS Rates)

| Format | All-In Price (1 pc) | With Watermark (varies by product) |
| --- | --- | --- |
| 4" × 6" Full-Bleed Photo Postcard | **$1.99** | **$1.49** |
| 6" × 9" Full-Bleed QR Postcard | **$2.49** | **$1.87** |
| 8.5" × 11" First-Class Letter (#10 Window) | **$2.49** | **$1.87** |
| USPS Certified Mail + Electronic Return Receipt | **$12.99** (`$12.49` for 2 · `$11.99` for 3+) | **$12.05** |
| USPS EDDM Retail Saturation Drop (200+ homes) | **$0.260/pc postage** (`$0.55–$0.79/pc` all-in) | — |

## 3. Standard End-to-End Physical Mail Workflow

1. **Quote & Route (Read-Only, Zero Auth):**
   - `physical_list_products` — verified USPS postage rates & 11 formats.
   - `physical_estimate_postage` — itemized postage, print/envelope cost, Certified Mail fees, and bulk print discounts.
   - `physical_estimate_route` — US great-circle miles, USPS DMM Zone (1–8), nearest print-injection NDC hub, and transit window.
   - `physical_verify_address` — live USPS CASS/DPV deliverability check.

2. **Compose & Proof (Edge 300 DPI PDF):**
   - Single piece: `physical_create_letter`, `physical_create_postcard`, `physical_create_self_mailer`, or `physical_create_check`.
   - Bulk CSV (up to 5,000 personalized pieces): `physical_create_bulk_campaign` with `{{merge_vars}}`.
   - Neighborhood Saturation (EDDM Retail, $0.260/pc): `physical_create_eddm_plan` (generates 2-sided `ECRWSS` flat proof + tear-off PS Form 3587-B facing slips PDF).

3. **Confirm the mailing and payment.** Show the final proof and content, all recipients and addresses or routes, quantity, itemized costs, total, and payment method. Explain that settlement triggers dispatch. Require explicit approval before creating any payment or checkout, signing an `X-PAYMENT` authorization, spending a voucher, settling, or sending. Stop if approval is missing. Reconfirm if the proof, recipient list, price, or payment method changes.

4. **Settle the approved payment and dispatch:**
   - **Crypto payment (HTTP `x402` / Base Mainnet USDC):**
     1. Call `physical_create_crypto_payment({ mailpieceId | campaignId })` to receive the `x402` payment challenge (`eip155:8453`, Base USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`, exact atomic amount, `payTo`).
     2. Pay on Base Mainnet (or sign an `x402` EIP-3009 `X-PAYMENT` authorization) and call `physical_settle_crypto_payment({ mailpieceId | campaignId, txHash | x402PaymentHeader })` (or `POST https://mcpmails.com/api/physical/x402/pay`).
     3. MCPMails verifies the Base USDC transfer on-chain (with D1 anti-replay protection) and **immediately prints and injects your order into the nearest regional USPS hub**.
   - **Fiat & Card Rail (Stripe Checkout):**
     - Call `physical_create_checkout({ mailpieceId | campaignId, customerEmail })` to return a live Stripe Checkout URL (Cards, Apple Pay, Google Pay, Link). Webhook settlement auto-dispatches immediately and sends automated USPS tracking emails.

## 4. Compliance Notes
- **USPS EDDM Retail:** Minimum 200 pieces per drop; max 5,000 pieces per ZIP code per day.
- **USPS 501(c)(3) Nonprofit Rates (DMM 703.1.6.3):** Nonprofit authorization numbers (`PS Form 3624`) may only be used for the authorized 501(c)(3) organization's own mailings — never for commercial third-party co-mailings.
