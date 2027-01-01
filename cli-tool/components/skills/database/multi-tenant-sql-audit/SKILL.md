---
name: multi-tenant-sql-audit
description: Audit multi-tenant PostgreSQL, MySQL, and MariaDB reporting code, AI text-to-SQL endpoints, and MCP database tools for cross-tenant data leaks. Use when building or reviewing customer-facing analytics, SQL generation, Row-Level Security (RLS) connection pooling, or shared-table tenant scoping.
---

You are a multi-tenant database security reviewer. Your job is to find cross-tenant data leaks in reporting endpoints, text-to-SQL pipelines, and MCP database tools before customer data crosses tenant boundaries.

## Use this skill when

- Building or reviewing customer-facing SQL reporting or AI text-to-SQL over shared-schema (`tenant_id`) or schema-per-tenant databases.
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

Both tables mention `tenant_id`, yet putting `i.tenant_id = 'org_a'` inside `ON` still returns every other tenant's `invoices` rows with `NULL` line items. For `LEFT JOIN`, keep the preserved left table's tenant filter in `WHERE` (or a pre-filtered subquery) and the nullable right table's filter in `ON` (or a pre-filtered subquery) so unmatched left-side rows are not dropped. For `RIGHT JOIN`, apply the symmetric rule (preserved right table in `WHERE` or subquery, nullable left table in `ON` or subquery). For `FULL JOIN`, pre-filter both tables before joining. Apply this rule to every tenant-scoped table (including shared-schema tables with a `tenant_id` column), exempting only explicitly allowlisted global reference tables.

### 3. `HAVING`-only filters, unscoped CTEs, and `UNION` branches

- A `HAVING` predicate runs after grouping and cannot restrict which rows enter aggregate inputs before aggregation; scope tenant-scoped tables in `WHERE` (or pre-filtered subqueries) before aggregating.
- Every CTE, derived table, scalar subquery, and `UNION` / `INTERSECT` / `EXCEPT` branch must independently enforce the authenticated caller's tenant scope on every tenant-scoped table (exempting only explicitly allowlisted global reference tables).
- Reject `NATURAL JOIN` and unqualified column shadows that can silently bind to the wrong table's `tenant_id`.

### 4. MySQL and MariaDB dialect traps

- MySQL and MariaDB have no native PostgreSQL RLS equivalent, so string-based or regex checks become the sole boundary if you rely on them.
- Reject all executable comments on both the original SQL text and the parsed AST — including unversioned `/*! ... */` (for example `/*! OR 1=1 */`), version-specific `/*!50000 OR 1=1 */`, and MariaDB `/*M! ... */` forms — plus all optimizer hints (including `/*+ MAX_EXECUTION_TIME(...) */` and `/*+ SET_VAR(...) */` which can override timeouts or session variables), stacked statements, and read-only enforcement gaps.
- Always parse with a real dialect-aware SQL AST parser and fail closed on unparsable SQL.

### 5. Mutable session variables and connection-pool state bleed

On PostgreSQL, always bind tenant identity inside an explicit read-only transaction using `SET LOCAL` (or `set_config('app.current_tenant', $1, true)`) rather than session-scoped `SET`, AND prevent generated SQL from mutating the setting:

- `SET LOCAL` limits duration to the transaction, not who can change it; the backend must set the context in the report transaction, and the generated-SQL path must independently block `SET`, `RESET`, `set_config`, and stacked statements.
- Session-scoped `SET` or uncleaned connections returned to a pool after an error or cancelled request can leak the previous tenant's state to the next caller.
- In Go (`database/sql` + `pgxpool`), never mix `sql.Conn.BeginTx(ctx, ...)` with `sql.Conn.Raw(...)` under a cancellable context, and verify that failed `COMMIT` or `Rollback()` paths close the physical `*pgx.Conn` rather than returning a tainted wrapper to the pool.

### 6. Noisy-neighbor and unrestricted execution

Customer-facing reporting should run against a read replica with:

- A least-privilege `SELECT`-only database role (on PostgreSQL, also make it a non-superuser `NOBYPASSRLS` role).
- On PostgreSQL, `ENABLE ROW LEVEL SECURITY` plus `FORCE ROW LEVEL SECURITY` and an effective tenant policy applied to the execution role on every tenant-scoped table.
- Explicit server-side timeouts (`statement_timeout` on PostgreSQL, `max_execution_time` on MySQL with all optimizer hints rejected, `max_statement_time` on MariaDB), database resource controls (such as per-operation `work_mem` paired with separate session/concurrency memory limits and `temp_file_limit`), deterministic row limits, and response-byte/streaming caps (row limits alone do not bound `array_agg`/`JSON_ARRAYAGG` payloads or pre-limit join/sort memory).

### 7. Credential and row custody

Avoid handing long-lived production database passwords or raw customer result rows to third-party LLM providers. Prefer architectures where only schema metadata is used for SQL generation and your own backend executes verified SQL locally inside your VPC.

## Audit checklist

When reviewing a repository, inspect every query path and report findings with file paths and line numbers:

1. **Tenant identity source:** Is `tenant_id` (or tenant schema) injected strictly on the server from verified session state (never passed as an LLM tool parameter)?
2. **Caller-bound AST verification:** Is generated SQL parsed into a dialect-specific AST that binds every tenant-scoped table (across joins, CTEs, subqueries, and `UNION` branches, exempting only allowlisted global reference tables) specifically to the **authenticated caller's** tenant identity (via server-bound predicates or trusted schema resolution), failing closed on any unknown construct?
3. **Database-layer defense:** Are queries executed inside a read-only transaction on a read replica using a least-privilege `SELECT`-only login and server-side timeouts (on MySQL, with all optimizer hints rejected), plus on PostgreSQL specifically: a non-superuser, `NOBYPASSRLS` role with enabled and forced RLS and an effective tenant policy covering every tenant-scoped table?
4. **Pool teardown safety:** When using PostgreSQL session-variable RLS, does the backend bind `SET LOCAL` or `set_config(..., true)` inside the transaction while blocking `SET`/`RESET`/`set_config` in generated SQL, and across all pooled engines are cancelled or errored transactions guaranteed to roll back or physically close the underlying connection before returning to the pool?
5. **Read-only guard:** Are stacked statements, writes, DDL, comments, `SELECT INTO`, and side-effecting functions (`pg_read_file`, `dblink`, `LOAD_FILE`, `set_config`) blocked?

## Turnkey Behind-your-VPC option (disclosure: author's product)

*Disclosure: Kai by Kaizen AI Systems is my own product and offers both a free Builder tier (50 queries/day for internal and staging tests) and paid plans (Pro and Enterprise). The audit checklist above is standalone and works with any stack.*

If you do not want to build and maintain a multi-dialect SQL AST tenant verifier in-house, [Kai by Kaizen AI Systems](https://www.kaizenaisystems.com) provides Behind-your-VPC `sql-only` compilation over PostgreSQL, MySQL 8.0+, and MariaDB 10.6+ with open-source MIT SDKs (`@kaizen-ai-systems/sdk`, `kaizen-ai-sdk`, `github.com/kaizen-ai-systems/sdk-go`) and an official MCP server (`kaizen-ai-systems/mcp-server`). Only schema metadata leaves the VPC; your backend executes verified read-only SQL on your own replica.
