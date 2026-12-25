// Formatting for the component page's file list, About column and language bar.
// Pure functions over the `meta` block written by scripts/generate_components_json.py.

import type { PluginContents } from './types';

export interface MetaFile {
  path: string;
  bytes: number;
  lines: number | null;
}

export interface FileEntry {
  name: string;
  kind: 'dir' | 'file';
  files: number;
  lines: number;
  bytes: number;
  /** The file to open in the explorer when the row is picked. */
  firstFile: string;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** "Oct 30, 2026", read from the date the commit carries (the author's day, not the server's). */
export function formatDate(iso: string | undefined): string {
  const m = iso?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return '';
  return `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}`;
}

export function initials(name: string): string {
  const words = name.replace(/\[bot\]$/, '').split(/[\s._-]+/).filter(Boolean);
  return words.slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';
}

/** Commit subject without the trailing "(#1234)" GitHub adds on squash merges. */
export function commitTitle(subject: string): string {
  return subject.replace(/\s*\(#\d+\)\s*$/, '');
}

export function formatCount(n: number, one: string, many: string): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
}

// What a catalog plugin ships (Component.contains), in display order. The keys
// are the ones scripts/external_skills.py plugin_inventory() writes; the summary
// below and the component page both read this one list.
export const PLUGIN_KINDS: { key: keyof PluginContents; label: string; one: string; many: string }[] = [
  { key: 'skills', label: 'Skills', one: 'skill', many: 'skills' },
  { key: 'commands', label: 'Commands', one: 'command', many: 'commands' },
  { key: 'agents', label: 'Agents', one: 'agent', many: 'agents' },
  { key: 'hooks', label: 'Hooks', one: 'hook event', many: 'hook events' },
  { key: 'mcpServers', label: 'MCP servers', one: 'MCP server', many: 'MCP servers' },
  { key: 'lspServers', label: 'LSP servers', one: 'LSP server', many: 'LSP servers' },
  { key: 'outputStyles', label: 'Output styles', one: 'output style', many: 'output styles' },
  { key: 'themes', label: 'Themes', one: 'theme', many: 'themes' },
  { key: 'monitors', label: 'Monitors', one: 'monitor', many: 'monitors' },
  { key: 'bin', label: 'Executables', one: 'executable', many: 'executables' },
];

/** "7 skills, 1 agent" from a plugin's contains map; kinds with nothing are left out. */
export function pluginContentsSummary(contains: PluginContents | undefined): string {
  return PLUGIN_KINDS
    .filter(({ key }) => (contains?.[key]?.length ?? 0) > 0)
    .map(({ key, one, many }) => formatCount(contains![key]!.length, one, many))
    .join(', ');
}

export function totals(files: MetaFile[]): { files: number; lines: number; bytes: number } {
  return files.reduce(
    (t, f) => ({ files: t.files + 1, lines: t.lines + (f.lines ?? 0), bytes: t.bytes + f.bytes }),
    { files: 0, lines: 0, bytes: 0 },
  );
}

/** Top-level rows like a GitHub tree: folders first, then files, each alphabetical. */
export function topLevelEntries(files: MetaFile[]): FileEntry[] {
  const byName = new Map<string, FileEntry>();
  for (const f of [...files].sort((a, b) => a.path.localeCompare(b.path))) {
    const slash = f.path.indexOf('/');
    const name = slash === -1 ? f.path : f.path.slice(0, slash);
    const kind = slash === -1 ? 'file' : 'dir';
    const entry = byName.get(name) ?? { name, kind, files: 0, lines: 0, bytes: 0, firstFile: f.path };
    entry.files += 1;
    entry.lines += f.lines ?? 0;
    entry.bytes += f.bytes;
    byName.set(name, entry);
  }
  const cmp = (a: FileEntry, b: FileEntry) => a.name.toLowerCase().localeCompare(b.name.toLowerCase());
  const all = [...byName.values()];
  return [...all.filter((e) => e.kind === 'dir').sort(cmp), ...all.filter((e) => e.kind === 'file').sort(cmp)];
}

/** Language shares in percent with one decimal, largest first; the tail past `max` becomes "Other". */
export function languageShares(languages: { name: string; bytes: number }[], max = 4): { name: string; pct: number }[] {
  const total = languages.reduce((s, l) => s + l.bytes, 0);
  if (!total) return [];
  const sorted = [...languages].sort((a, b) => b.bytes - a.bytes);
  const head = sorted.slice(0, max);
  const tail = sorted.slice(max).reduce((s, l) => s + l.bytes, 0);
  const rows = head.map((l) => ({ name: l.name, bytes: l.bytes }));
  if (tail) {
    const other = rows.find((r) => r.name === 'Other');
    if (other) other.bytes += tail;
    else rows.push({ name: 'Other', bytes: tail });
  }
  return rows.map((r) => ({ name: r.name, pct: Math.round((r.bytes / total) * 1000) / 10 }));
}

// Words a title-cased slug gets wrong ("Mcp", "Github"): the page H1 spells them this way.
const WORD_SPELLING: Record<string, string> = {
  ai: 'AI', api: 'API', cc: 'CC', apis: 'APIs', aws: 'AWS', ci: 'CI', cd: 'CD', cli: 'CLI', cms: 'CMS', css: 'CSS',
  db: 'DB', dns: 'DNS', e2e: 'E2E', gcp: 'GCP', gpu: 'GPU', graphql: 'GraphQL', github: 'GitHub',
  gitlab: 'GitLab', html: 'HTML', http: 'HTTP', https: 'HTTPS', ios: 'iOS', javascript: 'JavaScript',
  jwt: 'JWT', k8s: 'K8s', llm: 'LLM', llms: 'LLMs', macos: 'macOS', mcp: 'MCP', ml: 'ML', mysql: 'MySQL',
  nextjs: 'Next.js', nodejs: 'Node.js', npm: 'npm', oauth: 'OAuth', openai: 'OpenAI', pdf: 'PDF',
  php: 'PHP', postgresql: 'PostgreSQL', pr: 'PR', prs: 'PRs', qa: 'QA', rag: 'RAG', rest: 'REST',
  sdk: 'SDK', seo: 'SEO', sql: 'SQL', ssh: 'SSH', svg: 'SVG', tdd: 'TDD', typescript: 'TypeScript',
  ui: 'UI', url: 'URL', ux: 'UX', vscode: 'VS Code', xml: 'XML', yaml: 'YAML',
};

/** The H1 of a component page: "react-best-practices" → "React Best Practices", "mcp-builder" → "MCP Builder". */
export function displayName(name: string): string {
  return (name ?? '')
    .replace(/\.(md|json)$/, '')
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => WORD_SPELLING[w.toLowerCase()] ?? w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

/** The About paragraph: agent descriptions carry escaped newlines and <example> tags. */
export function plainDescription(raw: string | undefined): string {
  return (raw ?? '').replace(/\\n/g, ' ').replace(/<\/?[a-z]+>/gi, ' ').replace(/\s+/g, ' ').trim();
}

// Spaces and the CJK comma, full stop and other full-width punctuation end a word.
const WORD_BREAK = /[\s\u3001\u3002\uff01\uff0c\uff1a\uff1b\uff1f]/;
const TRAILING_PUNCTUATION = /[\s,;:.\u2014\u3001\u3002\uff0c\uff1a\uff1b-]+$/;

function graphemes(text: string): string[] {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    return Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text), (s) => s.segment);
  }
  return Array.from(text);
}

