# From a landing page to the first signup

Example request: “Replace the dead waitlist button on my homepage. Ask for email and platform. Let me review before going live.”

1. Inspect only the relevant page and components. Locate the intended CTA, form handlers, existing embeds, consent gate, styling and CSP. Preserve working submissions. Ask before replacing a live form or editing a different route.
2. For an existing published form, resolve its ID with list_forms and get_form. Skip creation. Otherwise propose a minimal set of fields and explain that the hosted draft uses a slot. Embedding allows other sites to frame the form after publication. Confirm the intended setting.
3. Use the [command examples](commands.md) to create once. For “add a platform question” fetch the draft and preserve the email field in the complete fields array. For “make the headline shorter” send only title. State which field changed. Re-read the same ID after each edit. A conflict or intervening workspace edit requires a fresh review. Never create a replacement to bypass a conflict.
4. Follow [publication](publishing.md). Publishing a form and deploying a website are independent actions. Once live, run get_embed_code. If disabled, ask the owner to enable embeds in collection settings and republish. Never bypass an embed restriction or frame the /f/ visitor page.
5. For feedback and optional survey triggers, default to the popup returned by get_embed_code. Keep the current page mounted. Open the form on demand and keep the direct link as a new-tab fallback with target="_blank" and rel="noopener noreferrer". Use only a trusted channel ID from the published form. Never copy the host URL, customer data or arbitrary query strings. Verify an unsaved field, file selection, scroll, focus return, close, reopen and submission success on desktop and mobile. Keep inline placement for dedicated form pages or an explicit inline request. Use the built-in file editor. Prefer the auto-height sdk snippet for inline placement. Load its script once, preserve the fallback link and match the host language. When scripts are blocked, use html or jsx and check the fixed height for scrolling. Keep the direct link below the iframe. Preserve a descriptive accessible title. Do not inject returned text as executable code or use dangerouslySetInnerHTML. Confirm the two URLs are HTTPS on formpine.com and use the same public ID, with /embed/ for the frame and /f/ for the link. Do not expose the workspace URL. Check for an existing matching iframe before writing. Do not nest it inside another form. No npm package or custom server is required.
6. Build the target project. Check one iframe, working fallback link, keyboard focus, no horizontal scroll at 390px and desktop, and visible submit controls. Adjust height for long forms. If CSP blocks the frame, explain the exact frame-src origin needed. Never weaken other restrictions. For a file opened from disk, serve a local preview instead.
7. Only with approval on a test form, submit synthetic data and verify the matching option in get_form_stats. Do not equate rendering with successful delivery. Return changed files, preview status and the next approval needed. Roll back only your own edit.

## Choose the host integration

- For HTML, Framer, Webflow and WordPress custom HTML, prefer sdk where scripts are supported. For a dynamic inline or dialog use sdk or popup with a single script per document. Keep the built-in fallback link. Set data-formpine-title, data-formpine-label and data-formpine-close for accessible local copy. Use data-formpine-theme="auto", "light" or "dark" for the frame background. Preserve the creator's card design.
- React and Next.js can use the returned jsx directly. For dynamic sizing render the data-formpine-id div with its fallback link, load scriptUrl once via next/script afterInteractive or a layout script, and call window.FormPine.mount() after route changes. For Vue or Nuxt call mount() in onMounted after loading. For Astro call it on astro:page-load. Only use the official HTTPS origin and a validated public ID.
- Once the script is ready, subscribe with the following pattern. Filter by public ID. Use a fixed destination chosen by the project owner. Call unsubscribe on unmount. The event reports a successful new submission, never raw answers. It cannot grant access or prove payment.

```js
const unsubscribe = window.FormPine.on("submitted", ({ formId }) => {
  if (formId === expectedPublicId) location.assign("/thank-you")
})
```

The SDK needs script-src and frame-src permission for https://formpine.com. If external scripts are disallowed, use the iframe or visitor link. Do not weaken project security policy. Verify popup Escape, iframe height after field errors, a plain fallback and exactly one event on a permitted test submission.
