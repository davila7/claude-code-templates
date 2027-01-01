# FormPine commands

Examples below run from the installed skill directory. Substitute the actual ID returned by the API. Pass publication JSON on stdin with a safe process API. Never interpolate customer text into shell code.

```sh
node scripts/formpine.mjs examples
node scripts/formpine.mjs validate --file examples/event-registration.json
node scripts/formpine.mjs create_form --file reviewed-form.json
node scripts/formpine.mjs list_forms
node scripts/formpine.mjs list_page --offset 50
node scripts/formpine.mjs get_form --id FORM_UUID
node scripts/formpine.mjs get_form_stats --id FORM_UUID --days 7
```

Only after approval, run publish_form with JSON such as `{"id":"FORM_UUID","revision":1,"confirmedTitle":"工作坊报名"}`. Use the exact approved title. List pages are ordered by most recent changes, up to 50 per page. Stop at a short page. Creation returns the workspace link and ID. get_form returns state, fields and revision. A published form also has a visitor URL.

## Edit and embed

Use action names after node scripts/formpine.mjs. Supply these objects via JSON stdin or --file. Replace FORM_UUID and revision with actual returned values. Only request optional forms:update for editing and forms:publish for publication. Existing grants may need a new login.

- create_form accepts `{"title":"Early access","embed":true,"fields":[{"type":"email","label":"Email","required":true}]}`. Embedding is off by default.
- get_form --id FORM_UUID returns current revision, title, intro, language, embed and fields.
- update_form accepts `{"id":"FORM_UUID","revision":1,"title":"Join the beta","embed":true}`. Omitted properties stay unchanged. Use forms:read and forms:update.
- For a second edit use `{"id":"FORM_UUID","revision":2,"fields":[{"type":"email","label":"Email","required":true},{"type":"single","label":"Platform","required":true,"options":["Mac","Windows"]}]}`. The fields array replaces all questions.
- After explicit approval of the latest draft, publish_form with `{"id":"FORM_UUID","revision":3,"confirmedTitle":"Join the beta"}`.
- get_embed_code --id FORM_UUID requires forms:read and returns url, embed, html and jsx. See [integration](embed.md).
