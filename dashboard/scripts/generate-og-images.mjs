// Generates the social preview images (og:image / twitter:image), 1200x630:
// one per component page (public/og/{type}/{path}.png), the site card used by
// every other page (public/og/site.png), the /trending card
// (public/og/trending.png) and one per shareable trending entry
// (public/og/trending/{type}/{path}.png, from public/trending-data.json),
// and one per blog article (public/og/blog/{slug}.png, from src/blog/).
//
// Runs before `astro build` (see package.json). The output is a build
// artifact (gitignored): CI regenerates it on every deploy from the catalog
// in public/components.json. Rendering happens here and not in an on-demand
// endpoint because the site runs on Cloudflare Pages Functions, whose CPU
// limit is far below what satori + resvg need per image.
//
// Usage: node scripts/generate-og-images.mjs [--only type/path ...] [--out dir]

import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync } from 'node:fs';
import { dirname, join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { availableParallelism } from 'node:os';
import { Worker, isMainThread, workerData } from 'node:worker_threads';
import { shareEntries, formatName, pctChange } from '../src/lib/trending-share.ts';
import { parseArticle, articleComponents, typesFromTags, parseIndex, listItems, localSlug } from '../src/lib/blog.ts';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const COMPONENTS_DIR = join(ROOT, '..', 'cli-tool', 'components');
const WIDTH = 1200;
const HEIGHT = 630;
// Bump when the design changes so cached images are re-rendered.
const DESIGN_VERSION = '2';
const SITE_DESIGN_VERSION = '1';
const TRENDING_DESIGN_VERSION = '1';
const BLOG_DESIGN_VERSION = '1';

// Stat label per type: "Subagent" is Claude Code's own name for agents.
const TYPE_LABEL = {
  skills: 'Skill',
  agents: 'Subagent',
  commands: 'Command',
  settings: 'Setting',
  hooks: 'Hook',
  mcps: 'MCP',
  loops: 'Loop',
  mods: 'Mod',
  plugins: 'Plugin',
};

// Anthropic palette only: cream card, dark ink, orange as the one accent.
const C = { bg: '#FAF9F5', ink: '#141413', muted: '#5E5D59', faint: '#87867F' };
// Language bar segments, largest first: orange, then palette neutrals.
const BAR_COLORS = ['#D97757', '#B0AEA5', '#C6613F', '#E8E6DC', '#5E5D59'];
const LANGUAGE = {
  '.md': 'Markdown', '.ts': 'TypeScript', '.tsx': 'TypeScript', '.js': 'JavaScript', '.mjs': 'JavaScript',
  '.json': 'JSON', '.py': 'Python', '.sh': 'Shell', '.txt': 'Text', '.yaml': 'YAML', '.yml': 'YAML',
};

const args = process.argv.slice(2);
const argValue = (flag) => {
  const i = args.indexOf(flag);
  return i === -1 ? null : args[i + 1];
};
const only = args.flatMap((a, i) => (args[i - 1] === '--only' ? [a] : []));
const outDir = argValue('--out') ?? join(ROOT, 'public', 'og');

const fontDir = join(ROOT, 'node_modules', 'geist', 'dist', 'fonts', 'geist-sans');
const fonts = [
  { name: 'Geist', weight: 400, data: readFileSync(join(fontDir, 'Geist-Regular.ttf')) },
  { name: 'Geist', weight: 600, data: readFileSync(join(fontDir, 'Geist-SemiBold.ttf')) },
  { name: 'Geist', weight: 700, data: readFileSync(join(fontDir, 'Geist-Bold.ttf')) },
  { name: 'Geist Mono', weight: 500, data: readFileSync(join(fontDir, '..', 'geist-mono', 'GeistMono-Medium.ttf')) },
];

const h = (type, style, children) => ({ type, props: { style, children } });
const el = (type, props) => ({ type, props });

// The favicon (public/favicon.svg) drawn at `size`.
function logo(size) {
  const s = size / 32;
  const block = (x, y, w, rx) => el('rect', { x: x * s, y: y * s, width: w * s, height: w * s, rx: rx * s, fill: C.bg });
  return el('svg', {
    width: size, height: size, viewBox: `0 0 ${size} ${size}`,
    children: [
      el('rect', { x: 0, y: 0, width: size, height: size, rx: 7 * s, fill: C.ink }),
      block(7, 7, 8, 1.6), block(17, 17, 8, 1.6), block(7, 17, 8, 1.6),
      el('rect', { x: 18 * s, y: 8 * s, width: 6 * s, height: 6 * s, rx: 1.2 * s, fill: 'none', stroke: C.bg, strokeWidth: 2 * s }),
    ],
  });
}

const ICON = {
  downloads: 'M12 4v11m0 0l-4.5-4.5M12 15l4.5-4.5M5 19.5h14',
  type: 'M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3zm0 0v18M4 7.5l8 4.5 8-4.5',
  files: 'M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8l-5-5zm0 0v5h5',
  components: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  license: 'M12 3v18M5 7h14M5 7l-2.5 6a3 3 0 005 0L5 7zm14 0l-2.5 6a3 3 0 005 0L19 7zM8 21h8',
  trend: 'M3 17l6-6 4 4 8-8m0 0h-6m6 0v6',
  version: 'M3.5 12.6V5a1.5 1.5 0 011.5-1.5h7.6l8 8a1.5 1.5 0 010 2.1l-7.6 7.6a1.5 1.5 0 01-2.1 0l-7.4-7.6zM8 8h.01',
};

function stat(icon, value, label) {
  return h('div', { display: 'flex', flexDirection: 'column', marginRight: 64 }, [
    h('div', { display: 'flex', alignItems: 'center', fontSize: 30, fontWeight: 600, color: C.ink }, [
      h('div', { display: 'flex', marginRight: 10 }, [el('svg', {
        width: 26, height: 26, viewBox: '0 0 24 24',
        children: [el('path', { d: ICON[icon], fill: 'none', stroke: C.muted, strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' })],
      })]),
      value,
    ]),
    h('div', { display: 'flex', fontSize: 20, color: C.faint, marginTop: 6, marginLeft: 36 }, label),
  ]);
}

const compact = (n) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : `${n}`);

// Agents keep <example> blocks in `description`: the card shows only the lead.
function lead(description) {
  return (description ?? '').split(/<example>|\n\s*\n/)[0].replace(/\s+/g, ' ').trim().replace(/\s*Specifically:?$/, '');
}

// Long titles step down so `category/name` stays within two lines.
const titleSize = (text) => (text.length <= 34 ? 66 : text.length <= 48 ? 56 : 48);

function card({ category, name, description, stats, bar }) {
  const size = titleSize(`${category}/${name}`);
  return h('div', { width: WIDTH, height: HEIGHT, display: 'flex', flexDirection: 'column', backgroundColor: C.bg, fontFamily: 'Geist' }, [
    h('div', { display: 'flex', flexGrow: 1, padding: '84px 84px 0 84px' }, [
      h('div', { display: 'flex', flexDirection: 'column', flexGrow: 1, flexShrink: 1, maxWidth: 820 }, [
        h('div', { display: 'block', fontSize: size, lineHeight: 1.1, color: C.ink, letterSpacing: -size * 0.023, lineClamp: 2 }, [
          h('span', { fontWeight: 400, color: C.muted }, `${category}/`),
          h('span', { fontWeight: 700 }, name),
        ]),
        h('div', { display: 'block', fontSize: 27, lineHeight: 1.45, color: C.muted, marginTop: 28, lineClamp: 3 }, description),
      ]),
      h('div', { display: 'flex', marginLeft: 56, flexShrink: 0 }, [logo(168)]),
    ]),
    h('div', { display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', padding: '0 84px 52px 84px' }, [
      h('div', { display: 'flex' }, stats.map(([icon, value, label]) => stat(icon, value, label))),
      h('div', { display: 'flex', fontSize: 24, fontWeight: 600, color: C.ink, marginBottom: 30 }, 'aitmpl.com'),
    ]),
    h('div', { display: 'flex', height: 16, width: WIDTH }, bar.map(([share, color]) =>
      h('div', { display: 'flex', height: 16, width: Math.round(share * WIDTH), backgroundColor: color }))),
  ]);
}

// Plural label per catalog type, for the site card's legend.
const TYPE_PLURAL = {
  skills: 'Skills', agents: 'Agents', commands: 'Commands', mcps: 'MCPs', settings: 'Settings',
  hooks: 'Hooks', mods: 'Mods', loops: 'Loops', templates: 'Templates', sandbox: 'Sandboxes',
};

// Site card: same layout as the component card, with the whole catalog as
// the "repository" and its component types as the language bar.
function siteCard({ stats, bar, legend }) {
  return h('div', { width: WIDTH, height: HEIGHT, display: 'flex', flexDirection: 'column', backgroundColor: C.bg, fontFamily: 'Geist' }, [
    h('div', { display: 'flex', flexGrow: 1, padding: '84px 84px 0 84px' }, [
      h('div', { display: 'flex', flexDirection: 'column', flexGrow: 1, flexShrink: 1, maxWidth: 820 }, [
        h('div', { display: 'flex', fontSize: 72, lineHeight: 1.05, color: C.ink, letterSpacing: -72 * 0.025, fontWeight: 700 }, 'Claude Code Templates'),
        h('div', { display: 'block', fontSize: 28, lineHeight: 1.45, color: C.muted, marginTop: 24, lineClamp: 2 },
          'Open catalog of agents, skills, commands, hooks, MCPs and settings for Claude Code.'),
        h('div', { display: 'flex', marginTop: 30 }, [
          h('div', { display: 'flex', alignItems: 'center', fontFamily: 'Geist Mono', fontSize: 24, color: C.ink, backgroundColor: '#F0EEE6', border: '1px solid #E8E6DC', borderRadius: 10, padding: '12px 20px' }, [
            h('span', { color: '#D97757', marginRight: 14 }, '$'),
            h('span', {}, 'npx claude-code-templates@latest'),
          ]),
        ]),
      ]),
      h('div', { display: 'flex', marginLeft: 56, flexShrink: 0 }, [logo(168)]),
    ]),
    h('div', { display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', padding: '0 84px 26px 84px' }, [
      h('div', { display: 'flex' }, stats.map(([icon, value, label]) => stat(icon, value, label))),
      h('div', { display: 'flex', fontSize: 24, fontWeight: 600, color: C.ink, marginBottom: 30 }, 'aitmpl.com'),
    ]),
    h('div', { display: 'flex', padding: '0 84px 18px 84px', fontSize: 18, color: C.faint }, legend.map(([label, color]) =>
      h('div', { display: 'flex', alignItems: 'center', marginRight: 26 }, [
        h('div', { display: 'flex', width: 12, height: 12, borderRadius: 6, backgroundColor: color, border: '1px solid #B0AEA5', marginRight: 8 }),
        label,
      ]))),
    h('div', { display: 'flex', height: 16, width: WIDTH }, bar.map(([share, color]) =>
      h('div', { display: 'flex', height: 16, width: Math.round(share * WIDTH), backgroundColor: color }))),
  ]);
}

// Blog card: the article title with the catalog components it installs, as
// the same tiles the blog banner draws on the site (BlogBanner.astro).
const BLOG_LABEL = {
  agents: 'Agent', commands: 'Command', hooks: 'Hook', mcps: 'MCP', settings: 'Setting',
  skills: 'Skill', mods: 'Mod', plugins: 'Plugin', loops: 'Loop',
};
function blogTile({ type, name }, first) {
  return h('div', {
    display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: '14px 22px', marginRight: 14,
    backgroundColor: first ? '#FBF1EC' : '#F0EEE6', border: `1.5px solid ${first ? '#D97757' : '#E8E6DC'}`, borderRadius: 14,
  }, [
    h('div', { display: 'flex', fontSize: 17, fontWeight: 600, letterSpacing: 1.5, color: first ? '#C6613F' : C.faint, textTransform: 'uppercase' }, BLOG_LABEL[type] ?? type),
    ...(name ? [h('div', { display: 'flex', fontFamily: 'Geist Mono', fontSize: 22, color: C.ink, marginTop: 4, maxWidth: 330, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }, name)] : []),
  ]);
}

function blogCard({ category, title, tiles, more }) {
  const size = title.length <= 48 ? 62 : title.length <= 80 ? 52 : 44;
  return h('div', { width: WIDTH, height: HEIGHT, display: 'flex', flexDirection: 'column', backgroundColor: C.bg, fontFamily: 'Geist' }, [
    h('div', { display: 'flex', flexGrow: 1, padding: '72px 84px 0 84px' }, [
      h('div', { display: 'flex', flexDirection: 'column', flexGrow: 1, flexShrink: 1, maxWidth: 860 }, [
        h('div', { display: 'flex', fontSize: 22, fontWeight: 600, color: '#C6613F', letterSpacing: 1.5, textTransform: 'uppercase' }, category ? `Blog · ${category}` : 'Blog'),
        h('div', { display: 'block', fontSize: size, lineHeight: 1.12, fontWeight: 700, color: C.ink, letterSpacing: -size * 0.023, marginTop: 22, lineClamp: 3 }, title),
      ]),
      h('div', { display: 'flex', marginLeft: 48, flexShrink: 0 }, [logo(120)]),
    ]),
    h('div', { display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', padding: '0 84px 52px 84px' }, [
      h('div', { display: 'flex', alignItems: 'center' }, [
        ...tiles.map((t, i) => blogTile(t, i === 0)),
        ...(more > 0 ? [h('div', { display: 'flex', fontSize: 22, color: C.muted }, `+${more} more`)] : []),
      ]),
      h('div', { display: 'flex', fontSize: 24, fontWeight: 600, color: C.ink, marginBottom: 18, flexShrink: 0 }, 'aitmpl.com/blog'),
    ]),
    h('div', { display: 'flex', height: 16, width: WIDTH }, BAR_COLORS.map((color) =>
      h('div', { display: 'flex', height: 16, width: WIDTH / BAR_COLORS.length, backgroundColor: color }))),
  ]);
}

function blogEntries() {
  const dir = join(ROOT, 'src', 'blog');
  if (!existsSync(dir)) return [];
  let category = {};
  try {
    const items = listItems(parseIndex(JSON.parse(readFileSync(join(ROOT, 'public', 'blog', 'blog-articles.json'), 'utf8'))));
    category = Object.fromEntries(items.map((i) => [localSlug(i), i.category]).filter(([k]) => k));
  } catch { /* index missing: cards without a category */ }
  return readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).flatMap((d) => {
    const file = join(dir, d.name, 'index.html');
    if (!existsSync(file)) return [];
    const src = readFileSync(file, 'utf8');
    const a = parseArticle(src, d.name);
    const comps = a.components.length
      ? a.components.map((c) => ({ type: c.type, name: c.path.split('/').pop() }))
      : typesFromTags(a.tags.concat(a.articleTags), category[d.name] ?? '').map((t) => ({ type: t, name: '' }));
    const cat = category[d.name] ?? a.section ?? '';
    return [{ slug: d.name, category: cat, title: a.title.replace(/\s*[|·-]\s*(Claude Code Templates|aitmpl).*$/i, ''), tiles: comps.slice(0, 2), more: Math.max(0, comps.length - 2) }];
  });
}

function siteEntry() {
  const catalog = JSON.parse(readFileSync(join(ROOT, 'public', 'components.json'), 'utf8'));
  const sizes = Object.keys(TYPE_PLURAL)
    .map((t) => [t, (catalog[t] ?? []).length])
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1]);
  const total = sizes.reduce((a, [, n]) => a + n, 0);
  const downloads = Object.keys(TYPE_PLURAL)
    .reduce((a, t) => a + (catalog[t] ?? []).reduce((b, c) => b + (c.downloads ?? 0), 0), 0);
  // The four largest types get their own segment; the rest share a fifth, "More".
  const top = sizes.slice(0, 4);
  const rest = sizes.slice(4).reduce((a, [, n]) => a + n, 0);
  const segments = [...top.map(([t, n]) => [TYPE_PLURAL[t], n]), ...(rest ? [['More', rest]] : [])];
  const bar = segments.map(([, n], i) => [n / total, BAR_COLORS[i]]);
  const legend = segments.map(([label], i) => [label, BAR_COLORS[i]]);
  const compactBig = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : compact(n));
  return {
    stats: [
      ['components', total.toLocaleString('en-US'), 'Components'],
      ['downloads', compactBig(downloads), 'Downloads'],
      ['license', 'MIT', 'License'],
    ],
    bar,
    legend,
  };
}

