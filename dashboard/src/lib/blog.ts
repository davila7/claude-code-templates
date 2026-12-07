// Blog articles: static HTML files under src/blog/{slug}/index.html (written by the
// blog-writer agent / create-blog-article skill, mirrored from docs/blog/) rendered
// inside DashboardLayout by src/pages/blog/. This module only reads strings: the
// article's own <head> metadata (title, canonical, Open Graph, JSON-LD) is kept as
// written, and the article body is lifted out of the old page chrome and cleaned
// up so the site's own styles apply. Pure functions, no DOM (runs at build time).
import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import css from 'highlight.js/lib/languages/css';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import markdown from 'highlight.js/lib/languages/markdown';
import python from 'highlight.js/lib/languages/python';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';

hljs.registerLanguage('bash', bash);
hljs.registerLanguage('css', css);
hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('json', json);
hljs.registerLanguage('markdown', markdown);
hljs.registerLanguage('python', python);
hljs.registerLanguage('sql', sql);
hljs.registerLanguage('typescript', typescript);
hljs.registerLanguage('xml', xml);
hljs.registerLanguage('yaml', yaml);

const LANG_ALIASES: Record<string, string> = {
  sh: 'bash', shell: 'bash', zsh: 'bash', terminal: 'bash', console: 'bash',
  js: 'javascript', jsx: 'javascript', mjs: 'javascript', ts: 'typescript', tsx: 'typescript',
  html: 'xml', svg: 'xml', yml: 'yaml', py: 'python', md: 'markdown',
};

export const SITE = 'https://www.aitmpl.com';

/** One entry of public/blog/blog-articles.json (the blog index). */
export interface BlogIndexEntry {
  id: string;
  title: string;
  description: string;
  url: string;
  image: string;
  category: string;
  publishDate: string;
  readTime: string;
  tags: string[];
  difficulty?: string;
  featured?: boolean;
  order?: number;
}

/** An index entry with its link and cover resolved to site URLs. */
export interface BlogListItem extends BlogIndexEntry {
  href: string;
  cover: string;
  external: boolean;
}

export interface BlogHeading {
  id: string;
  text: string;
}

export interface BlogArticle {
  slug: string;
  path: string;
  title: string;
  description: string;
  subtitle: string;
  canonical: string;
  ogTitle: string;
  ogDescription: string;
  ogImage: string;
  keywords: string;
  section: string;
  articleTags: string[];
  /** The article's own JSON-LD blocks, verbatim. */
  jsonLd: string[];
  tags: string[];
  readTime: string;
  dateText: string;
  bodyHtml: string;
  headings: BlogHeading[];
  hasMermaid: boolean;
  /** Catalog components the article installs (from its install commands). */
  components: ArticleComponent[];
}

// ---------------------------------------------------------------- string helpers

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Applies a removal until the string stops changing, so a pattern that a removal
 * splices back together (`<scr<script>ipt>`) is removed too.
 */
export function removeAll(s: string, re: RegExp): string {
  let prev: string;
  let out = s;
  do {
    prev = out;
    out = out.replace(re, '');
  } while (out !== prev);
  return out;
}

/** Plain text of an HTML fragment; any '<' left after the tags are gone is dropped too. */
function plainText(s: string): string {
  return removeAll(s, /<[^>]*>/g).replace(/</g, '');
}

function stripTags(s: string): string {
  return decodeEntities(plainText(s)).replace(/\s+/g, ' ').trim();
}

function attr(tag: string, name: string): string {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i'));
  return m ? decodeEntities(m[2] ?? m[3] ?? '') : '';
}

function meta(head: string, key: 'name' | 'property', value: string): string {
  for (const tag of head.match(/<meta\b[^>]*>/gi) ?? []) {
    if (attr(tag, key).toLowerCase() === value.toLowerCase()) return attr(tag, 'content');
  }
  return '';
}

function metaAll(head: string, key: 'name' | 'property', value: string): string[] {
  return (head.match(/<meta\b[^>]*>/gi) ?? [])
    .filter((tag) => attr(tag, key).toLowerCase() === value.toLowerCase())
    .map((tag) => attr(tag, 'content'));
}

