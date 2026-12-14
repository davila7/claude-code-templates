/**
 * What the console-viewer pane shows, kept apart from the engine so it can be
 * tested: the Claude Console sections, the `ant` command that lists each one,
 * how a listed object becomes a row, and how an `ant` failure is read.
 */

export type SectionId = 'agents' | 'sessions' | 'deployments' | 'environments' | 'memory' | 'vaults' | 'files' | 'skills'

export type Group = 'Agents' | 'Resources'

export type Leaf = { label: string; value: string }

export type Row = {
  id: string
  name: string
  /** A short state (`running`, `paused`), drawn as a badge. */
  status?: string
  /** One line next to the name: the model, the agent, the size. */
  detail: string
  /** Relative time of the last change. */
  when: string
  /** What the row opens to. */
  leaves: Leaf[]
}

export type Section = {
  id: SectionId
  title: string
  group: Group
  /** The `ant` subcommand that lists it (`beta:agents list`). */
  argv: string[]
  /** What one item is called, for the counts: `agents`, `sessions`. */
  noun: string
  toRow: (o: Obj, now: number) => Row
}

type Obj = Record<string, any>

/** Most items read per section; `ant` follows the pages up to it. */
export const MAX_ITEMS = 500

export const SECTIONS: Section[] = [
  {
    id: 'agents',
    title: 'Agents',
    group: 'Agents',
    argv: ['beta:agents', 'list'],
    noun: 'agents',
    toRow: (o, now) => {
      const tools = arr(o.tools)
      const mcp = arr(o.mcp_servers)
      const skills = arr(o.skills)
      return {
        id: str(o.id),
        name: str(o.name) || str(o.id),
        detail: [str(o.model?.id ?? o.model), o.version ? `v${o.version}` : ''].filter(Boolean).join(' · '),
        when: ago(o.updated_at ?? o.created_at, now),
        leaves: [
          { label: 'id', value: str(o.id) },
          { label: 'description', value: str(o.description) || '—' },
          { label: 'tools', value: tools.map(t => str(t.mcp_server_name ?? t.name ?? t.type)).join(', ') || '—' },
          { label: 'skills', value: skills.map(s => str(s.skill_id ?? s.name)).join(', ') || '—' },
          { label: 'MCP servers', value: mcp.map(m => str(m.name)).join(', ') || '—' },
          { label: 'created', value: day(o.created_at) },
        ],
      }
    },
  },
  {
    id: 'sessions',
    title: 'Sessions',
    group: 'Agents',
    argv: ['beta:sessions', 'list'],
    noun: 'sessions',
    toRow: (o, now) => {
      const u = o.usage ?? {}
      const tokens = num(u.input_tokens) + num(u.output_tokens) + num(u.cache_read_input_tokens)
      return {
        id: str(o.id),
        name: str(o.title) || str(o.id),
        status: str(o.status),
        detail: [cost(u.list_cost), tokens ? `${compact(tokens)} tok` : '', str(o.agent?.name)].filter(Boolean).join(' · '),
        when: ago(o.updated_at ?? o.created_at, now),
        leaves: [
          { label: 'id', value: str(o.id) },
          { label: 'agent', value: [str(o.agent?.name), str(o.agent?.model?.id ?? o.agent?.model)].filter(Boolean).join(' · ') || '—' },
          { label: 'environment', value: str(o.environment_id) || '—' },
          { label: 'tokens', value: `${compact(num(u.input_tokens))} in · ${compact(num(u.output_tokens))} out · ${compact(num(u.cache_read_input_tokens))} cached` },
          { label: 'active', value: duration(num(o.stats?.active_seconds ?? u.active_seconds)) },
          { label: 'vaults', value: arr(o.vault_ids).join(', ') || '—' },
          { label: 'created', value: day(o.created_at) },
        ],
      }
    },
  },
  {
    id: 'deployments',
    title: 'Deployments',
    group: 'Agents',
    argv: ['beta:deployments', 'list'],
    noun: 'deployments',
    toRow: (o, now) => {
      const s = o.schedule ?? {}
      return {
        id: str(o.id),
        name: str(o.name) || str(o.id),
        status: str(o.status),
        detail: [str(s.expression), str(s.timezone)].filter(Boolean).join(' '),
        when: ago(o.updated_at ?? o.created_at, now),
        leaves: [
          { label: 'id', value: str(o.id) },
          { label: 'agent', value: [str(o.agent?.id), o.agent?.version ? `v${o.agent.version}` : ''].filter(Boolean).join(' ') || '—' },
          { label: 'environment', value: str(o.environment_id) || '—' },
          { label: 'last run', value: s.last_run_at ? day(s.last_run_at) : '—' },
          { label: 'next run', value: arr(s.upcoming_runs_at).length ? day(arr(s.upcoming_runs_at)[0]) : '—' },
          ...(o.paused_reason?.type ? [{ label: 'paused', value: str(o.paused_reason.type) }] : []),
        ],
      }
    },
  },
  {
    id: 'environments',
    title: 'Environments',
    group: 'Agents',
    argv: ['beta:environments', 'list'],
    noun: 'environments',
    toRow: (o, now) => {
      const c = o.config ?? {}
      const net = str(c.networking?.type)
      return {
        id: str(o.id),
        name: str(o.name) || str(o.id),
        detail: [str(c.type), net ? `network ${net}` : ''].filter(Boolean).join(' · '),
        when: ago(o.updated_at ?? o.created_at, now),
        leaves: [
          { label: 'id', value: str(o.id) },
          { label: 'description', value: str(o.description) || '—' },
          { label: 'allowed hosts', value: arr(c.networking?.allowed_hosts).join(', ') || '—' },
          { label: 'packages', value: packages(c.packages) || '—' },
          { label: 'created', value: day(o.created_at) },
        ],
      }
    },
  },
  {
    id: 'memory',
    title: 'Memory',
    group: 'Agents',
    argv: ['beta:memory-stores', 'list'],
    noun: 'stores',
    toRow: (o, now) => ({
      id: str(o.id),
      name: str(o.name) || str(o.id),
      detail: str(o.description),
      when: ago(o.updated_at ?? o.created_at, now),
      leaves: [
        { label: 'id', value: str(o.id) },
        { label: 'description', value: str(o.description) || '—' },
        { label: 'created', value: day(o.created_at) },
      ],
    }),
  },
  {
    id: 'vaults',
    title: 'Credential vaults',
    group: 'Agents',
    argv: ['beta:vaults', 'list'],
    noun: 'vaults',
    toRow: (o, now) => ({
      id: str(o.id),
      name: str(o.display_name) || str(o.id),
      detail: str(o.id),
      when: ago(o.updated_at ?? o.created_at, now),
      leaves: [
        { label: 'id', value: str(o.id) },
        { label: 'created', value: day(o.created_at) },
      ],
    }),
  },
  {
    id: 'files',
    title: 'Files',
    group: 'Resources',
    argv: ['beta:files', 'list'],
    noun: 'files',
    toRow: (o, now) => ({
      id: str(o.id),
      name: str(o.filename) || str(o.id),
      detail: [bytes(num(o.size_bytes)), str(o.mime_type)].filter(Boolean).join(' · '),
      when: ago(o.created_at, now),
      leaves: [
        { label: 'id', value: str(o.id) },
        { label: 'type', value: str(o.mime_type) || '—' },
        { label: 'scope', value: o.scope?.id ? `${str(o.scope.type)} ${str(o.scope.id)}` : 'workspace' },
        { label: 'downloadable', value: o.downloadable ? 'yes' : 'no' },
        { label: 'created', value: day(o.created_at) },
      ],
    }),
  },
  {
    id: 'skills',
    title: 'Skills',
    group: 'Resources',
    argv: ['beta:skills', 'list'],
    noun: 'skills',
    toRow: (o, now) => {
      const source = str(o.source?.type ?? o.source)
      return {
        id: str(o.id),
        name: str(o.display_name) || str(o.id),
        status: source && source !== 'custom' ? source.replace('_', ' ') : undefined,
        detail: str(o.latest_version_id ?? o.latest_version),
        when: ago(o.updated_at ?? o.created_at, now),
        leaves: [
          { label: 'id', value: str(o.id) },
          { label: 'source', value: source || '—' },
          { label: 'latest version', value: str(o.latest_version_id ?? o.latest_version) || '—' },
          { label: 'created', value: day(o.created_at) },
        ],
      }
    },
  },
]

