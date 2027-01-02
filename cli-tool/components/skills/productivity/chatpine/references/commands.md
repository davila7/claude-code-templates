# ChatPine commands

Use the installed skill directory. Commands accept JSON on stdin or --file. Replace SITE_ID with a validated 24- or 32-character lowercase hex public ID.

```sh
node scripts/chatpine.mjs examples
node scripts/chatpine.mjs validate --file examples/technical-support.json
node scripts/chatpine.mjs draft_support --file approved-support.json
node scripts/chatpine.mjs list_sites
node scripts/chatpine.mjs list_page --offset 50
node scripts/chatpine.mjs get_install --id SITE_ID
node scripts/chatpine.mjs get_site_stats --id SITE_ID --days 7
node scripts/widget-check.mjs --site SITE_ID
node scripts/widget-check.mjs path/to/layout.html
```

For draft_support, supply title (80 characters), greeting (240), handoff (240) and faq (1–20). Each FAQ entry needs a unique question (180), answer (900) and source (300). The command returns the reviewed structure locally. It does not create knowledge or update an agent.

The owner list returns up to 50 sites per page. Stop at a short page. get_install returns the public snippet and a loaded flag for past activity on an allowed origin. This flag cannot prove the current installation works. Use the browser checklist in installation.md.

Run --help for the installed command list. Put --profile NAME before other flags. Examples for a previously selected site follow. Pass full JSON for writes. Use the exact ID and latest revision from the service.

```sh
node scripts/chatpine.mjs list_sites --profile full
node scripts/chatpine.mjs get_site --id SITE_ID
node scripts/chatpine.mjs search_knowledge <<'JSON'
{"id":"SITE_ID","query":"shipping"}
JSON
node scripts/chatpine.mjs get_knowledge_diff --id SITE_ID
```

See [site operations](operations.md), [knowledge](knowledge.md) and [project sync](project-sync.md) for payloads and side effects. Keep remote JSON below 65,000 bytes.