/**
 * Meta description: at most `max` characters (graphemes) with an ellipsis. Cut at the
 * last word break when it falls in the last 40% of the limit, otherwise at a character,
 * so text with few spaces (CJK, long identifiers) keeps most of its length.
 */
export function metaDescription(text: string, max = 155): string {
  const chars = graphemes(text);
  if (chars.length <= max) return text;
  const cut = chars.slice(0, max - 1);
  let end = cut.length;
  if (!WORD_BREAK.test(chars[max - 1]!)) {
    let i = cut.length - 1;
    while (i > 0 && !WORD_BREAK.test(cut[i]!)) i--;
    if (i >= Math.floor(max * 0.6)) end = i;
  }
  return cut.slice(0, end).join('').replace(TRAILING_PUNCTUATION, '') + '\u2026';
}

export interface NextStepItem<T> {
  component: T;
  /** Value of data-related on the link (read by the analytics script). */
  block: 'loop' | 'same_category';
}

interface Linkable { name: string; path?: string; category?: string }

const key = (c: Linkable) => (c.path ?? c.name).replace(/\.(md|json)$/, '');

/**
 * The "Next step" block: the loops that install this component, then other components of
 * its category in alphabetical order, starting after this one and wrapping around, so the
 * pages of a category link to each other instead of all to the first names. Never by
 * downloads, never sponsored.
 */
