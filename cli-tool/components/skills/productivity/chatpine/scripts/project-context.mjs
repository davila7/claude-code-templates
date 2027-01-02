import { readdirSync, realpathSync, lstatSync, readFileSync } from "node:fs";
import { resolve, relative, sep } from "node:path";
const excluded =
  /^(node_modules|dist|build|vendor|private|internal|secrets?|admin|auth|checkout|payments?|account|dashboard|test[s]?|coverage|fixtures?|generated|api)$/i;
const supported = /\.(mdx?|txt|html?|jsx|tsx|vue|svelte|astro)$/i;
const allowed = (s) =>
  s && !s.startsWith(".") && !excluded.test(s) && !s.includes("\\");
export function discover() {
  const candidates = [],
    layouts = [];
  let left = 3500;
  function visit(dir, depth) {
    if (depth > 6 || left <= 0) return;
    for (const f of readdirSync(dir, { withFileTypes: true })) {
      if (--left < 0) return;
      if (!allowed(f.name) || f.isSymbolicLink()) continue;
      const path = dir === "." ? f.name : dir + "/" + f.name;
      if (f.isDirectory()) {
        visit(path, depth + 1);
        continue;
      }
      if (!f.isFile() || !supported.test(path)) continue;
      if (
        /readme|pricing|plans|policy|faq|help|guide|support|contact|refund|shipping|docs\/|features|landing|home|价格|帮助|说明|常见/i.test(
          path,
        )
      )
        candidates.push(path);
      if (
        /(?:^|\/)(layout|index|page|home|app|contact|landing|pricing|support|footer|faq)\./i.test(
          path,
        )
      )
        layouts.push(path);
    }
  }
  visit(".", 0);
  return {
    local: true,
    candidates: candidates.slice(0, 80),
    layouts: layouts.slice(0, 40),
    truncated: left <= 0 || candidates.length > 80 || layouts.length > 40,
  };
}
export function readPublic(file) {
  if (
    typeof file !== "string" ||
    !supported.test(file) ||
    !file.split("/").every(allowed)
  )
    throw Error("Choose a public project file");
  const root = realpathSync(process.cwd()),
    p = resolve(root, file);
  if (
    relative(root, p).startsWith(".." + sep) ||
    realpathSync(p) !== p ||
    !lstatSync(p).isFile() ||
    lstatSync(p).size > 120000
  )
    throw Error("Invalid public file or over 120 KB");
  return readFileSync(p, "utf8");
}
export function prose(raw) {
  // Only literal text nodes. Dynamic content needs review in the rendered page.
  if (typeof raw !== "string" || Buffer.byteLength(raw) > 120000)
    throw Error("Review a shorter public page");
  const cleaned = raw
    .replace(/<!--[\s\S]*?-->|\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(
      /<(script|style|noscript|svg|pre|code|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
      "",
    );
  const lines = [];
  for (const [, tag, body] of cleaned.matchAll(
    /<(h[1-4]|p|li|summary|dt|dd|button)\b[^>]*>([^<>{}]+)<\/\1\s*>/gi,
  )) {
    const t = body
      .replace(/&amp;/g, "&")
      .replace(/&nbsp;/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (
      !t ||
      /@|https?:|password|api[_-]?key|secret|token|private key|\d{9}/i.test(t)
    )
      continue;
    lines.push((/^h|summary|dt/i.test(tag) ? "# " : "") + t);
  }
  return lines.join("\n");
}
export function pageText({ url, html }) {
  const u = new URL(url);
  if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash)
    throw Error("Use a clean public HTTPS URL");
  return {
    local: true,
    source: u.href,
    excerpt: prose(html),
    reviewRequired: true,
  };
}
export function placement({ file }) {
  const source = readPublic(file);
  const placement = [];
  for (const [i, line] of source.split("\n").entries()) {
    const tag = line.match(
      /<(\/body|\/main|footer|section|button|form|\/template)\b/i,
    );
    if (tag)
      placement.push({
        line: i + 1,
        tag: tag[1],
        nearCTA:
          /contact|join|sign up|register|waitlist|demo|报名|咨询|联系/i.test(
            line,
          ),
      });
  }
  return {
    local: true,
    file,
    existingChat: /chatpine\.com\/widget\.js/i.test(source),
    existingForm: /formpine\.com\/(embed|f)\//i.test(source),
    placement: placement
      .sort((a, b) => Number(b.nearCTA) - Number(a.nearCTA))
      .slice(0, 20),
  };
}