// Trending entry card: the component's place this week, for share links.
function trendingCard(e) {
  const size = titleSize(`${e.category}/${e.name}`);
  return h('div', { width: WIDTH, height: HEIGHT, display: 'flex', flexDirection: 'column', backgroundColor: C.bg, fontFamily: 'Geist' }, [
    h('div', { display: 'flex', flexGrow: 1, padding: '72px 84px 0 84px' }, [
      h('div', { display: 'flex', flexDirection: 'column', flexGrow: 1, flexShrink: 1, maxWidth: 820 }, [
        h('div', { display: 'flex', fontFamily: 'Geist Mono', fontSize: 22, color: '#D97757', letterSpacing: 2 }, 'TRENDING ON AITMPL.COM'),
        h('div', { display: 'flex', fontSize: 64, fontWeight: 700, color: C.ink, letterSpacing: -1.5, marginTop: 22 }, e.headline),
        h('div', { display: 'block', fontSize: size * 0.7, lineHeight: 1.15, color: C.ink, marginTop: 18, lineClamp: 2 }, [
          h('span', { fontWeight: 400, color: C.muted }, `${e.category}/`),
          h('span', { fontWeight: 600 }, e.name),
        ]),
      ]),
      h('div', { display: 'flex', marginLeft: 56, flexShrink: 0 }, [logo(150)]),
    ]),
    h('div', { display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', padding: '0 84px 52px 84px' }, [
      h('div', { display: 'flex' }, e.stats.map(([icon, value, label]) => stat(icon, value, label))),
      h('div', { display: 'flex', fontSize: 24, fontWeight: 600, color: C.ink, marginBottom: 30 }, 'aitmpl.com'),
    ]),
    h('div', { display: 'flex', height: 16, width: WIDTH, backgroundColor: '#D97757' }),
  ]);
}

