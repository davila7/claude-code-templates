# Live form operations

## Design from the project

Run propose_form with {"file":"src/pages/pricing.tsx","language":"en","title":"Request a quote"}. Use the suggested template and minimal draft. Refine the copy from verified facts and the user’s purpose. Remove unnecessary personal data. Run validate on draft before creation. For integration follow embed.md.

On an authorized test form submit one synthetic answer through the embedded UI. Capture only the returned submission id, never cookies or answers. verify_submission takes {"id":"FORM_UUID","receipt":"SUBMISSION_ID"}. Check received, ver and delivery and use responses to locate the same record. A private preview cannot create a receipt. Never repeat a submission just because verification is delayed.

## Edit or recover a published form

Use get_form and list_form_versions with id. Optional offset pages history by 30. Use review_form_change for one proposal, without changing the live form.

- Edit with {"id":"FORM_UUID","revision":4,"patch":{"intro":"Choose one workshop.","embed":true}}. A patch can also include title or the entire fields array. Keep existing field order, meanings and choices wherever possible. Use the workspace for custom forms.
- Restore with {"id":"FORM_UUID","revision":4,"fromVersion":2}. Never substitute another version if unavailable.
- Compare before and after including required questions, options and embed settings. State which visitors will be affected and confirm the exact change. Then apply_form_change with the identical input plus review, confirmedTitle (current title) and confirmed:true. Use the returned value of review verbatim. A stale request needs a fresh review. The public URL stays the same. Historical responses retain their original version. Verify the new public page and return the share kit.

## Delivery to another service

get_delivery_status takes id. Check whether a connection already exists. Never overwrite an integration. Webhook payloads can include personal answers. Identify the exact destination, who controls it, data transfers and purpose, then obtain separate approval for a synthetic test and for future deliveries.

Use a user-configured environment with FORMPINE_WEBHOOK_URL and FORMPINE_WEBHOOK_SECRET (16–128 characters). Never read, echo or pass the values as arguments or in the conversation. Supported HTTPS hosts include hooks.zapier.com, hook.eu1.make.com, hook.eu2.make.com, hook.us1.make.com, hook.us2.make.com and webhook.site. Use webhook.site only for synthetic data. Do not relay to a different service without authorization.

Run connect_webhook with {"id":"FORM_UUID","confirmedHost":"hooks.zapier.com","confirmed":true,"testOnly":true}. Verify the test at the receiver before separately approving testOnly:false. Verify Poppy-Signature over Poppy-Timestamp + "." + raw payload using the existing HMAC-SHA256 convention. Deduplicate by Idempotency-Key. Verify delivery counts after an approved submission. Remove or rotate credentials in the workspace.

## Review performance

Pass only views, starts and completed from get_form_stats to diagnose_conversion. Report denominators and the UTC window, propose one experiment and compare equal periods after it. Do not infer which field caused abandonment from aggregate data.
