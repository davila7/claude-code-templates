import { prose } from "./project-context.mjs";
import { readFileSync, realpathSync, lstatSync } from "node:fs";
import { resolve, relative, sep } from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
const hash = (s) => createHash("sha256").update(s).digest("hex");
const fingerprint = (d) =>
  hash(JSON.stringify([d.title, d.questions, d.body, d.source || ""]));
// Read only explicitly approved public files in the current project. Never upload here.
export function planProject({ files, since, existing = [] }) {
  if (
    !Array.isArray(files) ||
    files.length < 1 ||
    files.length > 30 ||
    !Array.isArray(existing)
  )
    throw Error("Supply 1–30 approved public documents or page components.");
  const root = realpathSync(process.cwd()),
    items = [],
    review = [],
    tracked = new Set(),
    seen = new Set();
  if (since && !/^[0-9a-f]{7,40}$/i.test(since))
    throw Error("Supply an exact Git commit hash");
  let total = 0;
  for (const file of files) {
    if (
      typeof file !== "string" ||
      !file.match(/\.(md|txt|mdx|html?|jsx|tsx|vue|astro|svelte)$/i) ||
      file
        .split(/[\\/]/)
        .some(
          (s) =>
            !s ||
            s.startsWith(".") ||
            /^(node_modules|private|internal|secrets)$/i.test(s),
        )
    )
      throw Error("Use a public relative file path.");
    const path = resolve(root, file),
      rel = relative(root, path);
    let info;
    try {
      info = lstatSync(path);
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
      const old = existing.filter((d) => d.source?.startsWith(rel + "#"));
      if (!old.length) throw Error("Approved file unavailable");
      for (const entry of old)
        review.push({ kbId: entry.kbId, reason: "removed or renamed file" });
      continue;
    }
    if (
      path !== realpathSync(path) ||
      rel.startsWith(".." + sep) ||
      !info.isFile() ||
      info.size > 120000 ||
      (total += info.size) > 400000
    )
      throw Error("Check file type, project path or file size.");
    if (since) {
      const git = (...args) =>
        execFileSync("git", ["--literal-pathspecs", ...args], {
          cwd: root,
          encoding: "utf8",
          timeout: 5000,
        });
      if (
        !git("diff", "--no-ext-diff", "--name-only", since, "--", rel).trim() &&
        !git("ls-files", "--others", "--exclude-standard", "--", rel).trim()
      )
        continue;
    }
    const sourceText = readFileSync(path, "utf8");
    const component = !/\.(mdx?|txt)$/i.test(file);
    const raw = component ? prose(sourceText) : sourceText;
    if (component && !raw) {
      review.push({ source: rel, reason: "Review rendered public text" });
      continue;
    }
    if (
      /\0|-----BEGIN .*PRIVATE KEY|(?:password|secret|token|api[_-]?key)\s*[:=]|^---\s*$|^```|^import |^export /im.test(
        raw,
      )
    )
      throw Error("Review the source and provide only approved public prose.");
    const sections = raw.split(/(?=^#{1,4}\s+)/m);
    for (const text of sections) {
      if (!text.trim()) continue;
      const [first, ...rest] = text.trim().split(/\r?\n/);
      const heading = first.match(/^#{1,4}\s+(.+)/);
      const title = heading ? heading[1].trim() : rel,
        body = (heading ? rest.join("\n") : text).trim();
      if (!body) continue;
      const source = rel + "#" + title,
        sourceHash = hash(text.trim());
      seen.add(source);
      const found = existing.filter((d) => d.source === source);
      if (tracked.has(source)) {
        const i = items.findIndex((item) => item.source === source);
        if (i >= 0) items.splice(i, 1);
        review.push({ source, reason: "duplicate heading" });
        continue;
      }
      tracked.add(source);
      if (
        found.length > 1 ||
        body.length > 2400 ||
        title.length > 80 ||
        source.length > 2048
      ) {
        review.push({ source, reason: "split or disambiguate" });
        continue;
      }
      const old = found[0];
      if (old && (!old.syncHash || old.syncHash !== fingerprint(old))) {
        review.push({ source, reason: "manual change" });
        continue;
      }
      if (old?.sourceHash === sourceHash) continue;
      items.push({
        ...(old ? { kbId: old.kbId } : {}),
        title,
        body,
        questions: old?.questions || [title],
        source,
        sourceHash,
      });
    }
    for (const old of existing)
      if (old.source?.startsWith(rel + "#") && !seen.has(old.source))
        review.push({ kbId: old.kbId, reason: "removed or renamed section" });
  }
  return { local: true, items, review };
}