// /trending card: cumulative installers and this week's top risers.
function trendingSiteCard(t) {
  return h('div', { width: WIDTH, height: HEIGHT, display: 'flex', flexDirection: 'column', backgroundColor: C.bg, fontFamily: 'Geist' }, [
    h('div', { display: 'flex', flexGrow: 1, padding: '72px 84px 0 84px' }, [
      h('div', { display: 'flex', flexDirection: 'column', flexGrow: 1, flexShrink: 1, maxWidth: 820 }, [
        h('div', { display: 'flex', fontFamily: 'Geist Mono', fontSize: 22, color: '#D97757', letterSpacing: 2 }, 'TRENDING ON CLAUDE CODE TEMPLATES'),
        h('div', { display: 'flex', fontSize: 96, fontWeight: 700, color: C.ink, letterSpacing: -3, marginTop: 18, lineHeight: 1 }, t.total),
        h('div', { display: 'flex', fontSize: 28, color: C.muted, marginTop: 12 }, t.totalLabel),
        h('div', { display: 'flex', flexDirection: 'column', marginTop: 30 }, t.rising.map((r, i) =>
          h('div', { display: 'flex', fontSize: 24, color: C.ink, marginTop: i ? 8 : 0 }, [
            h('span', { color: '#D97757', fontWeight: 600, marginRight: 14 }, r.change),
            h('span', { fontWeight: 600 }, r.name),
          ]))),
      ]),
      h('div', { display: 'flex', marginLeft: 56, flexShrink: 0 }, [logo(150)]),
    ]),
    h('div', { display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', padding: '0 84px 52px 84px' }, [
      h('div', { display: 'flex' }, t.stats.map(([icon, value, label]) => stat(icon, value, label))),
      h('div', { display: 'flex', fontSize: 24, fontWeight: 600, color: C.ink, marginBottom: 30 }, 'aitmpl.com'),
    ]),
    h('div', { display: 'flex', height: 16, width: WIDTH, backgroundColor: '#D97757' }),
  ]);
}

