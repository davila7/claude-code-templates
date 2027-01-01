# JSON contract for validate and create_form

Use title (1–80), optional intro (up to 200), language (en by default or zh) optional embed (boolean, default false) and fields (1–20). Every field needs a label (1–80), type and required boolean. Only the three choice types take options (2–20 distinct nonempty strings, each up to 60). Avoid very large option lists. Local validation caps input at 50,000 serialized bytes to reserve space for service metadata.

| Type | Intended answer |
| --- | --- |
| text | Short free response |
| textarea | Description or comments |
| email | Reply address |
| tel | Telephone number |
| date | Calendar day |
| single | One visible choice |
| multi | Several choices |
| select | One dropdown choice |
| rating | 1–5 stars, no custom scale |
| consent | Checkbox, optional for voluntary opt-in |

No HTML, scripts, hidden IDs, conditional rules or custom theme properties. The wrapper generates a fresh UUID requestId unless replaying an identical request after a connection failure. Local validation checks structure, not account quotas.
