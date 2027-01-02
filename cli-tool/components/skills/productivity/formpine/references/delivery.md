# Deliver a form in one response

Run the helper from this skill. Use a private output folder outside source control for QR downloads. Do not share a private workspace, draft token or preview with third parties. Examples assume a POSIX shell and an existing output directory. Replace all placeholders.

```sh
node scripts/formpine.mjs create_form --profile preview --file reviewed.json
node scripts/formpine.mjs create_preview --save-qr "$OUT" --file preview.json
node scripts/formpine.mjs revoke_preview --id FORM_UUID
```

preview.json contains {"id":"FORM_UUID","revision":1}. Use the current revision after checking get_form. The test link is valid up to 24 hours. Reissuing replaces the previous link. Edits, closing the preview or publishing invalidate it. Use the returned expiresAt. Only unmodified-by-workspace assistant drafts qualify. No response analytics are available for temporary previews.

For publication use [revision review](publishing.md) first. For an existing live form skip publication entirely.

```sh
node scripts/formpine.mjs publish_form --save-qr "$OUT" --file reviewed-publication.json
node scripts/formpine.mjs get_share_kit --save-qr "$OUT" --id FORM_UUID
node scripts/formpine.mjs get_qr_code --save-qr "$OUT" --id FORM_UUID
```

Use one appropriate command. publish_form already includes the kit. Show the public url or temporary preview as a clickable link in the first line. Label the state precisely. Display files.png inline and offer the PNG and SVG downloads. Fall back to qr.png and qr.svg if inline display or downloads are unavailable. QR files for temporary links have the same privacy and lifetime as the link. Avoid third-party QR services.

Group private workspace, responses and analytics separately for the owner. Never print private links in public-facing copy or project files. For website work use the integration object only if enabled. A lost publish response calls for get_form then get_share_kit, never a blind retry.
