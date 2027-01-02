# Recovery

- Local check fails — verify Node.js 18+, a local graphical session, browser launcher and unlocked system credential store. Do not fall back to plaintext storage. Remote agents cannot use a desktop browser on another host through this callback.
- Login expired or blocked — stop on refusal. If the user wants to retry, start a fresh login locally. Never expose a loopback listener publicly or paste tokens into chat.
- Validation failed — correct only the reported field, run validate again and show the result. Do not read unrelated files or upload rejected data.
- Unauthorized — check status and the active account. The helper handles missing task scopes before sending a write. Do not loop on denial. Never try another account automatically.
- Missing object — refresh the owner list, resolve the exact ID and stop if unavailable. A stale or edited object needs a fresh review.
- Quota, rate limit or temporary error — explain the limit, avoid repeated writes and check state before retrying. Do not upgrade a plan. Avoid reporting an unknown result as success.

For a lost create response, look up the returned requestId with get_form and check list_forms. Reuse that UUID only with identical content. If success is ambiguous, show the uncertainty before attempting another draft.
