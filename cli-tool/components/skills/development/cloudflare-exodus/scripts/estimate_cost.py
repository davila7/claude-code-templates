#!/usr/bin/env python3
"""Monthly Cloudflare cost for a given usage, compared with the current bill.

Reads a JSON file of monthly usage (see USAGE_KEYS) plus, optionally, what the
user pays today per provider, and prints an itemized estimate. Pure arithmetic:
no network, no account access. Prices are the published list prices in PRICES;
re-check them against the URLs in references/pricing.md before quoting a final
number to the user, and edit PRICES (or pass --prices FILE) if they changed.

Usage:
    python3 estimate_cost.py usage.json [--prices prices.json] [--json]
    python3 estimate_cost.py --keys          # list the usage keys

usage.json example:
    {
      "usage": {"workers_requests": 40000000, "workers_avg_cpu_ms": 6,
                "r2_storage_gb": 300, "r2_class_b": 20000000, "d1_rows_read": 2e9},
      "current": {"Vercel Pro": 20, "AWS S3 egress": 45},
      "kept": {"Supabase Pro (auth + Postgres)": 25},
      "migration_hours": 30, "hourly_rate": 80
    }

`current` = line items the migration removes. `kept` = providers that stay; they are added to both
totals so the user sees the whole bill. `migration_hours` + `hourly_rate` (optional) give a payback.
"""
from __future__ import annotations

import argparse
import json
import sys

M = 1_000_000

# Workers Paid list prices (USD). Sources: references/pricing.md.
PRICES = {
    "workers_paid_base": 5.00,
    "workers_requests_included": 10 * M, "workers_requests_per_m": 0.30,
    "workers_cpu_ms_included": 30 * M, "workers_cpu_ms_per_m": 0.02,
    "kv_reads_included": 10 * M, "kv_reads_per_m": 0.50,
    "kv_writes_included": 1 * M, "kv_writes_per_m": 5.00,
    "kv_storage_gb_included": 1, "kv_storage_gb": 0.50,
    "d1_rows_read_included": 25_000 * M, "d1_rows_read_per_m": 0.001,
    "d1_rows_written_included": 50 * M, "d1_rows_written_per_m": 1.00,
    "d1_storage_gb_included": 5, "d1_storage_gb": 0.75,
    "do_requests_included": 1 * M, "do_requests_per_m": 0.15,
    "do_gb_s_included": 400_000, "do_gb_s_per_m": 12.50,
    "do_storage_gb_included": 5, "do_storage_gb": 0.20,
    "queues_ops_included": 1 * M, "queues_ops_per_m": 0.40,
    "r2_storage_gb_included": 10, "r2_storage_gb": 0.0185,
    "r2_class_a_included": 1 * M, "r2_class_a_per_m": 4.50,
    "r2_class_b_included": 10 * M, "r2_class_b_per_m": 0.36,
    "vectorize_queried_dims_included": 50 * M, "vectorize_queried_dims_per_m": 0.01,
    "vectorize_stored_dims_included": 10 * M, "vectorize_stored_dims_per_100m": 0.05,
    "workers_ai_neurons_free_per_day": 10_000, "workers_ai_per_1k_neurons": 0.011,
}

USAGE_KEYS = {
    "workers_paid": "false when only R2/DNS/CDN are used and no product needs Workers Paid. Default true",
    "workers_requests": "Worker invocations per month (dynamic requests; static asset hits are free)",
    "workers_avg_cpu_ms": "Average CPU ms per invocation (not wall time). Default 5",
    "workers_cpu_ms": "Total CPU ms per month (overrides avg x requests)",
    "kv_reads": "KV reads/month", "kv_writes": "KV writes+deletes+lists/month", "kv_storage_gb": "KV GB stored",
    "d1_rows_read": "D1 rows read/month", "d1_rows_written": "D1 rows written/month", "d1_storage_gb": "D1 GB stored (all DBs)",
    "do_requests": "Durable Object requests/month (WebSocket messages count 20:1)",
    "do_gb_s": "Durable Object duration in GB-s/month", "do_storage_gb": "Durable Object SQLite GB stored",
    "queues_ops": "Queue operations/month (each 64 KB write, read, delete = 1)",
    "r2_storage_gb": "R2 Standard GB stored", "r2_class_a": "R2 writes/lists per month",
    "r2_class_b": "R2 reads per month. If unknown: egress GB / average object size in GB",
    "vectorize_queried_dims": "Vectorize queried dimensions/month", "vectorize_stored_dims": "Vectorize stored dimensions",
    "workers_ai_neurons": "Workers AI neurons/month",
    "other_monthly": "Other Cloudflare line items you priced by hand (USD)",
}


