import { labels, permissions } from "./permissions.mjs";
const setup = [
  "sites:read",
  "sites:create",
  "sites:update",
  "origins:write",
  "widget:write",
  "support:preview",
  "stats:read",
  "knowledge:read",
  "knowledge:write",
  "knowledge:test",
  "knowledge:publish",
];
export const config = {
  issuer: "https://chatpine.com",
  path: "/api/agent/v1",
  app: "ChatPine",
  scopes: [
    ...Object.keys(labels),
    "sites:read",
    "support:preview",
    "stats:read",
  ],
  profiles: {
    full: setup,
    knowledge: [
      "sites:read",
      "knowledge:read",
      "knowledge:write",
      "knowledge:test",
      "knowledge:publish",
    ],
    manage: [
      "sites:read",
      "sites:create",
      "sites:update",
      "origins:write",
      "widget:write",
    ],
    maintenance: ["sites:read", "knowledge:read", "knowledge:schedule"],
    gaps: ["sites:read", "knowledge:read", "stats:read"],
    install: ["sites:read"],
    preview: ["sites:read", "support:preview"],
    analytics: ["sites:read", "stats:read"],
  },
  required: {
    ...permissions,
    list_sites: ["sites:read"],
    get_install: ["sites:read"],
    sync_preview: ["sites:read", "support:preview"],
    get_site_stats: ["sites:read", "stats:read"],
  },
  id: /^(?:[a-f0-9]{24}|[a-f0-9]{32})$/,
  list: "list_sites",
  inputs: {
    list_page: ["offset"],
    sync_preview: ["id", "draft", "confirmed"],
    get_install: ["id"],
    get_site_stats: ["id", "days"],
    draft_support: [],
  },
};
const text = (x, n) =>
  typeof x === "string" && x.trim().length > 0 && x.length <= n;
const shape = (x, keys) =>
  x &&
  typeof x === "object" &&
  Object.keys(x).length === keys.length &&
  keys.every((k) => Object.hasOwn(x, k));
export function validate(d) {
  if (
    !shape(d, ["title", "greeting", "handoff", "faq"]) ||
    !text(d.title, 80) ||
    !text(d.greeting, 240) ||
    !text(d.handoff, 240)
  )
    throw Error(
      "Supply title (80), greeting (240), handoff (240) and faq only",
    );
  if (!Array.isArray(d.faq) || !d.faq.length || d.faq.length > 20)
    throw Error("Supply 1–20 FAQ entries");
  const seen = new Set();
  d.faq.forEach((item, i) => {
    if (
      !shape(item, ["question", "answer", "source"]) ||
      !text(item.question, 180) ||
      !text(item.answer, 900) ||
      !text(item.source, 300)
    )
      throw Error("FAQ " + (i + 1) + ": expected question, answer and source");
    const key = item.question.trim().toLowerCase();
    if (seen.has(key)) throw Error("Duplicate question at FAQ " + (i + 1));
    seen.add(key);
  });
}