/**
 * Finds the element whose opening tag matches `open` (a regex for the start tag)
 * and returns [start, end) of the whole element, balancing nested tags of the
 * same name. Returns null when not found.
 */
export function findElement(html: string, open: RegExp, from = 0): { start: number; innerStart: number; innerEnd: number; end: number } | null {
  const re = new RegExp(open.source, open.flags.includes('g') ? open.flags : open.flags + 'g');
  re.lastIndex = from;
  const m = re.exec(html);
  if (!m) return null;
  const tagName = (m[0].match(/^<([a-z0-9]+)/i) ?? [])[1]?.toLowerCase();
  if (!tagName) return null;
  const innerStart = m.index + m[0].length;
  const scan = new RegExp(`<(/?)${tagName}\\b[^>]*>`, 'gi');
  scan.lastIndex = innerStart;
  let depth = 1;
  let t: RegExpExecArray | null;
  while ((t = scan.exec(html))) {
    if (t[0].endsWith('/>')) continue;
    depth += t[1] ? -1 : 1;
    if (depth === 0) return { start: m.index, innerStart, innerEnd: t.index, end: t.index + t[0].length };
  }
  return null;
}

function removeElements(html: string, open: RegExp): string {
  let out = html;
  for (let guard = 0; guard < 50; guard++) {
    const el = findElement(out, open);
    if (!el) break;
    out = out.slice(0, el.start) + out.slice(el.end);
  }
  return out;
}

// ---------------------------------------------------------------- URLs

/** Old static-site links that now live elsewhere on the site. */
const LEGACY_PATHS: Record<string, string> = {
  '/index.html': '/',
  '/blog/index.html': '/blog/',
  '/trending.html': '/trending',
  '/companies.html': '/companies/',
};

/**
 * Resolves a link or image path written relative to the article's old location
 * (/blog/{slug}/) to a root-relative site path, so the article renders the same
 * at any URL. Absolute URLs, anchors and mailto links are left alone; links to
 * www.aitmpl.com become root-relative.
 */
export function resolveArticleUrl(raw: string, articlePath: string): string {
  const value = raw.trim();
  if (!value || value.startsWith('#') || /^(mailto|tel|data|javascript):/i.test(value)) return value;
  let url: URL;
  try {
    url = new URL(value, SITE + articlePath);
  } catch {
    return value;
  }
  if (!/^(www\.)?aitmpl\.com$/i.test(url.hostname)) return url.href;
  let p = url.pathname;
  if (LEGACY_PATHS[p]) p = LEGACY_PATHS[p];
  else if (/^\/blog\/[a-z0-9-]+\.html$/i.test(p)) p = p.replace(/\.html$/i, '/');
  return p + url.search + url.hash;
}

// ---------------------------------------------------------------- body cleanup

export function slugifyHeading(text: string): string {
  return text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'section';
}

function highlight(code: string, lang: string): string {
  const name = LANG_ALIASES[lang] ?? lang;
  if (name && hljs.getLanguage(name)) {
    try {
      return hljs.highlight(code, { language: name, ignoreIllegals: true }).value;
    } catch {}
  }
  return escapeHtml(code);
}

const LANG_LABELS: Record<string, string> = { bash: 'Terminal', text: 'Text', '': 'Code' };

/** `<pre><code class="language-x">…</code></pre>` → highlighted block with a header and a copy button. */
function rewriteCodeBlocks(html: string): string {
  return html.replace(/<pre\b([^>]*)>\s*<code\b([^>]*)>([\s\S]*?)<\/code>\s*<\/pre>/gi, (_m, _preAttrs: string, codeAttrs: string, inner: string) => {
    const lang = (attr(`<code ${codeAttrs}>`, 'class').match(/language-([\w+-]+)/) ?? [])[1]?.toLowerCase() ?? '';
    const code = decodeEntities(plainText(inner)).replace(/^\n+|\s+$/g, '');
    const label = LANG_LABELS[lang] ?? lang.toUpperCase();
    return `<div class="blog-code" data-lang="${escapeHtml(lang)}"><div class="blog-code-head"><span>${escapeHtml(label)}</span><button type="button" class="blog-code-copy" aria-label="Copy code">Copy</button></div><pre class="code-view"><code>${highlight(code, lang)}</code></pre></div>`;
  });
}