export function nextStepItems<T extends Linkable>(current: T, siblings: T[], loops: T[], max = 6): NextStepItem<T>[] {
  const items: NextStepItem<T>[] = loops.slice(0, max).map((component) => ({ component, block: 'loop' }));
  const sameCategory = siblings
    .filter((c) => (c.category ?? '') === (current.category ?? '') && key(c) !== key(current))
    .sort((a, b) => a.name.localeCompare(b.name, 'en') || key(a).localeCompare(key(b), 'en'));
  const start = sameCategory.findIndex((c) => c.name.localeCompare(current.name, 'en') > 0);
  const rotated = start <= 0 ? sameCategory : [...sameCategory.slice(start), ...sameCategory.slice(0, start)];
  for (const component of rotated) {
    if (items.length >= max) break;
    items.push({ component, block: 'same_category' });
  }
  return items;
}

// Agent compatibility (NVIDIA SkillEvaluator Harness Check) on the skill page.
export const HARNESS_AGENT_NAMES: Record<string, string> = {
  'claude-code': 'Claude Code',
  codex: 'Codex',
  'copilot-cli': 'Copilot CLI',
  opencode: 'OpenCode',
  hermes: 'Hermes',
  openclaw: 'OpenClaw',
};

export function harnessAgentName(id: string): string {
  return HARNESS_AGENT_NAMES[id] ?? id;
}

/**
 * Agent marks under public/logos/agents/ (sources in public/logos/README.md).
 * `mono` files are white and take the `oss-icon` class, which inverts them in light mode.
 */
export const HARNESS_AGENT_LOGOS: Record<string, { mono: boolean }> = {
  'claude-code': { mono: false },
  codex: { mono: true },
  'copilot-cli': { mono: true },
  opencode: { mono: true },
  hermes: { mono: true },
  openclaw: { mono: false },
};

export function harnessAgentLogo(id: string): { src: string; mono: boolean } | null {
  const logo = HARNESS_AGENT_LOGOS[id];
  return logo ? { src: `/logos/agents/${id}.svg`, mono: logo.mono } : null;
}

/** NVIDIA eye in its official green: never recolor or invert it (NVIDIA brand guidelines). */
export const NVIDIA_LOGO = '/logos/nvidia.svg';

/** "Loads in 6 agents" / "Loads in 5 of 6 agents", plus how many agents change part of the text. */
export function harnessSummary(agents: { status: string; notes: unknown[] }[] | undefined): {
  label: string;
  loads: number;
  total: number;
  notes: number;
} {
  const list = agents ?? [];
  const total = list.length;
  const loads = list.filter((a) => a.status !== 'not_loaded').length;
  const notes = list.reduce((n, a) => n + a.notes.length, 0);
  const label = total === 0 ? '' : loads === total ? `Loads in ${total} agents` : `Loads in ${loads} of ${total} agents`;
  return { label, loads, total, notes };
}

/** What the agent card says under the agent's name. */
export function harnessStatusText(status: string, notes: number): string {
  if (status === 'not_loaded') return 'not loaded';
  if (notes > 0) return `loads · ${formatCount(notes, 'note', 'notes')}`;
  return 'loads';
}

/**
 * Observations per category for the scan report's bar, largest first. Uses the
 * full per-category counts when the scan has them; older results only carry the
 * top finding groups, so `complete` is false and the bar says so.
 */
export function scanCategories(result: {
  categories?: Record<string, number>;
  findings: { category: string; count: number }[];
}): { entries: [string, number][]; complete: boolean } {
  let counts: Record<string, number>;
  let complete = true;
  if (result.categories && Object.keys(result.categories).length) {
    counts = result.categories;
  } else {
    complete = false;
    counts = {};
    for (const f of result.findings) counts[f.category || 'Other'] = (counts[f.category || 'Other'] ?? 0) + f.count;
  }
  const entries = Object.entries(counts)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return { entries, complete };
}

/** SkillSpector's raw category ids, as people read them. */
export function scanCategoryName(category: string): string {
  if (category === 'analysis-evasion') return 'Analysis evasion';
  return category || 'Other';
}
