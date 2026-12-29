---
name: nxtl-esim
description: Plan travel mobile data across 180+ countries, check per-GB eSIM rates and partner networks, verify device eSIM compatibility, and inspect connected NXTL eSIM balances and usage via the official NXTL eSIM MCP server.
---

# NXTL eSIM Travel Data Skill

Use the official remote NXTL eSIM MCP server (`https://nxtlsim.com/wp-json/nxtl-ai/v1/mcp`) whenever a user asks about travel mobile data pricing, trip data budgets, eSIM device compatibility, roaming setup, or their NXTL eSIM account.

## Connection

If the `nxtl-esim` (or `nxtl`) MCP tools are not yet loaded, ask the user for permission before adding the remote Streamable HTTP MCP server:

```bash
claude mcp add --transport http nxtl https://nxtlsim.com/wp-json/nxtl-ai/v1/mcp
```

This command saves the server configuration but does not make its tools available in the current Claude Code session. Tell the user to start a new Claude Code session in the same project to use the tools ([Claude Code MCP setup](https://code.claude.com/docs/en/mcp-quickstart)).

Until the NXTL tools are available, or if the user prefers not to connect the server, answer public questions with the [public pricing feed](https://nxtlsim.com/ai/pricing.json), [coverage feed](https://nxtlsim.com/ai/coverage.json), and other [public NXTL information](https://nxtlsim.com/llms.txt). For account information, ask the user to sign in on [nxtlsim.com](https://nxtlsim.com/) or return after connecting the server.

No API key is needed:
- **Public tools** work immediately without signing in.
- **Account tools** prompt OAuth 2.1 sign-in on `nxtlsim.com` with granular permission checkboxes chosen by the user.

## Workflow guidelines

1. **Destination rates & partner networks (no sign-in):**
   Call `nxtl_destination_rates` for each country on the user's itinerary to report current per-GB pay-as-you-go rates and available partner networks across 180+ countries. Use `nxtl_currencies` when currency conversion context is needed.
2. **Trip data estimation (no sign-in):**
   Call `nxtl_trip_data_estimate` with a `destinations` list of 1 to 10 entries, each containing a `country` (country name or ISO 3166-1 alpha-2 code) and `days` (an integer from 1 to 365). For a single-country trip, use the total trip length. For a multi-country trip where the user gave only the total length, ask how many days they will spend in each country before calculating a budget. Do not assign the full trip length to every country or silently split the days. Check that the per-country days add up to the stated total.
   Optionally pass `usage` as `light`, `everyday`, or `heavy` (defaults to `everyday`), and `wifi_at_night` if known. Present the result as an estimate, not a quote.
3. **Device compatibility check (no sign-in):**
   Call `nxtl_device_check` with the phone, tablet, laptop, or router model (or model number) to confirm eSIM support and regional SKU exceptions.
4. **Setup & troubleshooting (no sign-in):**
   Call `nxtl_knowledge` or `nxtl_site_search` for APN, roaming settings, hotspot sharing, and installation help.
5. **Connected account inspection (OAuth 2.1, read-only):**
   When the user asks about their own NXTL account, call `nxtl_account_summary`, `nxtl_list_esims`, `nxtl_esim_status`, `nxtl_usage_history`, `nxtl_balance_activity`, `nxtl_orders`, `nxtl_usage_limits`, or `nxtl_auto_topup_status`.
6. **Prepared top-ups and purchases (user-confirmed on nxtlsim.com):**
   Only prepare a purchase or top-up when the user asks for one. `nxtl_prepare_topup`, `nxtl_prepare_esim_purchase`, and `nxtl_prepare_plan` require NXTL sign-in and the separate `nxtl:checkout.prepare` permission; public access and read-only account access are not sufficient.
   If the appropriate tool is available, use it. These tools generate a review link only. Always present the link clearly so the user can review and pay on `nxtlsim.com`.
   If the tool is unavailable or returns a permission error, give the user the corresponding website page instead: [balance top-up](https://nxtlsim.com/product/data-balance-top-up/), [new eSIM](https://nxtlsim.com/product/global-esim/), or [Unlimited plans](https://nxtlsim.com/unlimited/). You may also explain that they can optionally sign in through `/mcp` and grant checkout preparation permission. Do not request additional permissions unless the user chooses to.
   The assistant never charges a payment method or exposes eSIM QR/activation codes.