function readTrending() {
  try {
    return JSON.parse(readFileSync(join(ROOT, 'public', 'trending-data.json'), 'utf8'));
  } catch {
    return null;
  }
}

function changeLabel(cur, prev) {
  const pct = pctChange(cur ?? 0, prev ?? 0);
  return pct === null ? 'New' : `${pct > 0 ? '+' : ''}${pct}%`;
}

function trendingEntries(data) {
  if (!data) return [];
  return shareEntries(data).map((e) => {
    const stats = [];
    if (e.installersWeek !== null) {
      stats.push(['downloads', e.installersWeek.toLocaleString('en-US'), 'Installers, 7 days']);
      stats.push(['trend', changeLabel(e.installersWeek, e.installersPrevWeek), 'vs previous 7 days']);
    }
    stats.push(['components', compact(e.downloadsTotal), 'Installs, all time']);
    return { type: e.type, path: e.path, category: e.category, name: e.name, headline: e.headline, stats };
  });
}

function trendingSiteEntry(data) {
  const ins = data?.installers;
  if (!ins) return null;
  const stats = [
    ['downloads', ins.activeWeek.toLocaleString('en-US'), 'Installers, 7 days'],
    ['trend', changeLabel(ins.activeWeek, ins.activePrevWeek), 'vs previous 7 days'],
  ];
  if (ins.addedThisMonth !== null && ins.addedThisMonth !== undefined) stats.push(['components', String(ins.addedThisMonth), 'New this month']);
  return {
    total: ins.total.toLocaleString('en-US'),
    totalLabel: 'unique installers so far',
    rising: (data.rising ?? []).slice(0, 3).map((r) => ({ name: formatName(r.name), change: changeLabel(r.installersWeek, r.installersPrevWeek) })),
    stats,
  };
}

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((d) => (d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]));
}

