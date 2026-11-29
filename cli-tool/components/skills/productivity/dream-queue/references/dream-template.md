# Dream file template

Copy this structure into `.dreams/YYYY-MM-DD.md`. Translate the headings to the user's language. Leave out any section that would be empty, except "Tomorrow".

```markdown
# Dream YYYY-MM-DD

Repo: <name> · branch `<branch>` @ `<short sha>` · written YYYY-MM-DD HH:MM <tz>

## Risk tonight
- <what can be lost or break> — fix: `<command>` (not run)

## Tomorrow (YYYY-MM-DD)

1. **<Verb + object>**
   - Why now: <one clause> (<evidence: path:line, #PR, commit sha, CI run, "from conversation">)
   - First move: <action under 15 minutes>
   - Done when: <observable result>

2. **...**

3. **...**

## Waiting on others
- <what> — <who/where> (<evidence>)

## Decisions made today
- <decision> — <why>

## Dead ends
- <approach tried> — <why it failed>

## Done today
- <one line each, with commit or PR>

## Parked
- <item> — <why it can wait>
```

## Example

```markdown
# Dream 2026-11-28

Repo: acme-api · branch `feat/refresh-tokens` @ `3f2a91c` · written 2026-11-28 23:40 CLT

## Risk tonight
- 4 uncommitted files on `feat/refresh-tokens`, which has no upstream — fix: `git push -u origin feat/refresh-tokens` after committing (not run)

## Tomorrow (2026-11-29)

1. **Answer Ana's review on #212**
   - Why now: she requested changes 6 h ago and is blocked on the merge (#212, review "CHANGES_REQUESTED")
   - First move: open `src/auth/jwt.ts:88` and reply to her comment on the expiry constant
   - Done when: review re-requested and her thread resolved

2. **Finish the `/auth/refresh` endpoint**
   - Why now: half done today; rotation logic is in your head now and will not be tomorrow (uncommitted `src/routes/auth.ts`)
   - First move: run `npm test -- auth.refresh` and fix the first failure (token reuse case)
   - Done when: tests pass and the branch is pushed

3. **Unbreak `main` CI**
   - Why now: `lint` failing on main since 18:02 (CI run "ci.yml", failure)
   - First move: `npm run lint -- --fix` on main, check the diff
   - Done when: CI green on main

## Decisions made today
- Refresh tokens in Redis, not Postgres — revocation needs O(1) lookup

## Dead ends
- `jsonwebtoken` key rotation via `kid` callback — breaks with RS256 keys loaded from env; using `jose` instead

## Done today
- Login rate limiting (`a81c0de`)

## Parked
- API docs for the auth flow — nobody consumes them before the release
```
