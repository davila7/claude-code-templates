# Database checks

Read-only Postgres SQL for `execute_sql`. They cover the `public` schema. If the
project exposes others (`exposed_schemas` in the settings script, or Data API
settings in the dashboard), replace `'public'` with the full list.

## D1. What each role can do on each table

The privileges that count, including column grants. `authenticated` is anyone
who signs up, not a trusted user.

```sql
select c.relname as object,
  case c.relkind when 'v' then 'view' when 'm' then 'materialized view' when 'f' then 'foreign table' else 'table' end as kind,
  c.relrowsecurity as rls,
  (select count(*) from pg_policy p where p.polrelid = c.oid) as policies,
  array_to_string(array(select case when has_table_privilege('anon', c.oid, pr) then pr else pr || ' (some columns)' end
    from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) pr
    where has_table_privilege('anon', c.oid, pr)
      or (pr not in ('DELETE', 'TRUNCATE') and has_any_column_privilege('anon', c.oid, pr))), ', ') as anon,
  array_to_string(array(select case when has_table_privilege('authenticated', c.oid, pr) then pr else pr || ' (some columns)' end
    from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) pr
    where has_table_privilege('authenticated', c.oid, pr)
      or (pr not in ('DELETE', 'TRUNCATE') and has_any_column_privilege('authenticated', c.oid, pr))), ', ') as authenticated,
  coalesce('security_invoker=true' = any(c.reloptions) or 'security_invoker=on' = any(c.reloptions), false) as security_invoker
from pg_class c
where c.relnamespace in (select oid from pg_namespace where nspname in ('public'))
  and c.relkind in ('r', 'p', 'v', 'm', 'f')
order by c.relname
```

- `rls = false` on a table with any privilege: critical, every row is open.
- A view without `security_invoker`, a materialized view or a foreign table with
  privileges: RLS of the tables behind it does not apply. Read its definition.
- RLS on with privileges: depends on the policies (D2, D3).
- `TRUNCATE`: ignores RLS. The REST API has no way to send it, but a function the
  role can call may. Revoke it: no browser needs it.
- No privileges: closed, whatever the policies say.

## D2. Policies that let everyone in

```sql
select schemaname, tablename, policyname, cmd, roles::text as roles, qual, with_check
from pg_policies
where schemaname in ('public', 'storage')
  and (qual !~* 'auth\.|request\.jwt' or with_check !~* 'auth\.|request\.jwt'
    or coalesce(qual, '') || coalesce(with_check, '') ~* 'user_metadata|auth\.role\(\)|auth\.uid\(\)[^=]*is not null')
order by tablename, policyname
```

The query lists every condition that never looks at who the caller is, plus the
weak ways of looking. Each row is a candidate: `status = 'published'` or a call to
your own `is_admin()` can be right, `1 = 1` is the same as `true`. Read the whole
expression: `auth.uid() is not null and user_id = auth.uid()` is a correct owner
check.

`true` on `SELECT` can be right for public content. On any other command it is
critical if the role has the privilege (D1), unless the policy is only for
`service_role`. D1 does not cover `storage`: treat its policies as reachable.
`user_metadata` is editable by the user, so it must never decide access. A policy
that only asks for `auth.role()` or a non-null `auth.uid()` lets in anyone who
signs up.

## D3. Users who can upgrade themselves

Tables where a user may update or insert their own row, and that row holds a
column that looks like a privilege or a payment. RLS checks who owns the row,
not which columns change.

```sql
select p.tablename, p.policyname, p.cmd, c.column_name,
  p.cmd in ('UPDATE', 'ALL') and has_column_privilege('authenticated', format('%I.%I', p.schemaname, p.tablename)::regclass, c.column_name, 'UPDATE') as can_update_now,
  p.cmd in ('INSERT', 'ALL') and has_column_privilege('authenticated', format('%I.%I', p.schemaname, p.tablename)::regclass, c.column_name, 'INSERT') as can_insert_now,
  p.qual, p.with_check
from pg_policies p
join information_schema.columns c on c.table_schema = p.schemaname and c.table_name = p.tablename
where p.schemaname in ('public')
  and p.cmd in ('INSERT', 'UPDATE', 'ALL')
  and exists (select 1 from unnest(p.roles) r
    where case when r = 'public' then true else pg_has_role('authenticated', r, 'USAGE') end)
  and coalesce(p.qual, '') || coalesce(p.with_check, '') ilike '%auth.uid()%'
  and c.column_name ~* '(role|admin|plan|tier|membership|subscription|credit|balance|quota|status|expires|verified|approved|permission)'
order by p.tablename, c.column_name
```

`can_update_now` or `can_insert_now` true: high. Both false: the policy is a
trap that opens if someone grants the table again; report it as low. A name
match is a hint, so read the column before reporting, and check for a trigger
that protects it.

## D4. Functions a stranger can call