// Bytes per language of the component's files, like GitHub's language bar.
// Licence texts are left out so they do not dominate small skills.
function languages(typeKey, rawPath) {
  const base = join(COMPONENTS_DIR, typeKey, rawPath);
  let files = [];
  try {
    files = statSync(base).isDirectory() ? walk(base) : [base];
  } catch { /* not on disk (e.g. external skill): solid bar, no file count */ }
  files = files.filter((f) => !/(^|\/)LICENSE[^/]*$/.test(f));
  const bytes = {};
  for (const f of files) {
    const lang = LANGUAGE[extname(f).toLowerCase()] ?? 'Other';
    bytes[lang] = (bytes[lang] ?? 0) + statSync(f).size;
  }
  const total = Object.values(bytes).reduce((a, b) => a + b, 0);
  const bar = total
    ? Object.values(bytes).sort((a, b) => b - a).map((b, i) => [b / total, BAR_COLORS[i % BAR_COLORS.length]])
    : [[1, BAR_COLORS[0]]];
  return { bar, files: files.length };
}

function entries() {
  const catalog = JSON.parse(readFileSync(join(ROOT, 'public', 'components.json'), 'utf8'));
  const out = [];
  for (const typeKey of Object.keys(TYPE_LABEL)) {
    for (const c of catalog[typeKey] ?? []) {
      const path = c.path?.replace(/\.(md|json)$/, '') ?? c.name;
      if (!path || path.includes('..')) continue;
      const { bar, files } = languages(typeKey, c.path ?? path);
      const stats = [['downloads', compact(c.downloads ?? 0), 'Downloads'], ['type', TYPE_LABEL[typeKey], 'Type']];
      if (files > 1) stats.push(['files', `${files}`, 'Files']);
      if (c.version) stats.push(['version', `v${String(c.version).replace(/^v/, '')}`, 'Version']);
      out.push({
        typeKey,
        path,
        category: c.category || 'general',
        name: c.name.replace(/\.(md|json)$/, ''),
        description: lead(c.description),
        stats,
        bar,
      });
    }
  }
  return out;
}

