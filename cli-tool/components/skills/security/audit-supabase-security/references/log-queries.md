# Log queries

ClickHouse SQL for `query_logs`. Always pass `iso_timestamp_start` and
`iso_timestamp_end` (24 hours apart at most). Every value in `log_attributes` is
a string. These return counts, not emails or tokens; keep it that way.

## L1. Coverage

Run first. A source with no rows was not recorded, or nothing used it.

```sql
select source, count() as events, min(timestamp) as first_event, max(timestamp) as last_event
from logs
group by source
order by events desc
```

## L2. Who is probing

One row per IP that looks like a scan: unknown tables, unknown functions, denied
calls. A scan spread over several IPs shows similar counts and overlapping times.

```sql
select log_attributes['request.headers.cf_connecting_ip'] as ip,
  any(log_attributes['request.cf.asOrganization']) as network,
  count() as requests,
  countIf(log_attributes['request.path'] like '/auth/v1/%') as auth_calls,
  countIf(log_attributes['request.path'] like '/rest/v1/%' and log_attributes['request.path'] not like '/rest/v1/rpc/%' and toInt32OrZero(log_attributes['response.status_code']) = 404) as unknown_tables,
  countIf(log_attributes['request.path'] like '/rest/v1/rpc/%' and toInt32OrZero(log_attributes['response.status_code']) = 404) as unknown_functions,
  countIf(log_attributes['request.path'] like '/rest/v1/%' and log_attributes['request.method'] in ('POST', 'PATCH', 'PUT', 'DELETE')) as rest_writes,
  countIf(toInt32OrZero(log_attributes['response.status_code']) in (401, 403)) as denied,
  min(timestamp) as first_seen, max(timestamp) as last_seen
from logs
where source = 'edge_logs'
group by ip
having unknown_tables + unknown_functions + denied >= 5
order by unknown_tables + unknown_functions + denied desc
limit 50
```

Edge Function calls are in their own source:

```sql
select log_attributes['request.pathname'] as path,
  log_attributes['response.status_code'] as status,
  count() as requests,
  uniq(log_attributes['request.headers.cf_connecting_ip']) as ips
from logs
where source = 'function_edge_logs'
group by path, status
order by requests desc
limit 50
```

## L3. Password attacks, by hour

Failures far above the project's usual level, from many IPs, are credential
stuffing or brute force. Compare with a normal day before calling it one. A 400 is
also the answer to an unconfirmed email or a malformed request: `failed` is an
upper limit, and the `invalid_credentials` rows in L5 are the real wrong passwords.

```sql
select toStartOfHour(timestamp) as hour,
  countIf(toInt32OrZero(log_attributes['response.status_code']) = 400) as failed,
  countIf(toInt32OrZero(log_attributes['response.status_code']) = 429) as rate_limited,
  countIf(toInt32OrZero(log_attributes['response.status_code']) = 200) as succeeded,
  uniq(log_attributes['request.headers.cf_connecting_ip']) as ips
from logs
where source = 'edge_logs'
  and log_attributes['request.path'] = '/auth/v1/token'
  and log_attributes['request.search'] like '%grant_type=password%'
group by hour
order by hour
```

## L4. Did a guess work

IPs with several rejected sign-ins (see the note on 400 in L3) and at least one
success. It is a list to confirm, not proof.

```sql
select log_attributes['request.headers.cf_connecting_ip'] as ip,
  any(log_attributes['request.cf.asOrganization']) as network,
  countIf(toInt32OrZero(log_attributes['response.status_code']) = 400) as failed,
  countIf(toInt32OrZero(log_attributes['response.status_code']) = 200) as succeeded,
  min(timestamp) as first_seen, max(timestamp) as last_seen
from logs
where source = 'edge_logs'
  and log_attributes['request.path'] = '/auth/v1/token'
  and log_attributes['request.search'] like '%grant_type=password%'
group by ip
having failed >= 5 and succeeded >= 1
order by failed desc
limit 50
```