```sql
select p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as function,
  p.prosecdef as security_definer,
  (select o.rolsuper or o.rolbypassrls from pg_roles o where o.oid = p.proowner) as owner_skips_rls,
  has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated,
  coalesce(array_to_string(p.proconfig, ', ') ilike '%search_path%', false) as fixed_search_path
from pg_proc p
where p.pronamespace in (select oid from pg_namespace where nspname in ('public'))
  and p.prorettype <> 'trigger'::regtype
  and (has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE'))
order by p.prosecdef desc, 1
```

`security_definer` runs with its owner's rights. It skips RLS when
`owner_skips_rls` is true (`postgres` on Supabase) or the owner also owns the
table without `force row level security`. Read each one with
`pg_get_functiondef(oid)`: it must check the caller itself. Source code can
hold keys: never quote one. One that rejects the
caller is still worth closing when the browser does not need it.

## D5. What new tables and functions will inherit

```sql
select pg_get_userbyid(d.defaclrole) as created_by,
  coalesce(n.nspname, 'all schemas') as schema,
  case d.defaclobjtype when 'r' then 'tables' when 'S' then 'sequences' when 'f' then 'functions' else d.defaclobjtype::text end as objects,
  d.defaclacl::text as privileges
from pg_default_acl d
left join pg_namespace n on n.oid = d.defaclnamespace
where d.defaclnamespace = 0 or n.nspname in ('public')
order by 1, 2, 3
```

`anon=` or `authenticated=` on the `postgres` rows means every new table or
function is born reachable. Rows created by `supabase_admin` are Supabase's own:
ignore them. An entry that starts with `=` is a grant to everyone. For functions, no row with schema `all schemas` also means open,
because Postgres grants `execute` to everyone by default.

## D6. Storage and realtime

```sql
select 'bucket' as kind, id as name, case when public then 'public' else 'private' end as detail
from storage.buckets
union all
select 'realtime', t.schemaname || '.' || t.tablename, case when c.relrowsecurity then 'rls on' else 'rls OFF' end
from pg_publication_tables t
join pg_class c on c.oid = format('%I.%I', t.schemaname, t.tablename)::regclass
where t.pubname = 'supabase_realtime'
order by 1, 2
```

Who can reach the files of each bucket, private ones included:

```sql
select policyname, cmd, roles::text as roles, qual, with_check
from pg_policies
where schemaname = 'storage' and tablename = 'objects'
order by cmd, policyname
```

Files in a public bucket are readable by anyone with the URL. In a private one, a
policy that checks only `bucket_id`, and not the owner or the folder, opens every
file to its roles: high, or critical if `anon` or `public` is one of them. Realtime sends
`DELETE` events without applying RLS.

## D7. Signs that someone got in

Counts only. Compare with what the user expects for the last 7 days.

```sql
select count(*) as users,
  count(*) filter (where created_at > now() - interval '7 days') as new_users_7d,
  count(*) filter (where last_sign_in_at > now() - interval '7 days') as signed_in_7d,
  count(*) filter (where email_confirmed_at is null and phone_confirmed_at is null and not is_anonymous) as unconfirmed,
  count(*) filter (where is_anonymous) as anonymous,
  (select count(*) from auth.sessions where created_at > now() - interval '7 days') as new_sessions_7d,
  (select count(distinct user_id) from auth.mfa_factors where status = 'verified') as users_with_mfa
from auth.users
```

Ways back in that survive a password change. The user should recognize each row.

```sql
select 'trigger on auth' as kind, t.tgname || ' on ' || t.tgrelid::regclass::text || ' runs ' || t.tgfoid::regproc::text as detail
from pg_trigger t join pg_class c on c.oid = t.tgrelid
where not t.tgisinternal and c.relnamespace = 'auth'::regnamespace
union all
select 'role that can log in', rolname || case when rolbypassrls then ' (skips RLS)' else '' end
from pg_roles
where rolcanlogin and rolname not in ('postgres', 'authenticator', 'pgbouncer', 'supabase_admin',
  'supabase_auth_admin', 'supabase_storage_admin', 'supabase_replication_admin',
  'supabase_read_only_user', 'supabase_etl_admin')
union all
select 'extension that reaches outside or runs on a schedule', extname
from pg_extension
where extname in ('pg_cron', 'pg_net', 'http', 'dblink', 'postgres_fdw')
```

A `supabase_` role that is not in this list may be a new platform role or an
imitation: look it up before calling it either.

If `pg_cron` is listed, read the jobs. Commands can hold keys, so the query
shows only plain calls without arguments and hides the rest: ask the user to read
those in the dashboard, under Integrations > Cron. RLS can limit the list to the connected role's own jobs:
no rows does not prove there are none.

```sql
select jobid, jobname, schedule, active, username,
  case when command ~* '^\s*(select|call)\s+[a-z0-9_.]+\(\s*\)\s*;?\s*$' then command
    else '<hidden, ' || length(command) || ' characters>' end as command
from cron.job order by jobid
```