async function render(e, file) {
  const svg = await satori(e.headline ? trendingCard(e) : card(e), { width: WIDTH, height: HEIGHT, fonts });
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: WIDTH } }).render().asPng();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, png);
}

if (!isMainThread) {
  for (const { e, file } of workerData.jobs) await render(e, file);
} else {
  const started = Date.now();
  const manifestPath = join(outDir, '.manifest.json');
  const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : {};

  const jobs = [];
  let skipped = 0;
  let siteRendered = 0;
  // The site card renders on the main thread: one image, counts change daily.
  if (!only.length || only.includes('site')) {
    const site = siteEntry();
    const siteFile = join(outDir, 'site.png');
    const siteHash = createHash('sha1').update(SITE_DESIGN_VERSION + JSON.stringify(site)).digest('hex');
    if (manifest.site === siteHash && existsSync(siteFile)) skipped++;
    else {
      const svg = await satori(siteCard(site), { width: WIDTH, height: HEIGHT, fonts });
      mkdirSync(outDir, { recursive: true });
      writeFileSync(siteFile, new Resvg(svg, { fitTo: { mode: 'width', value: WIDTH } }).render().asPng());
      manifest.site = siteHash;
      siteRendered = 1;
    }
  }
  // Trending cards: one for /trending, one per shareable entry. Old entry
  // images stay on disk (gitignored build output); nothing links to them.
  const trending = readTrending();
  if (!only.length || only.includes('trending')) {
    const t = trendingSiteEntry(trending);
    const tFile = join(outDir, 'trending.png');
    const tHash = t && createHash('sha1').update(TRENDING_DESIGN_VERSION + JSON.stringify(t)).digest('hex');
    if (t && manifest.trending === tHash && existsSync(tFile)) skipped++;
    else if (t) {
      const svg = await satori(trendingSiteCard(t), { width: WIDTH, height: HEIGHT, fonts });
      mkdirSync(outDir, { recursive: true });
      writeFileSync(tFile, new Resvg(svg, { fitTo: { mode: 'width', value: WIDTH } }).render().asPng());
      manifest.trending = tHash;
      siteRendered++;
    }
  }
  // Blog cards: few, rendered on the main thread.
  for (const b of blogEntries()) {
    const key = `blog/${b.slug}`;
    if (only.length && !only.includes(key) && !only.includes('blog')) continue;
    const file = join(outDir, 'blog', `${b.slug}.png`);
    const hash = createHash('sha1').update(BLOG_DESIGN_VERSION + JSON.stringify(b)).digest('hex');
    if (manifest[key] === hash && existsSync(file)) { skipped++; continue; }
    const svg = await satori(blogCard(b), { width: WIDTH, height: HEIGHT, fonts });
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, new Resvg(svg, { fitTo: { mode: 'width', value: WIDTH } }).render().asPng());
    manifest[key] = hash;
    siteRendered++;
  }
  for (const e of trendingEntries(trending)) {
    const key = `trending/${e.type}/${e.path}`;
    if (only.length && !only.includes(key)) continue;
    const file = join(outDir, 'trending', e.type, `${e.path}.png`);
    const hash = createHash('sha1').update(TRENDING_DESIGN_VERSION + JSON.stringify(e)).digest('hex');
    if (manifest[key] === hash && existsSync(file)) { skipped++; continue; }
    jobs.push({ e, file, key, hash });
  }
  for (const e of entries()) {
    const key = `${e.typeKey}/${e.path}`;
    if (only.length && !only.includes(key)) continue;
    const file = join(outDir, e.typeKey, `${e.path}.png`);
    const hash = createHash('sha1').update(DESIGN_VERSION + JSON.stringify(e)).digest('hex');
    if (manifest[key] === hash && existsSync(file)) { skipped++; continue; }
    jobs.push({ e, file, key, hash });
  }

  // Rendering is CPU-bound: split the work across worker threads.
  const threads = Math.max(1, Math.min(availableParallelism(), 8, Math.ceil(jobs.length / 50)));
  await Promise.all(Array.from({ length: threads }, (_, i) => new Promise((resolve, reject) => {
    const slice = jobs.filter((_, j) => j % threads === i).map(({ e, file }) => ({ e, file }));
    const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { jobs: slice } });
    worker.on('error', reject);
    worker.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`og worker exited with ${code}`))));
  })));

  for (const { key, hash } of jobs) manifest[key] = hash;
  mkdirSync(outDir, { recursive: true });
  writeFileSync(manifestPath, JSON.stringify(manifest));
  console.log(`og images: ${jobs.length + siteRendered} rendered, ${skipped} unchanged, ${threads} threads (${((Date.now() - started) / 1000).toFixed(1)}s)`);
}
