// gallery: pure helpers (no `$`), drawn by ./register.tsx and covered by ../tests.

export type TypeKey = 'skills' | 'agents' | 'commands' | 'mcps' | 'hooks' | 'settings' | 'mods' | 'loops'

export type TypeInfo = {
  key: TypeKey
  /** the tab's label */
  label: string
  /** singular, shown on a card */
  noun: string
  /** the CLI flag that installs one */
  flag: string
}

// The installable types the site's trending lists cover; plugins and the retired templates are left out.
export const TYPES: readonly TypeInfo[] = [
  { key: 'skills', label: 'Skills', noun: 'skill', flag: '--skill' },
  { key: 'agents', label: 'Agents', noun: 'agent', flag: '--agent' },
  { key: 'commands', label: 'Commands', noun: 'command', flag: '--command' },
  { key: 'mcps', label: 'MCPs', noun: 'mcp', flag: '--mcp' },
  { key: 'hooks', label: 'Hooks', noun: 'hook', flag: '--hook' },
  { key: 'settings', label: 'Settings', noun: 'setting', flag: '--setting' },
  { key: 'mods', label: 'Mods', noun: 'mod', flag: '--mod' },
  { key: 'loops', label: 'Loops', noun: 'loop', flag: '--loop' },
]

export function typeByKey(key: string): TypeInfo | undefined {
  const k = key.toLowerCase()
  return TYPES.find(t => t.key === k || t.noun === k)
}

/** A tab: the rising list, the week's top across types, or one type's week. */
export type Tab = 'rising' | 'week' | TypeKey

export const TABS: readonly { id: Tab; label: string }[] = [
  { id: 'rising', label: 'Rising' },
  { id: 'week', label: 'This week' },
  ...TYPES.map(t => ({ id: t.key, label: t.label })),
]

export function tabByName(name: string): Tab | undefined {
  const n = name.trim().toLowerCase()
  if (!n) return undefined
  if (n === 'rising' || n === 'week') return n
  return typeByKey(n)?.key
}

export type Card = {
  type: TypeInfo
  name: string
  category: string
  /** `category/name`, what the CLI flag and the site's URLs take */
  path: string
  installersWeek: number
  installersPrevWeek: number
  downloadsTotal: number
}

export type Gallery = Record<Tab, Card[]>

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)
// catalog strings are live data: no control characters (newlines, ESC sequences) reach a Text or the prompt
const str = (v: unknown) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim().slice(0, 120) : '')

// `category/name.md` -> `category/name`
export function cleanPath(path: string): string {
  return path.replace(/\.(md|json)$/, '')
}

// A component path the CLI may be handed: segments of letters, digits, `.`, `_` and `-`, none empty,
// none starting with `-` (never an option) or `.` (never `..`). Catalog rows are live data.
const SAFE_SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/
export function isSafePath(path: string): boolean {
  const segments = path.split('/')
  return segments.every(seg => SAFE_SEGMENT.test(seg))
}

function toCard(row: unknown, type: TypeInfo | undefined): Card | undefined {
  if (!row || typeof row !== 'object' || !type) return undefined
  const r = row as Record<string, unknown>
  const name = str(r.name)
  const path = cleanPath(str(r.path) || (str(r.category) && name ? `${str(r.category)}/${name}` : ''))
  if (!name || !path || !isSafePath(path)) return undefined
  return {
    type,
    name,
    category: str(r.category),
    path,
    installersWeek: num(r.installersWeek),
    installersPrevWeek: num(r.installersPrevWeek),
    downloadsTotal: num(r.downloadsTotal),
  }
}

// `trending.all` rows carry their type only in the id: `skill-frontend-design`
function typeOfId(id: unknown, name: string): TypeInfo | undefined {
  if (typeof id !== 'string' || !id.endsWith(`-${name}`)) return undefined
  return typeByKey(id.slice(0, id.length - name.length - 1))
}

const byInstallers = (a: Card, b: Card) =>
  b.installersWeek - a.installersWeek || b.downloadsTotal - a.downloadsTotal || a.name.localeCompare(b.name)

/**
 * `trending-data.json` -> one list per tab: `rising[]` (type on the row), `trending.all[]` (type in the
 * id) and `trending.{type}[]`. Each list keeps the site's own order and drops rows it cannot install.
 * A body that is not JSON throws, so the caller reports it instead of drawing an empty gallery.
 */
/** Cards kept per tab: the site's lists hold about ten; a larger body is cut, not drawn whole. */
export const MAX_CARDS = 60

export function parseGallery(text: string): Gallery {
  const data: unknown = JSON.parse(text)
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
  const trending = (d.trending && typeof d.trending === 'object' ? d.trending : {}) as Record<string, unknown>
  const list = (v: unknown) => (Array.isArray(v) ? v.slice(0, MAX_CARDS) : [])
  const keep = (cards: (Card | undefined)[]) => cards.filter((c): c is Card => c !== undefined)

  const out = {} as Gallery
  out.rising = keep(list(d.rising).map(r => toCard(r, typeByKey(str((r as Record<string, unknown>)?.type)))))
  out.week = keep(list(trending.all).map(r => toCard(r, typeOfId((r as Record<string, unknown>)?.id, str((r as Record<string, unknown>)?.name)))))
  for (const t of TYPES) out[t.key] = keep(list(trending[t.key]).map(r => toCard(r, t))).sort(byInstallers)
  return out
}

