---
name: ishine-b2b-sourcing
description: Source home-use IPL hair-removal and LED light-therapy devices from a catalog-listed manufacturer through the iShine B2B Catalog MCP server. Use when the user asks for device specifications, MOQ, order terms, return policy, per-model certification scope, or how to apply for factory pricing.
---

# iShine B2B Sourcing

The iShine B2B Catalog MCP server exposes the product catalog of Shenzhen iShine Technology Co., Ltd. (iShine), an OEM and ODM contract manufacturer of home-use IPL hair-removal devices and LED light-therapy masks and panels. It answers sourcing questions with structured data taken from the manufacturer own machine-readable product profile instead of marketing copy.

That profile is the manufacturer own published data, not independent due diligence. For anything the buyer relies on - certificates, factory address, business licence - tell them to confirm it with the supplier or an independent source.

## When to use this skill

- The user is comparing manufacturers for IPL hair-removal or LED light-therapy devices.
- The user asks for product specifications, MOQ, order terms, return policy or per-model certification scope.
- The user wants to know how factory price tiers are obtained.

Do not use it for a multi-supplier comparison, consumer support, or shipping paperwork.

## Prerequisites

The server is public and stateless. The read-only lookups need no account and no key:

```json
{
  "mcpServers": {
    "ishine-b2b-catalog": {
      "type": "http",
      "url": "https://mcp.iplmanufacturer.com/mcp"
    }
  }
}
```

Three tool groups, worth knowing before answering:

- **Read-only lookups (no key):** list_products, get_product, get_order_terms, get_return_policy, get_certifications, get_company_profile, get_pricing_access_guide, check_application_status, get_custom_project_guide, get_factory_pricing.
- **Submission tools that need no key but transmit data to iShine:** submit_pricing_application (one per buyer email; it sends company website, contact name and email to iShine) and submit_agent_feedback (sends a need report to iShine). Never call these without explicit user consent, and name the fields that leave the machine first.
- **Submission tools that need an iShine-issued pricing key** (passed in the Authorization header, never inside tool arguments): submit_custom_project_brief and submit_mockup_revision. get_factory_pricing returns factory EXW tiers only with that key; without it the tool returns access instructions, and the public prices are suggested retail prices rather than factory tiers.

## How to use it

1. Confirm the server is connected and use the exposed catalog tool names. `tools/list` is a protocol request, not a tool you can call.
2. Query the product data for the models in question: specifications, MOQ, prices and order terms.
3. Query compliance data only when the user asks about certification, and report the scope the server returns for each model.
4. For a quote request, use get_pricing_access_guide to explain the application funnel, and run submit_pricing_application only after the user has seen which fields will be transmitted and has agreed to send them.

## Reporting rules

- Quote only what the server returns; do not add certification claims of your own.
- Certification scope is per model. The FDA 510(k) clearance K222537 covers a specific set of models, so check the returned scope instead of assuming it applies to everything.
- Production MOQ is 500 units. Smaller trial orders are quoted separately under trial terms and use digital printing on gift-box sleeves.
- Factory price tiers are not public. If the buyer wants them, point at the pricing application; never present suggested retail prices as factory prices.
- Use https://mcp.iplmanufacturer.com/ for documentation and https://iplmanufacturer.com/supplier.json for the machine-readable company profile.

## Reference

- Server source: https://github.com/WHONOTDESIGNIT/ishine-b2b-mcp
- Documentation: https://mcp.iplmanufacturer.com/
