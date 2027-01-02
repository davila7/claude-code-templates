# Fix and verify

Each step is a separate approval. Say what it does, what it could break, and how
to undo it. Do not delete users, tables or projects to "clean up": revoking
access stops the attack and keeps the evidence.

## Order during an attack

If a secret key is being used by a stranger right now, retire it before anything
else and accept the outage. Otherwise:

1. **Save the evidence** (aggregated log results, in a local file outside git).
2. **Close the door being used.** One of:
   - Auth not needed: turn off the providers and new sign-ups in Authentication >
     Sign In / Providers. Magic link and reset emails stop too.
   - Auth needed: see "Protect sign-in".
   - Old app: take its frontend offline **and** revoke its tables and functions.
     Taking the site down alone leaves the API open to anyone who has the key.
3. **Revoke what `anon` and `authenticated` should not reach.**
4. **Rotate keys**, if a secret key may have leaked. Create the new one, replace
   it everywhere, then retire the old one. Disabling the legacy keys disables `anon` and
   `service_role` together.
5. **Sign out the affected accounts** and reset their passwords, if a guess
   worked. JWTs already issued stay valid until they expire (one hour by default).
6. **Verify from outside**, and check that the live product still works.
7. Hardening: default privileges, network restrictions, Postgres upgrade.

## Protect sign-in

Supabase's order: passkeys first, then CAPTCHA where passkeys are not possible.

- **Passkeys** (Authentication > Passkeys). They are experimental in Supabase
  and need client changes. They protect an account only when the password is no
  longer a way in, so keep CAPTCHA on while passwords exist.
- **CAPTCHA** on sign-up, sign-in and password reset (Turnstile or hCaptcha).
  **Ship the frontend change first.** Turning it on before the app sends a
  CAPTCHA token blocks every real user.
- **Leaked password protection**: Pro plan or higher.
- **Email confirmation** on. Existing unconfirmed users will need to confirm.
- **Rate limits** in Authentication > Rate Limits. They count per IP, so they
  slow down a distributed attack but do not stop it. If a server signs users in
  for the browser, all users share its IP: set up IP forwarding before lowering.
- **MFA** for admins and accounts that handle money.
- **Security notification emails** for changed passwords, emails and factors.

## Close tables and functions

Replace the names and run only what the audit proved unnecessary. Use a
migration so it is recorded.

```sql
-- a table the browser does not need (this also removes grants on its columns)
revoke all on table public.your_table from public, anon, authenticated;

-- a function the browser does not need: PUBLIC too, or the revoke has no effect
revoke execute on function public.your_function(uuid) from public, anon, authenticated;

-- new tables and sequences start closed
alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all on sequences from anon, authenticated;

-- new functions start closed: both statements are needed, and it affects
-- every schema where postgres creates functions
alter default privileges for role postgres
  revoke execute on functions from public;
alter default privileges for role postgres in schema public
  revoke execute on functions from anon, authenticated;
```

Repeat the `in schema public` statements for every schema the Data API exposes
(the script's `exposed-schemas` line).

After the default privileges change, each new table needs an explicit `grant`
plus RLS policies. If it has a `serial` column, whoever inserts also needs
`grant usage on sequence public.your_table_id_seq`; `identity` columns do not. Tell the team: a new table that answers "permission denied" is
this working.

Users who can change their own plan or role: RLS chooses rows, not columns. Take
the column away instead of adding a policy.

```sql
revoke insert, update on table public.profiles from public, anon, authenticated;
grant insert (id, display_name, avatar_url) on table public.profiles to authenticated;
grant update (display_name, avatar_url) on table public.profiles to authenticated;
```

Check `delete` too: a user who can delete and insert their row can replace it.
Leave `insert` out if a trigger or the server creates the row.

Watch for:

- Functions used **inside RLS policies** need `execute` for the role that runs
  the query. Revoking it breaks those policies. Search `pg_policies` first.
- `revoke ... from anon` on a table whose access comes from column grants: check
  `has_any_column_privilege`, not only `has_table_privilege`.
- Another app on the same database. Search its code before each revoke.

## Network

Network restrictions cover Postgres and its poolers, **not** the HTTPS APIs, so
they do not stop sign-in attacks. Applying them drops pooler connections at once
and cuts Edge Functions that connect straight to Postgres. List every server
that connects, IPv4 and IPv6, before applying. Platforms without fixed IPs
(most serverless hosts) will lose access.

A minor Postgres upgrade takes the database offline for some minutes: let the
user pick the time, and have a recent backup.

## Verify from outside

Use the public key, as a stranger would, and only on the user's own project.
These are all `GET` requests:

```bash
# sign-up and providers: disable_signup, external, mailer_autoconfirm
curl -s "$SUPABASE_URL/auth/v1/settings" -H "apikey: $SUPABASE_PUBLISHABLE_KEY"

# a closed table answers 401 or 403, and so does one with some columns open.
# limit=0 so no row is ever printed
curl -s "$SUPABASE_URL/rest/v1/your_table?select=*&limit=0" -H "apikey: $SUPABASE_PUBLISHABLE_KEY"
```

A 401 or 403 on `select=*` is not proof by itself: the role may still read single
columns. Confirm with D1 that it lists no privilege.

`200` with `[]` means the role can still query the table. It says nothing about
which rows RLS lets through: D1 to D3 answer that. It is fine for a table the app uses, and a missing revoke for one it does not.

To check that a write is blocked, do not send one. Use D1 again, or `select
has_any_column_privilege('anon', 'public.your_table', 'UPDATE')`, which also sees
grants on single columns.

Then run the database checks again, ask the user to confirm the live product
works (one sign-in and one save, in their own app), and read the logs an hour and a day later. Report
before and after for each fix.