/** Week-on-week change of unique installers, rounded; `new` when last week had none. */
export function growth(card: Card): { kind: 'pct'; value: number } | { kind: 'new' } | undefined {
  if (card.installersWeek <= 0) return undefined
  if (card.installersPrevWeek <= 0) return { kind: 'new' }
  return { kind: 'pct', value: Math.round(((card.installersWeek - card.installersPrevWeek) / card.installersPrevWeek) * 100) }
}

export function growthLabel(card: Card): string {
  const g = growth(card)
  if (!g) return ''
  if (g.kind === 'new') return 'new'
  return `${g.value >= 0 ? '+' : ''}${g.value}%`
}

/** The site's origin: https (http only for localhost), no userinfo, no path; `undefined` otherwise. */
export function siteBase(site: string): string | undefined {
  const base = site.trim().replace(/\/+$/, '')
  if (/^https:\/\/[^\s/?#@]+$/i.test(base)) return base
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(base)) return base
  return undefined
}

export function dataUrlFor(site: string): string | undefined {
  const base = siteBase(site)
  return base ? `${base}/trending-data.json` : undefined
}

/** The share card the site renders for every component page, 1200x630 PNG. */
export function ogUrl(site: string, card: Card): string | undefined {
  const base = siteBase(site)
  return base && isSafePath(card.path) ? `${base}/og/${card.type.key}/${card.path}.png` : undefined
}

export function webUrlFor(site: string, card: Card): string | undefined {
  const base = siteBase(site)
  return base && isSafePath(card.path) ? `${base}/component/${card.type.key}/${card.path}` : undefined
}

// Always the fixed CLI, the type's own flag and a validated path, never a command string from the
// catalog; `undefined` when the path is not safe.
// On Windows npx is `npx.cmd`, which a shell-less spawn must name.
export function installArgv(card: Card, isWindows = false): string[] | undefined {
  if (!isSafePath(card.path)) return undefined
  return [isWindows ? 'npx.cmd' : 'npx', 'claude-code-templates@latest', card.type.flag, card.path, '--yes']
}

export function installCommandFor(card: Card): string {
  const argv = installArgv(card)
  return argv ? argv.slice(0, -1).join(' ') : '(unsafe component path)'
}

/**
 * The argv that downloads a share card: https only, also after redirects, at most 1 MiB, the URL
 * after `--` so it can never read as an option. The URL comes from `ogUrl` (validated origin + path);
 * the path is under the session's private scratchpad.
 */
export function curlArgv(url: string, path: string): string[] {
  return ['curl', '-fsSL', '--proto', '=https', '--proto-redir', '=https', '--max-filesize', '1048576', '--max-time', '15', '--create-dirs', '-o', path, '--', url]
}

/** A whole PNG starts with these 8 bytes; base64 of them. */
export function isPngBase64(base64: string): boolean {
  return base64.startsWith('iVBORw0KGgo')
}

/** A whole PNG as base64, checked before it goes in a tree: the engine refuses (and skips the whole
 *  render of) a `{ png }` without its IHDR header, so a cut download must never reach it. The
 *  signature then IHDR's length and name open it; IEND's empty chunk closes it. */
export function isWholePngBase64(base64: string): boolean {
  if (!base64.startsWith('iVBORw0KGgoAAAANSUhEU') || base64.length < 64 || base64.length % 4 !== 0) return false
  try {
    const tail = atob(base64.slice(-24))
    return tail.endsWith('\x00\x00\x00\x00IEND\xae\x42\x60\x82')
  } catch {
    return false
  }
}

/** Where a card's picture is kept for the session: one flat file name per component; `~` never
 * appears in a safe path, so two paths never share a name. */
export function cacheFileName(card: Card): string {
  return `${card.type.key}~${card.path.replace(/\//g, '~')}.png`
}

export function cardKey(card: Card): string {
  return `${card.type.key}:${card.path}`
}

/**
 * How the pane's body splits into cards: as many columns of at least `minCard` cells as fit, with a
 * one-cell gap, never more than `max`. The picture keeps the share card's 1200:630 shape in cells
 * about twice as tall as wide.
 */
export function gridFor(bodyColumns: number, minCard = 30, max = 3) {
  const W = Math.max(20, Math.floor(bodyColumns))
  const gap = 1
  const perRow = Math.max(1, Math.min(max, Math.floor((W + gap) / (minCard + gap))))
  const cardColumns = Math.floor((W - gap * (perRow - 1)) / perRow)
  // the card's border (2) and padding (2) take four columns from the picture
  const imageColumns = Math.max(8, cardColumns - 4)
  const imageRows = Math.max(3, Math.round((imageColumns * 630) / 1200 / 2))
  return { W, gap, perRow, cardColumns, imageColumns, imageRows }
}

export function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += Math.max(1, size)) out.push(items.slice(i, i + Math.max(1, size)))
  return out
}

export function truncate(text: string, width: number): string {
  if (width <= 0) return ''
  if (text.length <= width) return text
  return width <= 1 ? '…' : text.slice(0, width - 1) + '…'
}

export function formatCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  return n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n)
}

// HTML collapses runs of spaces and trims a text's ends; a no-break space keeps them.
export function nbsp(text: string, surface: string): string {
  return surface === 'terminal' ? text : text.replace(/ /g, ' ')
}