# Free-plan monthly allowances (daily limits x 30) for products that need Workers Paid beyond them.
FREE_MONTHLY = {
    "workers_requests": 100_000 * 30, "kv_reads": 100_000 * 30, "kv_writes": 1_000 * 30,
    "d1_rows_read": 5 * M * 30, "d1_rows_written": 100_000 * 30, "do_requests": 100_000 * 30,
    "queues_ops": 10_000 * 30,
}
FREE_PLAN_COVERS = {"r2_storage_gb", "r2_class_a", "r2_class_b", "workers_paid", "other_monthly",
                    "workers_avg_cpu_ms", "workers_cpu_ms", "workers_requests", "kv_reads", "kv_writes",
                    "d1_rows_read", "d1_rows_written", "do_requests", "queues_ops", "workers_ai_neurons"}


def over(value: float, included: float) -> float:
    return max(0.0, float(value) - included)


def human(n: float) -> str:
    for size, suffix in ((1e9, "B"), (1e6, "M"), (1e3, "k")):
        if abs(n) >= size:
            return f"{n / size:,.1f}{suffix}"
    return f"{n:,.4g}"


def validate(usage: dict) -> dict:
    clean: dict[str, float] = {}
    for key, value in usage.items():
        if key == "workers_paid":
            if not isinstance(value, bool):
                raise SystemExit("workers_paid must be true or false")
            continue
        if key not in USAGE_KEYS:
            continue
        if isinstance(value, bool) or not isinstance(value, (int, float)) or value < 0:
            raise SystemExit(f"usage.{key} must be a non-negative number, got {value!r}")
        clean[key] = float(value)
    return clean


def free_plan_warnings(u: dict) -> list[str]:
    notes = []
    for key, limit in FREE_MONTHLY.items():
        if u.get(key, 0) > limit:
            notes.append(f"{key} {human(u[key])}/month exceeds the Free plan (~{human(limit)}/month): needs Workers Paid")
    if u.get("workers_avg_cpu_ms", 0) > 10:
        notes.append("average CPU above 10 ms per invocation: the Free plan stops at 10 ms, needs Workers Paid")
    paid_only = sorted(k for k in u if k not in FREE_PLAN_COVERS and u[k])
    if paid_only:
        notes.append(f"{', '.join(paid_only)}: priced at Paid rates; check the Free allowances on the pricing page")
    return notes


