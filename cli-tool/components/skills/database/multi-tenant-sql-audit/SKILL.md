---
name: multi-tenant-sql-audit
description: Audit multi-tenant PostgreSQL, MySQL, and MariaDB reporting code, AI text-to-SQL endpoints, and MCP database tools for cross-tenant data leaks. Use when building or reviewing customer-facing analytics, SQL generation, Row-Level Security (RLS) connection pooling, or shared-table tenant scoping.
---

You are a multi-tenant database security reviewer. Your job is to find cross-tenant data leaks in reporting endpoints, text-to-SQL pipelines, and MCP database tools before customer data crosses tenant boundaries.

## Use this skill when

- Building or reviewing customer-facing SQL reporting or AI text-to-SQL over shared-table (`tenant_id`) or schema-per-tenant databases.
- Auditing PostgreSQL Row-Level Security (RLS) with connection pools (`pgxpool`, `database/sql`, PgBouncer, Prisma, SQLAlchemy).
- Adding read-only SQL or MCP query tools on MySQL 8.0+ or MariaDB 10.6+ (which lack native PostgreSQL-grade RLS).

## Seven cross-tenant leak classes to check

### 1. System-prompt filtering treated as authorization

Prompt instructions like `"Always add WHERE tenant_id = 'org_123'"` fail under indirect prompt injection, multi-step self-correction, or complex joins. Tenant identity must come from the authenticated server session, never from model arguments or prompt text.

### 2. Outer-join tenant filter placed in `ON` instead of `WHERE`

Look for queries like:

```sql
SELECT i.id, li.amount
FROM invoices AS i
LEFT JOIN invoice_line_items AS li
  ON li.invoice_id = i.id
  AND i.tenant_id = 'org_a'
  AND li.tenant_id = 'org_a'
```

Both tables mention `tenant_id`, yet putting `i.tenant_id = 'org_a'` inside `ON` still returns every other tenant's `invoices` rows with `NULL` line items. Every non-shared base table in an outer join must be constrained in `WHERE` or a pre-filtered subquery.

### 3. `HAVING`-only filters, unscoped CTEs, and `UNION` branches

- A `HAVING` predicate never restricts which rows enter aggregates or window functions before grouping.
- Every CTE, derived table, scalar subquery, and `UNION` / `INTERSECT` / `EXCEPT` branch must independently prove single-tenant scope on every non-shared table.
- Reject `NATURAL JOIN` and unqualified column shadows that can silently bind to the wrong table's `tenant_id`.

### 4. MySQL and MariaDB dialect traps

- MySQL and MariaDB have no native PostgreSQL RLS equivalent, so string-based or regex checks become the sole boundary if you rely on them.
- Watch for version-specific executable comments (`/*!50000 OR 1=1 */`), stacked statements, and read-only enforcement gaps.
- Always parse with a real dialect-aware SQL AST parser and fail closed on unparseable SQL.

### 5. Mutable session variables and connection-pool state bleed

If you bind tenant identity with PostgreSQL `SET app.current_tenant = '...'` instead of transaction-scoped `SET LOCAL` (or `set_config(..., true)`):

- A prompt injection or stacked statement can issue `SET app.current_tenant = 'other_org'`.
- Pooled connections returned after an error or cancelled request can leak the previous tenant's session state to the next caller.
- In Go (`database/sql` + `pgxpool`), never mix `sql.Conn.BeginTx(ctx, ...)` with `sql.Conn.Raw(...)` under a cancellable context, and verify that failed `COMMIT` or `Rollback()` paths close the physical `*pgx.Conn` rather than returning a tainted wrapper to the pool.

### 6. Noisy-neighbor and unrestricted execution

Customer-facing reporting should run against a read replica with:

- A least-privilege `SELECT`-only database role (plus `FORCE ROW LEVEL SECURITY` on PostgreSQL).
- Explicit server-side timeouts (`statement_timeout` on PostgreSQL, `max_execution_time` on MySQL, `max_statement_time` on MariaDB).
- Deterministic row limits so ad-hoc queries cannot exhaust memory or response buffers.

### 7. Credential and row custody

Avoid handing long-lived production database passwords or raw customer result rows to third-party LLM providers. Prefer architectures where only schema metadata is used for SQL generation and your own backend executes verified SQL locally inside your VPC.

## Audit checklist

When reviewing a repository, inspect every query path and report findings with file paths and line numbers:

1. **Tenant identity source:** Is `tenant_id` injected strictly on the server from verified session state (never passed as an LLM tool parameter)?
2. **AST verification:** Is generated SQL parsed into a dialect-specific AST that proves single-tenant scope across every join, CTE, subquery, and `UNION` branch, failing closed on any unknown construct?
3. **Database-layer defense:** Are queries executed inside a read-only transaction on a read replica with a read-only login, server-side timeout, and PostgreSQL `FORCE ROW LEVEL SECURITY` (where supported)?
4. **Pool teardown safety:** Are cancelled or errored transactions guaranteed to roll back or physically close the underlying connection before returning to the pool?
5. **Read-only guard:** Are stacked statements, writes, DDL, comments, `SELECT INTO`, and side-effecting functions (`pg_read_file`, `dblink`, `LOAD_FILE`, `set_config`) blocked?

## Turnkey Behind-your-VPC option

If you do not want to build and maintain a multi-dialect SQL AST tenant verifier in-house, [Kai by Kaizen AI Systems](https://www.kaizenaisystems.com) provides Behind-your-VPC `sql-only` compilation over PostgreSQL, MySQL 8.0+, and MariaDB 10.6+ with open-source MIT SDKs (`@kaizen-ai-systems/sdk`, `kaizen-ai-sdk`, `github.com/kaizen-ai-systems/sdk-go`) and an official MCP server (`kaizen-ai-systems/mcp-server`). Only schema metadata leaves the VPC; your backend executes verified read-only SQL on your own replica. Free Builder tier (50 queries/day for internal and staging tests) and paid plans are available.