An attacker who changes IP on every try does not show here. Compare the
successes in L3 with the sessions in D7 of `database-checks.md`.

## L5. Auth activity by endpoint and error

Shows sign-up abuse, emails sent to people who did not ask, and admin attempts.

```sql
select log_attributes['path'] as path,
  log_attributes['status'] as status,
  log_attributes['error_code'] as error_code,
  count() as events
from logs
where source = 'auth_logs' and log_attributes['path'] != ''
group by path, status, error_code
order by events desc
limit 50
```

Emails Auth really sent, by type:

```sql
select log_attributes['mail_type'] as mail_type, count() as sent, min(timestamp) as first_sent, max(timestamp) as last_sent
from logs
where source = 'auth_logs' and log_attributes['event'] = 'mail.send'
group by mail_type
order by sent desc
```

Reading it: `invalid_credentials` = wrong password. `user_already_exists` on
`/signup` = the caller learned that an address is registered. `not_admin` on
`/admin/users` = someone tried the admin API with the public key. `200` on `/otp`
or `/recover` does not always mean an email left: check the second query. If that
one is empty but L5 shows 200 on those paths, report the emails as unknown.

## L6. Writes with a public key

Every write that did not use a secret key. Look at the paths that returned 2xx
and confirm in the table whether a row changed.

```sql
select log_attributes['request.method'] as method,
  log_attributes['request.path'] as path,
  toInt32OrZero(log_attributes['response.status_code']) as status,
  log_attributes['request.sb.jwt.authorization.payload.role'] as jwt_role,
  count() as requests,
  uniq(log_attributes['request.headers.cf_connecting_ip']) as ips
from logs
where source = 'edge_logs'
  and log_attributes['request.method'] in ('POST', 'PATCH', 'PUT', 'DELETE')
  and (log_attributes['request.path'] like '/rest/v1/%'
    or log_attributes['request.path'] like '/storage/v1/%'
    or log_attributes['request.path'] like '/graphql/v1%')
  and log_attributes['request.sb.jwt.authorization.payload.role'] != 'service_role'
  and log_attributes['request.sb.jwt.apikey.payload.role'] != 'service_role'
group by method, path, status, jwt_role
order by status, requests desc
limit 100
```

The role fields come from legacy JWT keys. With `sb_publishable_` and
`sb_secret_` keys they can be empty, so server writes may appear here too:
separate them by network before drawing conclusions. `POST` to `/rest/v1/rpc/`
is a function call, not always a write.

## L7. Secret key used from somewhere new

Networks that used the `service_role` key. The user should recognize each one
(hosting, CI, office). Serverless and edge hosts (Cloudflare Workers, for
example) call from a location near each visitor, so one known host in many
countries is normal. An unknown network is the signal, not a new country.

```sql
select log_attributes['request.cf.asOrganization'] as network,
  log_attributes['request.cf.country'] as country,
  count() as requests,
  uniq(log_attributes['request.headers.cf_connecting_ip']) as ips,
  min(timestamp) as first_seen, max(timestamp) as last_seen
from logs
where source = 'edge_logs'
  and (log_attributes['request.sb.jwt.authorization.payload.role'] = 'service_role'
    or log_attributes['request.sb.jwt.apikey.payload.role'] = 'service_role')
group by network, country
order by requests desc
limit 50
```

The fields come from legacy JWT keys, so use of an `sb_secret_` key may not show
here. If the project has those keys, report their use as not checked.

## L8. Direct database logins

Failed Postgres passwords, on the direct connection and both poolers.

```sql
select source, toStartOfHour(timestamp) as hour, count() as failures
from logs
where source in ('postgres_logs', 'supavisor_logs', 'pgbouncer_logs')
  and match(event_message, '(?i)password authentication failed|no pg_hba.conf entry|wrong password|SASL authentication failed')
group by source, hour
order by hour
limit 100
```

Successful connections are recorded only when **Log connections** is on, which is
off by default on new projects.