/** Adds ids to h2 headings (for the outline) and returns them. */
function anchorHeadings(html: string): { html: string; headings: BlogHeading[] } {
  const headings: BlogHeading[] = [];
  const seen = new Set<string>();
  const out = html.replace(/<h2\b([^>]*)>([\s\S]*?)<\/h2>/gi, (_m, attrs: string, inner: string) => {
    const text = stripTags(inner);
    let id = attr(`<h2 ${attrs}>`, 'id') || slugifyHeading(text);
    let n = 2;
    const base = id;
    while (seen.has(id)) id = `${base}-${n++}`;
    seen.add(id);
    headings.push({ id, text });
    const rest = attrs.replace(/\s+id\s*=\s*("[^"]*"|'[^']*')/i, '');
    return `<h2 id="${escapeHtml(id)}"${rest}>${inner}</h2>`;
  });
  return { html: out, headings };
}

export function cleanBody(raw: string, articlePath: string): { html: string; headings: BlogHeading[]; hasMermaid: boolean } {
  let html = removeAll(raw, /<!--[\s\S]*?--!?>/g);
  // Old page chrome inside the content: the catalog banner (the page draws its own
  // call to action), the retired newsletter forms, the "back to blog" nav.
  html = removeElements(html, /<div\b[^>]*class="[^"]*\bexplore-components-banner\b[^"]*"[^>]*>/i);
  html = removeElements(html, /<div\b[^>]*class="[^"]*\bnewsletter-cta\b[^"]*"[^>]*>/i);
  html = removeElements(html, /<div\b[^>]*class="[^"]*\barticle-nav\b[^"]*"[^>]*>/i);
  html = removeAll(html, /<(script|style|iframe|form)\b[\s\S]*?<\/\1\s*>/gi);
  // An unclosed opening tag of those elements would still run or load: drop it.
  html = removeAll(html, /<\/?(script|style|iframe|form)\b[^>]*>?/gi);
  // Inline styles were written for the old dark-only theme: the site's tokens style it now.
  html = html.replace(/\sstyle\s*=\s*("[^"]*"|'[^']*')/gi, '');
  html = html.replace(/\s(href|src)\s*=\s*("([^"]*)"|'([^']*)')/gi, (_m, name: string, _q, d?: string, s?: string) =>
    ` ${name}="${escapeHtml(resolveArticleUrl(decodeEntities(d ?? s ?? ''), articlePath))}"`);
  // External links open in a new tab, as they did.
  html = html.replace(/<a\b([^>]*)>/gi, (tag, attrs: string) => {
    const href = attr(tag, 'href');
    if (!/^https?:\/\//i.test(href) || /target=/i.test(attrs)) return tag;
    return `<a${attrs} target="_blank" rel="noopener">`;
  });
  html = rewriteCodeBlocks(html);
  html = rewriteDiagrams(html);
  const hasMermaid = /<pre\b[^>]*class="[^"]*\bmermaid\b/i.test(html);
  const anchored = anchorHeadings(html);
  return { html: anchored.html.trim(), headings: anchored.headings, hasMermaid };
}

// ---------------------------------------------------------------- articles

export function articlePath(slug: string): string {
  return `/blog/${slug}/`;
}

export function parseArticle(source: string, slug: string): BlogArticle {
  const path = articlePath(slug);
  const head = (source.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i) ?? [])[1] ?? '';
  const titleTag = stripTags((head.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i) ?? [])[1] ?? '');
  const canonicalTag = (head.match(/<link\b[^>]*rel="canonical"[^>]*>/i) ?? [])[0] ?? '';
  const jsonLd = [...head.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)]
    .map((m) => m[1].trim())
    .filter((s) => {
      try { JSON.parse(s); return true; } catch { return false; }
    });

  const headerEl = findElement(source, /<header\b[^>]*class="[^"]*\barticle-header\b[^"]*"[^>]*>/i);
  const header = headerEl ? source.slice(headerEl.innerStart, headerEl.innerEnd) : '';
  const h1 = stripTags((header.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i) ?? [])[1] ?? '');
  const subtitle = stripTags((header.match(/<p\b[^>]*class="[^"]*\barticle-subtitle\b[^"]*"[^>]*>([\s\S]*?)<\/p>/i) ?? [])[1] ?? '');
  const tags = [...header.matchAll(/<span\b[^>]*class="tag"[^>]*>([\s\S]*?)<\/span>/gi)].map((m) => stripTags(m[1])).filter(Boolean);
  const readTime = stripTags((header.match(/<span\b[^>]*class="[^"]*\b(?:read-time|article-reading-time)\b[^"]*"[^>]*>([\s\S]*?)<\/span>/i) ?? [])[1] ?? '').replace(/^[•·\s]+/, '');
  const dateText = stripTags((header.match(/<(?:time|span)\b[^>]*class="[^"]*\barticle-date\b[^"]*"[^>]*>([\s\S]*?)<\/(?:time|span)>/i) ?? [])[1] ?? '');

  const bodyEl =
    findElement(source, /<div\b[^>]*class="[^"]*\barticle-content-full\b[^"]*"[^>]*>/i) ??
    findElement(source, /<div\b[^>]*class="[^"]*\barticle-content\b[^"]*"[^>]*>/i);
  if (!bodyEl) throw new Error(`blog: no article body in src/blog/${slug}/index.html`);
  const rawBody = source.slice(bodyEl.innerStart, bodyEl.innerEnd);
  const body = cleanBody(rawBody, path);

  const description = meta(head, 'name', 'description');
  // Articles are served at /blog/{slug}/ (an old flat /blog/{slug}.html article is
  // redirected there in public/_redirects), so a canonical without the slash would
  // point at a redirect.
  let canonical = attr(canonicalTag, 'href') || SITE + path;
  if (/^https:\/\/(www\.)?aitmpl\.com\/blog\/[a-z0-9-]+(\.html)?$/i.test(canonical)) canonical = SITE + path;
  return {
    slug,
    path,
    title: titleTag || h1,
    description,
    subtitle: subtitle || description,
    canonical,
    ogTitle: meta(head, 'property', 'og:title') || titleTag || h1,
    ogDescription: meta(head, 'property', 'og:description') || description,
    ogImage: meta(head, 'property', 'og:image'),
    keywords: meta(head, 'name', 'keywords'),
    section: meta(head, 'property', 'article:section'),
    articleTags: metaAll(head, 'property', 'article:tag'),
    jsonLd,
    tags,
    readTime,
    dateText,
    bodyHtml: body.html,
    headings: body.headings,
    hasMermaid: body.hasMermaid,
    components: articleComponents(rawBody),
  };
}