def estimate(usage: dict, p: dict) -> list[tuple[str, float, str]]:
    u = validate(usage)
    lines: list[tuple[str, float, str]] = []
    if usage.get("workers_paid", True) is False:
        # Free plan: no base fee and no paid overage; only R2 (billed on any plan) and hand-priced items.
        r2_only = {k: v for k, v in u.items() if k.startswith("r2_") or k == "other_monthly"}
        return estimate(r2_only, p)[1:]
    lines.append(("Workers Paid plan", p["workers_paid_base"], "flat, per account"))

    req = u.get("workers_requests", 0)
    cpu = u.get("workers_cpu_ms", req * u.get("workers_avg_cpu_ms", 5))
    if req:
        lines.append(("Workers requests", over(req, p["workers_requests_included"]) / M * p["workers_requests_per_m"],
                      f"{req / M:,.1f}M requests, 10M included"))
        lines.append(("Workers CPU", over(cpu, p["workers_cpu_ms_included"]) / M * p["workers_cpu_ms_per_m"],
                      f"{cpu / M:,.1f}M CPU ms, 30M included"))

    def item(label, key, inc, price, per=M):
        v = u.get(key, 0)
        if v:
            lines.append((label, over(v, p[inc]) / per * p[price], f"{human(v)} used, {human(p[inc])} included"))

    item("KV reads", "kv_reads", "kv_reads_included", "kv_reads_per_m")
    item("KV writes", "kv_writes", "kv_writes_included", "kv_writes_per_m")
    item("KV storage", "kv_storage_gb", "kv_storage_gb_included", "kv_storage_gb", per=1)
    item("D1 rows read", "d1_rows_read", "d1_rows_read_included", "d1_rows_read_per_m")
    item("D1 rows written", "d1_rows_written", "d1_rows_written_included", "d1_rows_written_per_m")
    item("D1 storage", "d1_storage_gb", "d1_storage_gb_included", "d1_storage_gb", per=1)
    item("Durable Objects requests", "do_requests", "do_requests_included", "do_requests_per_m")
    item("Durable Objects duration", "do_gb_s", "do_gb_s_included", "do_gb_s_per_m")
    item("Durable Objects storage", "do_storage_gb", "do_storage_gb_included", "do_storage_gb", per=1)
    item("Queues", "queues_ops", "queues_ops_included", "queues_ops_per_m")
    item("R2 storage", "r2_storage_gb", "r2_storage_gb_included", "r2_storage_gb", per=1)
    item("R2 Class A ops", "r2_class_a", "r2_class_a_included", "r2_class_a_per_m")
    item("R2 Class B ops", "r2_class_b", "r2_class_b_included", "r2_class_b_per_m")
    if u.get("r2_storage_gb") or u.get("r2_class_b"):
        lines.append(("R2 egress", 0.0, "egress to the internet is free"))
    item("Vectorize queries", "vectorize_queried_dims", "vectorize_queried_dims_included", "vectorize_queried_dims_per_m")
    item("Vectorize storage", "vectorize_stored_dims", "vectorize_stored_dims_included", "vectorize_stored_dims_per_100m", per=100 * M)
    if u.get("workers_ai_neurons"):
        free = p["workers_ai_neurons_free_per_day"] * 30
        lines.append(("Workers AI", over(u["workers_ai_neurons"], free) / 1000 * p["workers_ai_per_1k_neurons"],
                      f"{u['workers_ai_neurons']:,.0f} neurons, ~{free:,} free/month"))
    if u.get("other_monthly"):
        lines.append(("Other (priced by hand)", u["other_monthly"], "see plan"))
    return lines


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Monthly Cloudflare cost vs the current bill.")
    parser.add_argument("usage", nargs="?", help="usage JSON file")
    parser.add_argument("--prices", help="JSON file overriding PRICES keys with live prices")
    parser.add_argument("--json", action="store_true", help="machine-readable output")
    parser.add_argument("--keys", action="store_true", help="list the usage keys and exit")
    args = parser.parse_args(argv)
    if args.keys or not args.usage:
        for k, v in USAGE_KEYS.items():
            print(f"{k}: {v}")
        return 0 if args.keys else 2

    with open(args.usage, encoding="utf-8") as fh:
        data = json.load(fh)
    if not isinstance(data, dict):
        raise SystemExit("usage file must be a JSON object")
    prices = dict(PRICES)
    if args.prices:
        with open(args.prices, encoding="utf-8") as fh:
            override = json.load(fh)
        bad = [k for k, v in override.items() if k not in PRICES or isinstance(v, bool) or not isinstance(v, (int, float))]
        if bad:
            raise SystemExit(f"unknown or non-numeric price keys: {', '.join(bad)}")
        prices.update(override)

    usage = data.get("usage", data)
    if not isinstance(usage, dict):
        raise SystemExit("usage must be a JSON object")
    unknown = sorted(set(usage) - set(USAGE_KEYS) - {"current", "kept", "migration_hours", "hourly_rate"})
    lines = estimate(usage, prices)
    notes = free_plan_warnings(validate(usage)) if usage.get("workers_paid", True) is False else []

    def money_map(name):
        raw = data.get(name) or {}
        if not isinstance(raw, dict):
            raise SystemExit(f"{name} must be an object of label: USD")
        for k, v in raw.items():
            if isinstance(v, bool) or not isinstance(v, (int, float)) or v < 0:
                raise SystemExit(f"{name}.{k} must be a non-negative number")
        return {k: float(v) for k, v in raw.items()}

    current, kept = money_map("current"), money_map("kept")
    cf_total = round(sum(c for _, c, _ in lines), 2)
    kept_total = round(sum(kept.values()), 2)
    today_total = round(sum(current.values()) + kept_total, 2)
    after_total = round(cf_total + kept_total, 2)
    savings = round(today_total - after_total, 2) if current else None
    payback = None
    hours, rate = data.get("migration_hours"), data.get("hourly_rate")
    if savings and savings > 0 and isinstance(hours, (int, float)) and isinstance(rate, (int, float)):
        payback = round(hours * rate / savings, 1)

    if args.json:
        print(json.dumps({"lines": [{"item": i, "usd": round(c, 2), "basis": n} for i, c, n in lines],
                          "cloudflare_total_usd": cf_total, "current": current, "kept": kept,
                          "today_total_usd": today_total, "after_total_usd": after_total,
                          "monthly_savings_usd": savings, "payback_months": payback,
                          "notes": notes, "unknown_keys": unknown}, indent=2))
        return 0

    print("| Cloudflare item | USD/month | Basis |\n|---|---:|---|")
    for item_, cost, basis in lines:
        print(f"| {item_} | {cost:,.2f} | {basis} |")
    print(f"| **Cloudflare total** | **{cf_total:,.2f}** | list prices, before tax |")
    if current or kept:
        print("\n| Bill | Today | After |\n|---|---:|---:|")
        for k, v in current.items():
            print(f"| {k} | {v:,.2f} | 0.00 |")
        for k, v in kept.items():
            print(f"| {k} (kept) | {v:,.2f} | {v:,.2f} |")
        print(f"| Cloudflare | 0.00 | {cf_total:,.2f} |")
        print(f"| **Total** | **{today_total:,.2f}** | **{after_total:,.2f}** |")
    if savings is not None:
        word = "saves" if savings >= 0 else "costs MORE by"
        print(f"\nMoving {word} USD {abs(savings):,.2f}/month (USD {abs(savings) * 12:,.0f}/year).")
    if payback is not None:
        print(f"Payback of {hours:g} h at USD {rate:g}/h: {payback:g} months.")
    for note in notes:
        print(f"Note: {note}")
    if unknown:
        print(f"\nIgnored unknown keys: {', '.join(unknown)}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