// every string a row carries passes through `str()`, whichever field it came from
for (const s of SECTIONS) {
  const toRow = s.toRow
  s.toRow = (o, now) => {
    const r = toRow(o, now)
    return {
      ...r,
      id: str(r.id),
      name: str(r.name),
      status: r.status === undefined ? undefined : str(r.status),
      detail: str(r.detail),
      when: str(r.when),
      leaves: r.leaves.map(l => ({ label: str(l.label), value: str(l.value) })),
    }
  }
}

/** `500+` when a section hit the cap, since there may be more. */
export function countLabel(n: number): string {
  return `${n}${n >= MAX_ITEMS ? '+' : ''}`
}

/** The full argument vector for a section: newest first is the API's order. */
export function listArgv(s: Section): string[] {
  return ['ant', ...s.argv, '--max-items', String(MAX_ITEMS), '--format', 'jsonl']
}

/** `ant --format jsonl` writes one object per line; anything else is skipped. */
export function parseJsonl(text: string): Obj[] {
  const out: Obj[] = []
  for (const line of text.split('\n')) {
    const t = line.trim()
    if (!t.startsWith('{')) continue
    try {
      const o = JSON.parse(t)
      if (o && typeof o === 'object' && o.type !== 'error') out.push(o)
    } catch {}
  }
  return out
}