// ---------------------------------------------------------------- index

export function parseIndex(raw: unknown): BlogIndexEntry[] {
  const list = (raw as { articles?: unknown })?.articles;
  if (!Array.isArray(list)) return [];
  return list.filter((a): a is BlogIndexEntry =>
    !!a && typeof a === 'object' && typeof (a as BlogIndexEntry).id === 'string' && typeof (a as BlogIndexEntry).title === 'string' && typeof (a as BlogIndexEntry).url === 'string');
}

/** Slug of an index entry that is an article on this site, or null for an external post. */
export function localSlug(entry: BlogIndexEntry): string | null {
  if (/^https?:\/\//i.test(entry.url)) {
    const m = entry.url.match(/^https?:\/\/(?:www\.)?aitmpl\.com\/blog\/([a-z0-9-]+)\/?$/i);
    return m ? m[1] : null;
  }
  const m = entry.url.match(/^([a-z0-9-]+)(?:\/|\.html)?$/i);
  return m ? m[1] : null;
}

/** The index's own order, highest first (as the old blog showed it; most entries have no publishDate). */
export function listItems(entries: BlogIndexEntry[]): BlogListItem[] {
  return entries
    .map((e) => {
      const slug = localSlug(e);
      return {
        ...e,
        tags: Array.isArray(e.tags) ? e.tags : [],
        href: slug ? articlePath(slug) : e.url,
        cover: resolveArticleUrl(e.image || '', '/blog/'),
        external: !slug,
      };
    })
    .sort((a, b) => (b.order ?? 0) - (a.order ?? 0) || (b.publishDate || '').localeCompare(a.publishDate || ''));
}

