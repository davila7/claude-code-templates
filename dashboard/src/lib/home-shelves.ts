// Shelves for the home page (www.aitmpl.com/). The page is prerendered:
// src/pages/index.astro reads trending-data.json, components/{type}.json and
// the addedAt dates of component-content/** at build time and hands the
// results of these pure functions to the markup. The catalog and trending
// workflows dispatch a deploy after every regeneration, so the shelves follow
// the daily data.
//
// Ordering keys, and nothing else: unique installers in the last 7 days (most
// installed, rising), installs since the component was added (new). Sponsored
// placements, SkillSpector and Harness Check never reach this file.

import { componentPath } from './component-url.ts';
import { encodeStack, normalizeItems, stackCommand, stackPath, type StackItem } from './stack-link.ts';

export const HOME_TYPES = ['skills', 'agents', 'mcps', 'mods', 'settings', 'hooks', 'commands', 'plugins'] as const;
export type HomeType = (typeof HOME_TYPES)[number];

export const TYPE_LABELS: Record<string, string> = {
  skills: 'Skills', agents: 'Agents', commands: 'Commands', mcps: 'MCPs', settings: 'Settings',
  hooks: 'Hooks', mods: 'Mods', loops: 'Loops', plugins: 'Plugins',
};

export const SINGULAR: Record<string, string> = {
  skills: 'skill', agents: 'agent', commands: 'command', mcps: 'mcp', settings: 'setting',
  hooks: 'hook', mods: 'mod', loops: 'loop', plugins: 'plugin',
};

export interface TrendingEntry {
  name?: string;
  path?: string;
  installersWeek?: number;
  installersPrevWeek?: number;
  downloadsTotal?: number;
}

export interface IndexEntry {
  name?: string;
  path?: string;
  description?: string;
  author?: string;
  downloads?: number | null;
}

/** One card on a shelf. `prev` is null when last week's count is unknown. */
export interface ShelfCard {
  type: string;
  path: string;
  name: string;
  description: string;
  href: string;
  week: number;
  prev: number | null;
}

export interface NewCard extends Omit<ShelfCard, 'week' | 'prev'> {
  addedAt: string; // YYYY-MM-DD
  installs: number;
  /** Other components the same author (or the same batch) added in the window. */
  more: number;
  author: string;
}

/** Path without .md/.json, the key every catalog file agrees on. */
export function cleanPath(path: string | undefined): string {
  return String(path ?? '').replace(/\.(md|json)$/, '').replace(/^\/+|\/+$/g, '');
}

