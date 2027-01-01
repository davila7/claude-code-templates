const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const config = {
  issuer: "https://formpine.com",
  path: "/api/agent/v1",
  app: "FormPine",
  scopes: [
    "forms:revise",
    "forms:integrate",
    "forms:read",
    "forms:create",
    "forms:update",
    "stats:read",
    "forms:publish",
    "forms:preview",
  ],
  profiles: {
    preview: ["forms:read", "forms:create", "forms:update", "forms:preview"],
    full: [
      "forms:preview",
      "forms:read",
      "forms:create",
      "forms:update",
      "forms:publish",
      "stats:read",
    ],
    draft: ["forms:read", "forms:create", "forms:update"],
    analytics: ["forms:read", "stats:read"],
    publish: ["forms:read", "forms:publish"],
  },
  required: {
    list_form_versions: ["forms:read"],
    review_form_change: ["forms:read"],
    apply_form_change: ["forms:read", "forms:revise"],
    get_delivery_status: ["forms:read"],
    connect_webhook: ["forms:read", "forms:integrate"],
    verify_submission: ["forms:read", "stats:read"],

    list_forms: ["forms:read"],
    get_form: ["forms:read"],
    create_form: ["forms:read", "forms:create", "forms:update"],
    get_form_stats: ["forms:read", "stats:read"],
    update_form: ["forms:read", "forms:update"],
    publish_form: ["forms:read", "forms:publish"],
    get_embed_code: ["forms:read"],
    get_share_kit: ["forms:read"],
    get_qr_code: ["forms:read"],
    create_preview: ["forms:read", "forms:preview"],
    revoke_preview: ["forms:read", "forms:preview"],
  },
  id: uuid,
  list: "list_forms",
  inputs: {
    list_form_versions: [],
    review_form_change: [],
    apply_form_change: [],
    get_delivery_status: [],
    connect_webhook: [],
    verify_submission: [],

    list_page: ["offset"],
    get_embed_code: ["id"],
    get_share_kit: ["id"],
    get_qr_code: ["id"],
    create_preview: ["id", "revision"],
    revoke_preview: ["id"],
    update_form: [],
    get_form: ["id"],
    publish_form: ["id", "revision", "confirmedTitle"],
    get_form_stats: ["id", "days"],
    create_form: [],
  },
};
function ensure(x, msg) {
  if (!x) throw Error(msg);
}
const text = (x, n) =>
  typeof x === "string" && x.trim() && x.trim().length <= n;
const shape = (x, keys) =>
  x &&
  typeof x === "object" &&
  !Array.isArray(x) &&
  Object.keys(x).every((k) => keys.includes(k));
export function validate(d) {
  ensure(
    !d || d.embed === undefined || typeof d.embed === "boolean",
    "embed must be a boolean",
  );
  ensure(
    shape(d, ["title", "intro", "language", "requestId", "fields", "embed"]) &&
      text(d.title, 80),
    "Expected a title (1–80) and supported form properties",
  );
  ensure(
    !("intro" in d) || (typeof d.intro === "string" && d.intro.length <= 200),
    "Intro must be at most 200 characters",
  );
  ensure(
    !("language" in d) || ["en", "zh"].includes(d.language),
    "Use en or zh",
  );
  ensure(
    !("requestId" in d) ||
      (typeof d.requestId === "string" && uuid.test(d.requestId)),
    "Use a UUID for requestId",
  );
  ensure(
    Array.isArray(d.fields) && d.fields.length >= 1 && d.fields.length <= 20,
    "Supply 1–20 fields",
  );
  d.fields.forEach((f, i) => {
    const at = "Field " + (i + 1);
    ensure(
      shape(f, ["label", "type", "required", "options"]) &&
        text(f.label, 80) &&
        typeof f.required === "boolean",
      at + ": check label (1–80), required and property names",
    );
    if (["single", "select", "multi"].includes(f.type)) {
      ensure(
        Array.isArray(f.options) &&
          f.options.length >= 2 &&
          f.options.length <= 20 &&
          f.options.every((v) => text(v, 60)) &&
          new Set(f.options.map((v) => v.trim())).size === f.options.length,
        at + ": supply 2–20 distinct choices (1–60 each)",
      );
    } else
      ensure(
        [
          "text",
          "textarea",
          "email",
          "tel",
          "rating",
          "date",
          "consent",
        ].includes(f.type) && !("options" in f),
        at + ": check type and remove options",
      );
  });
  ensure(
    Buffer.byteLength(JSON.stringify(d)) <= 50000,
    "Shorten this form to fit the service payload limit",
  );
}