export function formatDate(iso: string | undefined): string {
  if (!iso) return '';
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

// ---------------------------------------------------------------- components named in an article

export interface ArticleComponent {
  type: string;
  path: string;
}

const FLAG_TYPES: Record<string, string> = {
  agent: 'agents', command: 'commands', hook: 'hooks', mcp: 'mcps', setting: 'settings',
  skill: 'skills', mod: 'mods', plugin: 'plugins', loop: 'loops',
};

/** The catalog components an article installs, from its `npx claude-code-templates@latest …` lines, in order. */
export function articleComponents(html: string): ArticleComponent[] {
  const text = decodeEntities(plainText(html));
  const seen = new Set<string>();
  const out: ArticleComponent[] = [];
  for (const m of text.matchAll(/npx\s+claude-code-templates@latest([^\n]*)/g)) {
    const tokens = m[1].trim().split(/\s+/);
    for (let i = 0; i < tokens.length; i++) {
      const flag = tokens[i].match(/^--([a-z]+)$/);
      const type = flag && FLAG_TYPES[flag[1]];
      if (!type) continue;
      const value = tokens[i + 1] ?? '';
      if (!value || value.startsWith('-')) continue;
      i++;
      for (const raw of value.split(',')) {
        const p = raw.trim().replace(/^['"]|['"]$/g, '');
        if (!/^[a-z0-9][a-z0-9._/-]*$/i.test(p)) continue;
        const key = `${type}/${p}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ type, path: p });
      }
    }
  }
  return out;
}

/** Component types named by an index entry's tags, for posts whose body is not on this site. */
export function typesFromTags(tags: string[], category = ''): string[] {
  const words = [...tags, category].join(' ').toLowerCase();
  const found: string[] = [];
  const add = (t: string) => { if (!found.includes(t)) found.push(t); };
  if (/\bagents?\b|\bsubagents?\b/.test(words)) add('agents');
  if (/\bcommands?\b/.test(words)) add('commands');
  if (/\bhooks?\b/.test(words) && !/function hooks/.test(words)) add('hooks');
  if (/\bmcps?\b/.test(words)) add('mcps');
  if (/\bskills?\b/.test(words)) add('skills');
  if (/\bsettings?\b|statusline/.test(words)) add('settings');
  if (/\bmods?\b|function hooks/.test(words)) add('mods');
  return found;
}

// ---------------------------------------------------------------- flow diagrams

/**
 * The blog's diagrams were simple mermaid flowcharts. They render as HTML in the
 * site's own style instead (steps as cards, ranks in order), so they follow the
 * theme, stay readable on a phone and need no third-party script. Anything this
 * parser does not understand is left as mermaid.
 */
export interface FlowNode {
  id: string;
  label: string;
  decision: boolean;
  key: boolean;
  chips: string[];
  loops: string[];
}

export interface Flow {
  ranks: FlowNode[][];
  chain: boolean;
}

const EMOJI_LEAD = /^(?:[\p{Extended_Pictographic}\p{Emoji_Modifier}‍️⃣]|\p{Regional_Indicator})+\s*/u;

function cleanLabel(raw: string): string {
  return decodeEntities(raw)
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/^["']|["']$/g, '')
    .replace(EMOJI_LEAD, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const NODE_RE = /^([A-Za-z][\w-]*)\s*(\[\[([^\]]*)\]\]|\[\(([^)]*)\)\]|\(\[([^\]]*)\]\)|\[([^\]]*)\]|\{\{([^}]*)\}\}|\{([^}]*)\}|\(\(([^)]*)\)\)|\(([^)]*)\))?/;
// Mermaid edge arrows (`-->`, `---`, `-.->`, `==>`, `-.-`, `-- text -->`), spelled
// with counted dashes: this parses diagram syntax, not HTML comments.
const EDGE_RE = /^\s*(?:(-{2}>|-{3}|-\.->|={2}>|-\.-)\s*(?:\|([^|]*)\|)?|-{2}\s+([^-]+?)\s+-{2}>|={2}\s+([^=]+?)\s+={2}>)\s*/;

export function parseMermaidFlow(source: string): Flow | null {
  // Statements end at a newline or a `;` (outside quoted labels, which never hold one here).
  const lines = decodeEntities(source).split(/\n|;/).map((l) => l.trim()).filter((l) => l && !l.startsWith('%%'));
  if (!lines.length || !/^(graph|flowchart)\s+(LR|RL|TD|TB|BT)$/i.test(lines[0])) return null;
  const nodes = new Map<string, FlowNode>();
  const order: string[] = [];
  const edges: { from: string; to: string; label: string }[] = [];
  const touch = (id: string, label?: string, decision = false) => {
    let n = nodes.get(id);
    if (!n) {
      n = { id, label: id, decision: false, key: false, chips: [], loops: [] };
      nodes.set(id, n);
      order.push(id);
    }
    if (label !== undefined && label !== '') { n.label = cleanLabel(label); n.decision = decision; }
    return n;
  };
  for (const line of lines.slice(1)) {
    const style = line.match(/^style\s+([\w-]+)\s+(.*)$/i);
    if (style) {
      if (/fill\s*:/i.test(style[2])) touch(style[1]).key = true;
      continue;
    }
    if (/^(classDef|class|linkStyle|click|subgraph|end|direction)\b/i.test(line)) {
      if (/^(subgraph|end)\b/i.test(line)) return null;
      continue;
    }
    let rest = line.replace(/;$/, '');
    let prev: string | null = null;
    let pendingLabel = '';
    while (rest.length) {
      const nm = rest.match(NODE_RE);
      if (!nm) return null;
      const label = nm[3] ?? nm[4] ?? nm[5] ?? nm[6] ?? nm[9] ?? nm[10];
      const decision = nm[7] !== undefined || nm[8] !== undefined;
      touch(nm[1], label ?? nm[7] ?? nm[8], decision);
      if (prev) edges.push({ from: prev, to: nm[1], label: cleanLabel(pendingLabel) });
      prev = nm[1];
      rest = rest.slice(nm[0].length);
      if (!rest.trim()) break;
      const em = rest.match(EDGE_RE);
      if (!em) return null;
      pendingLabel = em[2] ?? em[3] ?? em[4] ?? '';
      rest = rest.slice(em[0].length);
      if (!rest) return null;
    }
  }
  if (nodes.size < 2 || !edges.length) return null;

  // Back edges (loops) are found with a depth-first walk in source order.
  const out = new Map<string, typeof edges>();
  for (const e of edges) out.set(e.from, [...(out.get(e.from) ?? []), e]);
  const state = new Map<string, 1 | 2>();
  const back = new Set<(typeof edges)[number]>();
  const visit = (id: string) => {
    state.set(id, 1);
    for (const e of out.get(id) ?? []) {
      if (state.get(e.to) === 1) back.add(e);
      else if (!state.has(e.to)) visit(e.to);
    }
    state.set(id, 2);
  };
  const incoming = new Set(edges.map((e) => e.to));
  for (const id of order) if (!incoming.has(id) && !state.has(id)) visit(id);
  for (const id of order) if (!state.has(id)) visit(id);

  // Rank = longest path from a start node over the forward edges.
  const forward = edges.filter((e) => !back.has(e));
  const rank = new Map(order.map((id) => [id, 0]));
  for (let i = 0; i < order.length; i++) {
    for (const e of forward) rank.set(e.to, Math.max(rank.get(e.to)!, rank.get(e.from)! + 1));
  }
  for (const e of forward) if (e.label) {
    const n = nodes.get(e.to)!;
    if (!n.chips.includes(e.label)) n.chips.push(e.label);
  }
  for (const e of back) {
    nodes.get(e.from)!.loops.push(`${e.label ? `${e.label}: ` : ''}back to ${nodes.get(e.to)!.label}`);
  }
  const ranks: FlowNode[][] = [];
  for (const id of order) (ranks[rank.get(id)!] ??= []).push(nodes.get(id)!);
  const dense = ranks.filter(Boolean);
  return { ranks: dense, chain: dense.every((r) => r.length === 1) && back.size === 0 };
}

export function renderFlow(flow: Flow, source: string): string {
  const ranks = flow.ranks.map((rank, i) => {
    const step = String(i + 1).padStart(2, '0');
    const cells = rank.map((n) => {
      const cls = ['blog-flow-node', n.key && 'is-key', n.decision && 'is-decision'].filter(Boolean).join(' ');
      const chips = n.chips.map((c) => `<span class="blog-flow-chip">${escapeHtml(c)}</span>`).join('');
      const loops = n.loops.map((l) => `<span class="blog-flow-loop">${escapeHtml(l)}</span>`).join('');
      return `<div class="${cls}"><span class="blog-flow-step">${step}</span><span class="blog-flow-text">${chips}<span class="blog-flow-label">${escapeHtml(n.label)}</span>${loops}</span></div>`;
    }).join('');
    return `<li class="blog-flow-rank">${cells}</li>`;
  }).join('');
  const layout = flow.chain ? 'chain' : 'layers';
  const steps = flow.ranks.length;
  return `<figure class="blog-flow" data-layout="${layout}" style="--steps:${Math.min(steps, 5)}" data-mermaid="${escapeHtml(source.trim())}">` +
    `<button type="button" class="blog-flow-toggle" aria-pressed="false" aria-label="Pause animation"><svg viewBox="0 0 16 16" aria-hidden="true"><rect class="i-pause" x="4" y="3" width="2.6" height="10" rx="1"/><rect class="i-pause" x="9.4" y="3" width="2.6" height="10" rx="1"/><path class="i-play" d="M5 3.2v9.6a.6.6 0 00.9.5l7.4-4.8a.6.6 0 000-1L5.9 2.7a.6.6 0 00-.9.5z"/></svg></button>` +
    `<ol class="blog-flow-ranks">${ranks}</ol></figure>`;
}

/** Replaces each parseable mermaid diagram (and its old wrapper) with an HTML flow. */
export function rewriteDiagrams(html: string): string {
  let out = html;
  for (let guard = 0; guard < 30; guard++) {
    const wrap = findElement(out, /<div\b[^>]*class="[^"]*\bmermaid-diagram\b[^"]*"[^>]*>/i);
    const pre = wrap
      ? (out.slice(wrap.innerStart, wrap.innerEnd).match(/<pre\b[^>]*class="[^"]*\bmermaid\b[^"]*"[^>]*>([\s\S]*?)<\/pre>/i))
      : null;
    if (!wrap || !pre) break;
    const flow = parseMermaidFlow(pre[1]);
    if (!flow) {
      // Leave it for mermaid, without the wrapper class so the loop moves on.
      out = out.slice(0, wrap.start) + `<div class="mermaid-box">${pre[0]}</div>` + out.slice(wrap.end);
      continue;
    }
    out = out.slice(0, wrap.start) + renderFlow(flow, decodeEntities(pre[1])) + out.slice(wrap.end);
  }
  // A bare <pre class="mermaid"> outside a wrapper.
  return out.replace(/<pre\b[^>]*class="[^"]*\bmermaid\b[^"]*"[^>]*>([\s\S]*?)<\/pre>/gi, (m, src: string) => {
    const flow = parseMermaidFlow(src);
    return flow ? renderFlow(flow, decodeEntities(src)) : m;
  });
}
