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
  let html = removeAll(raw, /<!--[\s\S]*?-->/g);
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
  const body = cleanBody(source.slice(bodyEl.innerStart, bodyEl.innerEnd), path);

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
