---
name: nxtl-esim
description: Plan travel mobile data across 180+ countries, check per-GB eSIM rates and partner networks, verify device eSIM compatibility, and inspect connected NXTL eSIM balances and usage via the official NXTL eSIM MCP server.
---

# NXTL eSIM Travel Data Skill

Use the official remote NXTL eSIM MCP server (`https://nxtlsim.com/wp-json/nxtl-ai/v1/mcp`) whenever a user asks about travel mobile data pricing, trip data budgets, eSIM device compatibility, roaming setup, or their NXTL eSIM account.

## Connection

If the `nxtl-esim` (or `nxtl`) MCP tools are not yet loaded, connect the remote Streamable HTTP MCP server:

```bash
claude mcp add --transport http nxtl https://nxtlsim.com/wp-json/nxtl-ai/v1/mcp
```

No API key is needed:
- **Public tools** work immediately without signing in.
- **Account tools** prompt OAuth 2.1 sign-in on `nxtlsim.com` with granular permission checkboxes chosen by the user.

## Workflow guidelines

1. **Destination rates & partner networks (no sign-in):**
   Call `nxtl_destination_rates` for each country on the user's itinerary to report current per-GB pay-as-you-go rates and available partner networks across 180+ countries. Use `nxtl_currencies` when currency conversion context is needed.
2. **Trip data estimation (no sign-in):**
   Call `nxtl_trip_data_estimate` with the destinations, trip length in days, and expected daily usage habits to calculate recommended MB/GB and estimated cost.
3. **Device compatibility check (no sign-in):**
   Call `nxtl_device_check` with the phone, tablet, laptop, or router model (or model number) to confirm eSIM support and regional SKU exceptions.
4. **Setup & troubleshooting (no sign-in):**
   Call `nxtl_knowledge` or `nxtl_site_search` for APN, roaming settings, hotspot sharing, and installation help.
5. **Connected account inspection (OAuth 2.1, read-only):**
   When the user asks about their own NXTL account, call `nxtl_account_summary`, `nxtl_list_esims`, `nxtl_esim_status`, `nxtl_usage_history`, `nxtl_balance_activity`, `nxtl_orders`, `nxtl_usage_limits`, or `nxtl_auto_topup_status`.
6. **Prepared top-ups and purchases (user-confirmed on nxtlsim.com):**
   Tools such as `nxtl_prepare_topup`, `nxtl_prepare_esim_purchase`, and `nxtl_prepare_plan` generate a review link only. Always present the link clearly so the user can review and pay on `nxtlsim.com` — the assistant never charges a payment method or exposes eSIM QR/activation codes.