export type Failure = 'signed-out' | 'forbidden' | 'other'

/** What a failed `ant` call means, read from what it printed. */
export function classify(text: string): Failure {
  if (/not logged in|authentication_error|\b401\b|invalid x-api-key|token (has )?expired|no credentials/i.test(text)) return 'signed-out'
  if (/permission_error|\b403\b/i.test(text)) return 'forbidden'
  return 'other'
}

/** The one-line reason an `ant` error gives, for the pane. */
export function reason(text: string): string {
  const m = text.match(/"message":\s*"([^"]+)"/)
  if (m) return str(m[1]!)
  const first = text.split('\n').map(l => l.trim()).find(Boolean)
  return first ? str(first) : 'no output'
}

/** `ant --version` from Anthropic, not Apache Ant (also called `ant`). */
export function isAnthropicAnt(versionText: string): boolean {
  return !/apache/i.test(versionText) && /\d+\.\d+/.test(versionText)
}

export function antVersion(versionText: string): string {
  return versionText.match(/\d+\.\d+(\.\d+)?/)?.[0] ?? ''
}

/** `Active profile:  default (…)` from `ant auth status`. */
export function profileName(statusText: string): string {
  return statusText.match(/Active profile:\s+(\S+)/)?.[1] ?? ''
}

export function ago(iso: unknown, now: number): string {
  const t = typeof iso === 'string' ? Date.parse(iso) : NaN
  if (!Number.isFinite(t)) return ''
  const s = Math.max(0, Math.round((now - t) / 1000))
  if (s < 60) return 'now'
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  if (s < 86400 * 60) return `${Math.floor(s / 86400)}d`
  return `${Math.floor(s / (86400 * 30))}mo`
}

export function compact(n: number): string {
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`
  if (n >= 1e3) return `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}k`
  return `${n}`
}

export function bytes(n: number): string {
  if (!n) return ''
  if (n >= 1 << 20) return `${(n / (1 << 20)).toFixed(1)} MB`
  if (n >= 1 << 10) return `${Math.round(n / (1 << 10))} KB`
  return `${n} B`
}

/** `list_cost` is `{ amount, currency }` in the session usage; a bare number is read as USD. */
function cost(c: unknown): string {
  const v = c as Obj | number | undefined
  const raw = typeof v === 'number' ? v : v?.amount
  const amount = typeof raw === 'string' ? Number(raw) || 0 : num(raw)
  if (!amount) return ''
  const currency = typeof v === 'object' && v?.currency ? str(v.currency) : 'USD'
  return `${currency} ${amount.toFixed(2)}`
}

function duration(s: number): string {
  if (!s) return '—'
  if (s < 60) return `${Math.round(s)}s`
  if (s < 3600) return `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
}

function packages(p: unknown): string {
  if (!p || typeof p !== 'object') return ''
  return Object.entries(p as Obj)
    .filter(([k]) => k !== 'type')
    .map(([k, v]) => `${k}: ${arr(v).length}`)
    .filter(x => !x.endsWith(': 0'))
    .join(', ')
}

function day(iso: unknown): string {
  return typeof iso === 'string' && iso.length >= 10 ? iso.slice(0, 16).replace('T', ' ') : '—'
}

/** A value from the API as one line of plain text: control characters (ANSI escapes, newlines) become spaces. */
export function str(v: unknown): string {
  const t = typeof v === 'string' ? v : typeof v === 'number' ? `${v}` : ''
  return t
    .replace(/\u001b\[[0-9;?]*[ -\/]*[@-~]/g, '')
    .replace(/\u001b\][^\u0007\u001b]*(\u0007|\u001b\\)?/g, '')
    .replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ')
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0
}

function arr(v: unknown): any[] {
  return Array.isArray(v) ? v : []
}

export function fit(text: string, width: number): string {
  const w = Math.max(1, Math.floor(width))
  const chars = Array.from(text)
  if (chars.length <= w) return text
  return chars.slice(0, Math.max(0, w - 1)).join('') + '…'
}

/** `text` cut or padded to exactly `width` cells. */
export function cell(text: string, width: number, align: 'left' | 'right' = 'left'): string {
  const t = fit(text, width)
  const pad = ' '.repeat(Math.max(0, width - Array.from(t).length))
  return align === 'left' ? t + pad : pad + t
}