const SAFE_PATH = /^[A-Za-z0-9][A-Za-z0-9._-]*(\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/;

function count(n: unknown): number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** First sentence of a description, at most `max` characters, for a two-line card. */
export function shortDescription(text: string | undefined, max = 140): string {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > 60 ? cut.slice(0, space) : cut).replace(/[\s,;:.-]+$/, '')}…`;
}

export type CatalogIndex = Map<string, IndexEntry>; // key: `${type}/${cleanPath}`

export function buildIndex(byType: Record<string, IndexEntry[] | null | undefined>): CatalogIndex {
  const index: CatalogIndex = new Map();
  for (const [type, list] of Object.entries(byType)) {
    for (const entry of list ?? []) {
      const path = cleanPath(entry?.path);
      if (path) index.set(`${type}/${path}`, entry);
    }
  }
  return index;
}

function toCard(type: string, t: TrendingEntry, index: CatalogIndex): ShelfCard | null {
  const path = cleanPath(t.path);
  if (!SAFE_PATH.test(path)) return null;
  const entry = index.get(`${type}/${path}`);
  // Only components still in the catalog: a removed one would link to a 404.
  if (!entry) return null;
  return {
    type,
    path,
    name: entry.name || path.split('/').pop() || path,
    description: shortDescription(entry.description),
    href: componentPath(type, path),
    week: count(t.installersWeek),
    prev: typeof t.installersPrevWeek === 'number' ? count(t.installersPrevWeek) : null,
  };
}

/** Most installed this week for one type: unique installers in 7 days, ties by path. */
export function topByType(
  trending: Record<string, TrendingEntry[] | undefined> | undefined,
  type: string,
  index: CatalogIndex,
  limit = 8,
): ShelfCard[] {
  return (trending?.[type] ?? [])
    .map((t) => toCard(type, t, index))
    .filter((c): c is ShelfCard => c !== null && c.week > 0)
    .sort((a, b) => b.week - a.week || a.path.localeCompare(b.path))
    .slice(0, limit);
}

/**
 * Minimum weekly installers to count as rising. /trending uses 25 for every
 * type, which leaves two or three items site-wide; the small types never get
 * there, so the home uses a lower bar for them.
 */
export const RISING_MIN: Record<string, number> = { skills: 25, agents: 25 };
export const RISING_MIN_DEFAULT = 8;
export const RISING_MIN_SHELF = 3;

export function isRisingFor(type: string, week: number, prev: number | null): boolean {
  if (week < (RISING_MIN[type] ?? RISING_MIN_DEFAULT)) return false;
  if (prev === null) return false;
  return prev === 0 || week >= prev * 1.25;
}

/**
 * Rising this week across types, by installers gained over the previous week.
 * At most two per type so one type cannot fill the shelf. Empty when fewer than
 * RISING_MIN_SHELF qualify: the page then hides the shelf.
 */
export function risingShelf(
  trending: Record<string, TrendingEntry[] | undefined> | undefined,
  index: CatalogIndex,
  limit = 8,
): ShelfCard[] {
  const all: ShelfCard[] = [];
  for (const type of Object.keys(trending ?? {})) {
    if (type === 'all' || type === 'templates') continue;
    for (const t of trending?.[type] ?? []) {
      const card = toCard(type, t, index);
      if (card && isRisingFor(type, card.week, card.prev)) all.push(card);
    }
  }
  all.sort((a, b) => b.week - (b.prev ?? 0) - (a.week - (a.prev ?? 0)) || b.week - a.week || a.path.localeCompare(b.path));
  const perType = new Map<string, number>();
  const out: ShelfCard[] = [];
  for (const card of all) {
    const n = perType.get(card.type) ?? 0;
    if (n >= 2) continue;
    perType.set(card.type, n + 1);
    out.push(card);
    if (out.length >= limit) break;
  }
  return out.length >= RISING_MIN_SHELF ? out : [];
}

export interface AddedEntry {
  type: string;
  path: string;
  addedAt: string; // ISO date or datetime
}

/**
 * New components people already install: added in the last `days` days, with
 * at least one install, one card per author. A component with no author is
 * grouped with what was added the same day in the same type and category, so
 * a batch of 25 skills shows as one card with "+24 more".
 */
export function newShelf(
  added: AddedEntry[],
  index: CatalogIndex,
  now: Date,
  days = 14,
  limit = 8,
): NewCard[] {
  const since = new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
  const groups = new Map<string, NewCard[]>();
  for (const a of added) {
    const day = String(a.addedAt ?? '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < since) continue;
    const path = cleanPath(a.path);
    if (!SAFE_PATH.test(path)) continue;
    const entry = index.get(`${a.type}/${path}`);
    if (!entry || !entry.description) continue;
    const author = String(entry.author ?? '').trim();
    const key = author ? `author:${author.toLowerCase()}` : `batch:${day}:${a.type}/${path.split('/')[0]}`;
    const card: NewCard = {
      type: a.type,
      path,
      name: entry.name || path.split('/').pop() || path,
      description: shortDescription(entry.description),
      href: componentPath(a.type, path),
      addedAt: day,
      installs: count(entry.downloads),
      more: 0,
      author,
    };
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(card);
  }
  const picks: NewCard[] = [];
  for (const cards of groups.values()) {
    cards.sort((a, b) => b.installs - a.installs || b.addedAt.localeCompare(a.addedAt) || a.path.localeCompare(b.path));
    const best = cards[0];
    if (best.installs < 1) continue;
    picks.push({ ...best, more: cards.length - 1 });
  }
  picks.sort((a, b) => b.installs - a.installs || b.addedAt.localeCompare(a.addedAt) || a.path.localeCompare(b.path));
  return picks.slice(0, limit);
}

export interface CollectionDef {
  title: string;
  blurb: string;
  items: Array<{ type: string; path: string }>;
}

/**
 * Editorial collections, labelled as picked by the maintainers on the page.
 * Chosen for coverage of a job, never for installs or sponsorship.
 */
export const COLLECTIONS: CollectionDef[] = [
  {
    title: 'Frontend that looks designed',
    blurb: 'Design judgment, UI code standards, a frontend builder and a UX reviewer.',
    items: [
      { type: 'skills', path: 'creative-design/frontend-design' },
      { type: 'skills', path: 'development/senior-frontend' },
      { type: 'agents', path: 'development-team/frontend-developer' },
      { type: 'agents', path: 'development-team/ui-ux-designer' },
    ],
  },
  {
    title: 'Security baseline',
    blurb: 'Find vulnerabilities, wait out fresh package releases and keep skills from running risky shell commands.',
    items: [
      { type: 'skills', path: 'security/vulnerability-scanner' },
      { type: 'settings', path: 'environment/dependency-cooldown' },
      { type: 'hooks', path: 'security/skill-shell-guard' },
      { type: 'hooks', path: 'security/secret-scanner' },
    ],
  },
  {
    title: 'Code review and tests',
    blurb: 'Review a diff, get a second opinion from a subagent and write the missing tests.',
    items: [
      { type: 'skills', path: 'development/code-reviewer' },
      { type: 'agents', path: 'development-tools/code-reviewer' },
      { type: 'commands', path: 'testing/generate-tests' },
      { type: 'commands', path: 'utilities/code-review' },
    ],
  },
];

export interface CollectionCard {
  title: string;
  blurb: string;
  items: Array<StackItem & { name: string; href: string }>;
  href: string;
  command: string;
}

/** Collections with only the components still in the catalog; one with fewer than 2 left is dropped. */
export function collectionCards(defs: CollectionDef[], index: CatalogIndex, now: Date): CollectionCard[] {
  const out: CollectionCard[] = [];
  for (const def of defs) {
    const items = normalizeItems(def.items).filter((i) => index.has(`${i.type}/${i.path}`));
    if (items.length < 2) continue;
    const code = encodeStack(items, now);
    if (!code) continue;
    out.push({
      title: def.title,
      blurb: def.blurb,
      items: items.map((i) => ({
        ...i,
        name: index.get(`${i.type}/${i.path}`)?.name || i.path.split('/').pop() || i.path,
        href: componentPath(i.type, i.path),
      })),
      href: stackPath(code),
      command: stackCommand(items),
    });
  }
  return out;
}

/** Week-over-week change for a card, or null when there is nothing honest to show. */
export function weekChange(week: number, prev: number | null): { kind: 'new' } | { kind: 'pct'; pct: number } | null {
  if (prev === null) return null;
  if (prev === 0) return week > 0 ? { kind: 'new' } : null;
  return { kind: 'pct', pct: Math.round(((week - prev) / prev) * 100) };
}
