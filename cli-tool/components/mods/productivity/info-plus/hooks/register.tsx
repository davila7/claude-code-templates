import { atom, read, update } from 'claude-code'
import type { BuiltinToolResults, EngineInterface, PromptOrigin, Register, RenderChildren, RenderElement, RenderInput, SessionUsage, TurnUsage } from 'claude-code'

import type { Code, Credits, Lifetime, Limit, Lines, Live, Look, Looks, Page, Project, SessionCounts, Shown, Tokens, View } from '../types'
import { cancelHandoff, chatBegan, chatChanged, chatEnded, getHandoff, isLongChat, startHandoff } from './handoff'
import { LANGUAGES, languageOf } from './languages'
import { PAGE_NAMES, PANE, TITLE, barStyle, getPlace, hasLine, header, isPaneShown, look, openPage, sawLine, setPlace, shares } from './place'
import type { Site } from './place'
import { countProject, getProject, touchProject } from './project'
import { COMMANDS, runCommand, say, swapInline } from './prompts/commands'
import { addCommands, bringPrompts, isOwnCommand, loadProject, reason, refresh } from './prompts/keep'
import { hear, sendDue, startClean, turnBegan, turnEnded } from './prompts/repeat'
import { getPrefs, keepTyped, setLastSent } from './prompts/state'
import { setInteractive } from './prompts/use'
import { type Running, backToList, drawMenu, drawPinned, drawPrompts, drawRepeat, running, shorten } from './prompts/view'
import { savedAs } from './saved'

// Keys in $.store, which every session shares.
const STORE_KEY = 'lifetime'
const CREDITS_KEY = 'credits'
const COUNTS_KEY = 'sessionCounts'
const DETAILS_KEY = 'isDetailed'
const LOOKS_KEY = 'looks'

// How many sessions' own counts are kept, for when one is resumed.
const KEPT_SESSIONS = 100

// The command that does what the New chat button does.
const HANDOFF = 'handoff'

const USAGE = 'Usage: /info, /info credits, or /info <balance> (for example 12.78)'

const HOUR = 3_600_000

// Claude's own page with the credit balance.
const USAGE_PAGE = 'https://claude.ai/settings/usage'

const ZERO: Tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }

// The main conversation among the loops whose turns are running; the rest go by agent id.
const MAIN = 'main'

const NO_COUNTS: SessionCounts = { ...ZERO, messages: 0, replies: 0, lastTurnTokens: 0, model: '' }

const NOTHING_YET: Live = {
  ...NO_COUNTS,
  sessionId: '',
  contextWindow: 0,
  costUsd: 0,
  limits: [],
  startedAt: 0,
}
const live = atom({ plugin: 'info-plus', key: 'live' } as const, NOTHING_YET)

const NO_TOTALS: Lifetime = {
  ...ZERO,
  messages: 0,
  replies: 0,
  sessions: 0,
  costUsd: 0,
  since: '',
}
const lifetime = atom({ plugin: 'info-plus', key: 'lifetime' } as const, NO_TOTALS)

// Claude Code does not give mods the credit balance, so the person enters it once
// (/info 12.78) and the pane counts down from it.
const credits = atom({ plugin: 'info-plus', key: 'credits' } as const, null as Credits | null)

// What the person has opened in the pane: the details, and the field for the balance.
const view = atom({ plugin: 'info-plus', key: 'view' } as const, { isDetailed: false, isEditing: false } as View)

// What the pane draws its figures from, and nothing else: it is asked to draw at every step
// of a scroll too, and must answer the same each time, or the app lays it out anew under the
// person's hand. `show` alone writes this.
const shown = atom({ plugin: 'info-plus', key: 'shown' } as const, null as Shown | null)

// How the person set each widget to look, by its id; one not in here looks as it does at first.
const looks = atom({ plugin: 'info-plus', key: 'looks' } as const, {} as Looks)

const SIZES = ['small', 'medium', 'large'] as const
const RING_WIDTH = { small: 36, medium: 56, large: 104 }
const PIE_WIDTH = { small: 56, medium: 88, large: 136 }

function lookOf(all: Looks | undefined, id: string): Required<Look> {
  const { size, shape } = all?.[id] ?? {}
  return {
    size: size && SIZES.includes(size) ? size : 'medium',
    shape: shape === 'bar' || shape === 'ring' ? shape : id === 'context' ? 'ring' : 'bar',
  }
}

const total = (t: Tokens) => t.input + t.output + t.cacheRead + t.cacheWrite

const linesIn = (text: string) => (text === '' ? [] : text.replace(/\r?\n$/, '').split('\n'))

const inPatch = (patch: readonly { lines: readonly string[] }[]): Lines => {
  const lines = patch.flatMap(hunk => hunk.lines)
  return { added: lines.filter(l => l.startsWith('+')).length, removed: lines.filter(l => l.startsWith('-')).length }
}

// The lines one text has that the other does not, for a notebook's cell, which comes with no patch.
function changedLines(before: string, after: string): Lines {
  const left = new Map<string, number>()
  for (const line of linesIn(before)) left.set(line, (left.get(line) ?? 0) + 1)
  let added = 0
  for (const line of linesIn(after)) {
    const n = left.get(line) ?? 0
    if (n > 0) left.set(line, n - 1)
    else added++
  }
  return { added, removed: [...left.values()].reduce((a, b) => a + b, 0) }
}

function plusCode(to: Code = {}, add: Code = {}): Code {
  const sum = { ...to }
  for (const [name, n] of Object.entries(add))
    sum[name] = { added: (sum[name]?.added ?? 0) + n.added, removed: (sum[name]?.removed ?? 0) + n.removed }
  return sum
}

// Commands that put code there that was written before.
const MOVES_CODE = /\bgit(\s+-\S+(\s+[^\s-]\S*)?)*\s+(checkout|switch|pull|merge|rebase|reset|restore|stash|revert|cherry-pick|am|apply|clone|worktree|clean)\b/

// What one shell command wrote, by language, where Claude Code tells: it compares the
// project's git folder before and after, in the sessions that have that.
function writtenByShell(command: string, result: unknown): Code {
  const diff = (result as Partial<BuiltinToolResults['Bash']> | undefined)?.bashEditDiff
  if (!diff || diff.unavailable || diff.skipped || MOVES_CODE.test(command)) return {}
  // The totals cover every file, but do not always come; the hunks always do, of fewer files.
  const lines = new Map((diff.files ?? []).map(file => [file.filePath, inPatch(file.hunks)]))
  diff.changedFiles?.forEach((path, i) => {
    const total = diff.changedLines?.[i]
    if (total) lines.set(path, total)
  })
  return [...lines].reduce<Code>((code, [path, { added, removed }]) => {
    const language = languageOf(path)
    return language ? plusCode(code, { [language]: { added, removed } }) : code
  }, {})
}

// What one call of a file tool wrote; undefined where nothing was written or it is no code.
function writtenBy(tool: string, result: unknown): (Lines & { language: string }) | undefined {
  if (tool === 'NotebookEdit') {
    const r = result as BuiltinToolResults['NotebookEdit']
    if (r.error || r.cell_type !== 'code') return undefined
    const language = Object.keys(LANGUAGES).find(name => name.toLowerCase() === r.language.toLowerCase())
    return language === undefined ? undefined : { language, ...changedLines(r.edit_mode === 'insert' ? '' : (r.old_source ?? ''), r.edit_mode === 'delete' ? '' : r.new_source) }
  }
  const r = result as BuiltinToolResults['Edit'] | BuiltinToolResults['Write']
  const language = languageOf(r.filePath)
  if (r.staged || !language) return undefined
  if ('type' in r && r.type === 'create') return { language, added: linesIn(r.content).length, removed: 0 }
  // A file too large to compare in time comes with an empty patch.
  if (r.structuredPatch.length === 0) {
    return { language, ...('type' in r ? changedLines(r.originalFile ?? r.content, r.content) : changedLines(r.oldString, r.newString)) }
  }
  return { language, ...inPatch(r.structuredPatch) }
}

const linesOf = (code: Code = {}): Lines =>
  Object.values(code).reduce((sum, n) => ({ added: sum.added + n.added, removed: sum.removed + n.removed }), { added: 0, removed: 0 })

const tokensOf = (u: TurnUsage): Tokens => ({
  input: u.input_tokens,
  output: u.output_tokens,
  cacheRead: u.cache_read_input_tokens,
  cacheWrite: u.cache_creation_input_tokens,
})

const plusTokens = <T extends Tokens>(to: T, add: Partial<Tokens>): T => ({
  ...to,
  input: to.input + (add.input ?? 0),
  output: to.output + (add.output ?? 0),
  cacheRead: to.cacheRead + (add.cacheRead ?? 0),
  cacheWrite: to.cacheWrite + (add.cacheWrite ?? 0),
})

// With what turns still running have used so far, which is not in the totals yet.
const soFar = <T extends Tokens>(to: T, s: Live): T => Object.values(s.running ?? {}).reduce((sum, turn) => plusTokens(sum, turn.used), to)

// Each unit starts where the one below would round up to 1000 of itself.
function short(n: number): string {
  if (n >= 999_500_000) return `${(n / 1e9).toFixed(2)}B`
  if (n >= 99_950_000) return `${Math.round(n / 1e6)}M`
  if (n >= 999_500) return `${(n / 1e6).toFixed(1)}M`
  if (n >= 99_950) return `${Math.round(n / 1e3)}K`
  if (n >= 1e4) return `${(n / 1e3).toFixed(1)}K`
  return String(Math.round(n))
}

function usd(n: number): string {
  if (n >= 999.995) return `$${Math.round(n).toLocaleString('en-US')}`
  return n > 0 && n < 0.01 ? '<$0.01' : `$${n.toFixed(2)}`
}

// How full something is, as the ring an app draws. It has no animation, which would start
// over whenever the app draws the pane again. A drawing cannot follow the
// app's theme, so its colors are ones that read on a light and a dark background alike.
// `isShort` has one that is not that full yet warn already.
function ringSvg(percent: number, isShort = false): string {
  const r = 26
  const around = 2 * Math.PI * r
  const filled = (Math.max(0, Math.min(100, percent)) / 100) * around
  const [from, to] = percent >= 90 ? ['#f08a80', '#d9534a'] : percent >= 75 || isShort ? ['#edb95e', '#d08a20'] : ['#86bdf7', '#4a8fe0']
  const arc =
    filled > 0
      ? `<circle cx="32" cy="32" r="${r}" fill="none" stroke="url(#g)" stroke-width="7" stroke-linecap="round" stroke-dasharray="${filled.toFixed(1)} ${around.toFixed(1)}" transform="rotate(-90 32 32)"/>`
      : ''
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="56" height="56" viewBox="0 0 64 64">' +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>` +
    `<circle cx="32" cy="32" r="${r}" fill="none" stroke="#808080" stroke-opacity=".28" stroke-width="7"/>${arc}</svg>`
  )
}

// What makes up a figure, as a ring in the table's colors. The parts are whole percents.
function pieSvg(parts: { color: string; percent: number }[]): string {
  const r = 24
  const around = 2 * Math.PI * r
  let from = 0
  const arcs = parts.map(({ color, percent }) => {
    const length = (percent / 100) * around
    const arc = `<circle cx="32" cy="32" r="${r}" fill="none" stroke="${color}" stroke-width="14" stroke-dasharray="${length.toFixed(2)} ${(around - length).toFixed(2)}" stroke-dashoffset="${(-from).toFixed(2)}" transform="rotate(-90 32 32)"/>`
    from += length
    return percent > 0 ? arc : ''
  })
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="88" height="88" viewBox="0 0 64 64">' +
    `<circle cx="32" cy="32" r="${r}" fill="none" stroke="#808080" stroke-opacity=".28" stroke-width="14"/>${arcs.join('')}</svg>`
  )
}

function duration(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000))
  const h = Math.floor(minutes / 60)
  if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h`
  return h > 0 ? `${h}h ${minutes % 60}m` : `${minutes}m`
}

// \s, not a space: newer runtimes put a narrow no-break space before AM and PM.
const clockTime = (at: Date) =>
  at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(':00', '').replace(/\s/g, '').toLowerCase()

function resetText(iso: string, now: number): string {
  const at = new Date(iso)
  const ms = at.getTime() - now
  if (Number.isNaN(ms)) return ''
  if (ms <= 0) return 'Resetting now'
  const time = clockTime(at)
  const sameDay = at.toDateString() === new Date(now).toDateString()
  const when = sameDay ? time : `${at.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}, ${time}`
  return `Resets ${when} · in ${duration(ms)}`
}

// When a limit that is told by the hours left, not by its day, resets.
function untilReset(l: Limit, now: number): number | undefined {
  const at = l.resetsAt ? new Date(l.resetsAt).getTime() : NaN
  return at > now && at - now < 24 * HOUR ? at : undefined
}

// The reset as it fits under a bar: how long while that is hours, else the day.
function shortReset(iso: string, now: number, isToSecond = false): string {
  const at = new Date(iso)
  const ms = at.getTime() - now
  if (Number.isNaN(ms)) return ''
  if (ms <= 0) return 'Resetting now'
  if (ms < 24 * HOUR && isToSecond) {
    const s = Math.floor(ms / 1000)
    return `Resets in ${s < 60 ? `${s}s` : `${duration(ms)} ${String(s % 60).padStart(2, '0')}s`}`
  }
  if (ms < 24 * HOUR) return `Resets in ${ms < 60_000 ? '<1m' : duration(ms)}`
  return `Resets ${at.toLocaleDateString('en-US', { weekday: 'short' })} ${clockTime(at)}`
}

// Where a limit is heading if the rest of its window goes as it has so far, in a few words
// that fit one line. Nothing is said of the first tenth of a window, which is too little to
// go by, and one that would last until about its reset is not called short.
function pace(l: Limit, now: number): { text: string; isShort: boolean } | undefined {
  const length = l.kind === 'five_hour' ? 5 * HOUR : l.kind.startsWith('seven_day') ? 7 * 24 * HOUR : 0
  const left = l.resetsAt ? new Date(l.resetsAt).getTime() - now : NaN
  const gone = length - left
  if (!(left > 0 && gone >= length / 10) || l.percentUsed <= 0 || l.percentUsed >= 100) return undefined
  const lasts = ((100 - l.percentUsed) / l.percentUsed) * gone
  if (lasts > left - length / 20) return { text: `~${Math.min(100, Math.round((l.percentUsed / gone) * length))}% by reset`, isShort: false }
  // It is a guess, so it moves in steps.
  const step = lasts > HOUR ? HOUR / 6 : HOUR / 12
  return { text: `Lasts ~${duration(Math.max(step, Math.round(lasts / step) * step)).replace(' 0m', '')}`, isShort: true }
}

// "claude-opus-5-5" as Claude's own model picker writes it.
function modelName(id: string): string {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?:\[.*\])?$/.exec(id)
  if (!m) return id.replace(/^claude-/, '')
  return `${m[1]![0]!.toUpperCase()}${m[1]!.slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}`
}

const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

// The model a weekly limit is for alone. Claude Code gives mods no such limit yet; one it
// comes to give is named as Claude names it.
function limitedModel(kind: string): string | undefined {
  const model = /^seven_day_(fable|opus|sonnet|haiku)$/.exec(kind)?.[1]
  return model && `${model[0]!.toUpperCase()}${model.slice(1)}`
}

// The same titles Claude's /usage screen uses.
function limitTitle(kind: string): string {
  if (kind === 'five_hour') return 'Current session'
  if (kind === 'seven_day') return 'Current week (all models)'
  if (kind === 'spend_limit') return 'Monthly spend limit'
  const model = limitedModel(kind)
  if (model) return `Current week (${model})`
  return kind.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase())
}

// As it fits beside a bar in the short view.
function shortTitle(kind: string): string {
  if (kind === 'five_hour') return 'Session'
  if (kind === 'seven_day') return 'Week'
  if (kind === 'spend_limit') return 'Spend'
  return limitedModel(kind) ?? limitTitle(kind).slice(0, 8)
}

const toLimits = (rateLimits: Limit[]): Limit[] =>
  rateLimits.map(r => ({ kind: r.kind, percentUsed: r.percentUsed, resetsAt: r.resetsAt }))

// Credits pay for usage only while a plan limit is used up; then the session's
// cost, at API rates, is what they are charged. A reading past its reset is stale.
const isUsedUp = (limits: Limit[], now: number) =>
  limits.some(
    l =>
      (l.kind === 'five_hour' || l.kind === 'seven_day') &&
      l.percentUsed >= 100 &&
      !(l.resetsAt && new Date(l.resetsAt).getTime() <= now),
  )

// A prompt that repeats stops short of a limit, so that it never runs on into credits.
const REPEAT_LIMIT = 95
const LIMIT_NAMES: Record<string, string> = { five_hour: 'session limit', seven_day: 'weekly limit', spend_limit: 'monthly spend limit' }
async function nearLimit($: EngineInterface): Promise<string | undefined> {
  const now = await $.clock.now()
  const near = toLimits((await $.session.usage()).rateLimits).find(l => l.percentUsed >= REPEAT_LIMIT && !(l.resetsAt && new Date(l.resetsAt).getTime() <= now))
  return near && `your ${LIMIT_NAMES[near.kind] ?? 'plan limit'} is ${Math.floor(near.percentUsed)}% used`
}

const creditsLeft = (c: Credits) => Math.max(0, c.balanceUsd - c.spentUsd)

// "12.78", "$12.78" or "$1,234.50"; undefined for anything else, "12,78" included,
// so a mistyped balance is never saved as some other amount.
function parseBalance(text: string): number | undefined {
  const m = /^\$?\s*(\d+|\d{1,3}(?:,\d{3})+)(\.\d{1,2})?$/.exec(text.trim())
  return m ? Number(`${m[1]!.replace(/,/g, '')}${m[2] ?? ''}`) : undefined
}

// Prompts the person did not write: notifications, schedules, other sessions, other mods.
const NOT_THE_PERSON: ReadonlySet<PromptOrigin['kind']> = new Set([
  'task-notification',
  'scheduled-trigger',
  'peer',
  'peer-send-message',
  'projects-relay',
  'coordinator',
  'observer',
  'observer-activity',
  'auto-continuation',
  'plugin',
])

// Counting must never get in the way of the session: a failure is logged and the
// next event catches up.
async function quietly($: EngineInterface, work: () => Promise<unknown>) {
  try {
    await work()
  } catch (error) {
    try {
      $.ui.log(`info-plus: ${error instanceof Error ? error.message : String(error)}`)
    } catch {}
  }
}

// Changes one stored value. Open sessions share the store and one session's hooks can
// overlap, so the write lands only on the version it was worked out from, else it is
// worked out again. Answering `old` itself writes nothing.
async function change<T>($: EngineInterface, key: string, next: (old: T | undefined) => T | Promise<T>): Promise<T> {
  for (let tries = 0; tries < 25; tries++) {
    const { value, version } = await $.store.get(key, { isVersioned: true })
    const old = value as T | undefined
    const wanted = await next(old)
    if (wanted === old) return wanted
    const { isSet } = await $.store.set(key, wanted, { ifVersion: version })
    if (isSet) return wanted
  }
  throw new Error(`could not save ${key}: other sessions kept writing it`)
}

// The mod was called usage-panel until 0.4.0 and usage-dial until 0.6.0. What it saved under
// the old name is taken over once: the totals are marked when they are in, so that a try that
// fails is made again at the next start, on top of what was counted since.
async function bringOver($: EngineInterface) {
  const mine = (await $.store.get(STORE_KEY)) as Lifetime | undefined
  if (mine?.isMoved) return
  const old = await oldStore($, mine)
  if (!old) return
  for (const key of [CREDITS_KEY, COUNTS_KEY, DETAILS_KEY, LOOKS_KEY]) {
    const kept = old[key]
    if (kept !== undefined) await change<unknown>($, key, mine => mine ?? kept)
  }
  await change<Lifetime>($, STORE_KEY, mine => (mine?.isMoved ? mine : plusLifetime(old[STORE_KEY] as Lifetime, mine)))
}

// Under each name the mod had, the newest first, from the marketplaces it was installed from.
const OLD_NAMES = [/^usage-dial_usage-dial-\w+\.json$/, /^usage-dial_claude-usage-panel-\w+\.json$/, /^usage-panel_claude-usage-panel-\w+\.json$/]

// One that began at the same moment is this copy's own, brought here by Claude Code itself.
async function oldStore($: EngineInterface, mine: Lifetime | undefined): Promise<Record<string, unknown> | undefined> {
  return (await savedAs($, OLD_NAMES)).find(saved => {
    const totals = saved[STORE_KEY] as Lifetime | undefined
    return typeof totals?.costUsd === 'number' && totals.since !== mine?.since
  })
}

// The old totals with what was counted since, if anything was.
function plusLifetime(old: Lifetime, mine: Lifetime | undefined): Lifetime {
  if (!mine) return { ...old, isMoved: true }
  const sessionCosts = { ...old.sessionCosts }
  for (const [id, cost] of Object.entries(mine.sessionCosts ?? {})) sessionCosts[id] = Math.max(cost, sessionCosts[id] ?? 0)
  const inBoth = Object.keys(mine.sessionCosts ?? {}).filter(id => old.sessionCosts?.[id] !== undefined).length
  return {
    ...plusTokens(old, mine),
    code: plusCode(old.code, mine.code),
    messages: old.messages + mine.messages,
    replies: old.replies + mine.replies,
    sessions: old.sessions + mine.sessions - inBoth,
    sessionCosts,
    costUsd: Object.values(sessionCosts).reduce((a, b) => a + b, 0),
    costSince: old.costSince ?? mine.costSince,
    isMoved: true,
  }
}

// The first run's totals, seeded from baseline.json.
async function firstTotals($: EngineInterface): Promise<Lifetime> {
  let seed: Record<string, unknown> = {}
  try {
    seed = JSON.parse(await $.fs.read(`${$.plugin.root}/baseline.json`)) ?? {}
  } catch {}
  const seeded = (key: string) => {
    const n = Number(seed[key])
    return Number.isFinite(n) && n > 0 ? n : 0
  }
  return {
    input: seeded('input'),
    output: seeded('output'),
    cacheRead: seeded('cacheRead'),
    cacheWrite: seeded('cacheWrite'),
    messages: seeded('messages'),
    replies: seeded('replies'),
    sessions: seeded('sessions'),
    costUsd: 0,
    since: new Date(await $.clock.now()).toISOString(),
  }
}

async function changeLifetime($: EngineInterface, next: (old: Lifetime) => Lifetime | Promise<Lifetime>) {
  const saved = await change<Lifetime>($, STORE_KEY, async old => next(old ?? (await firstTotals($))))
  await update($, lifetime, () => saved)
}

// Adds to this session's counts and to the all-time totals. The session's own come
// first, in memory, so the pane stays right even where the store cannot be written.
// `loop` is whose turn has ended: its running figures give way to the turn's own total.
async function count($: EngineInterface, add: Partial<Tokens> & { messages?: number; replies?: number; code?: Code }, last: Partial<SessionCounts> = {}, loop?: string) {
  const plus = <T extends Tokens & { messages: number; replies: number; code?: Code }>(to: T): T => ({
    ...plusTokens(to, add),
    code: plusCode(to.code, add.code),
    messages: to.messages + (add.messages ?? 0),
    replies: to.replies + (add.replies ?? 0),
  })
  const { sessionId, costBefore } = await update($, live, l => {
    const { [loop ?? '']: _ended, ...running } = l.running ?? {}
    return { ...plus(l), ...last, running }
  })
  await change<Record<string, SessionCounts>>($, COUNTS_KEY, (all = {}) => {
    const { [sessionId]: mine = NO_COUNTS, ...others } = all
    return Object.fromEntries([...Object.entries(others), [sessionId, { ...plus(mine), ...last, costBefore }] as const].slice(-KEPT_SESSIONS))
  })
  await changeLifetime($, plus)
}

// The all-time cost is the sum of each session's own total, as /cost reports it, so
// reloads, resumes and missed measurements cannot lose or double-count any of it.
// A session is counted when its cost is first noted.
async function recordCost($: EngineInterface, id: string, cost: number, limits: Limit[]) {
  let spent = 0
  const now = await $.clock.now()
  await changeLifetime($, old => {
    const before = old.sessionCosts?.[id]
    // Totals counted before v0.2.1 were increments that cannot be split by session; they restart here.
    spent = before === undefined ? 0 : cost - before
    if (before !== undefined && spent <= 0) return old
    const sessionCosts = { ...old.sessionCosts, [id]: cost }
    return {
      ...old,
      sessions: old.sessions + (before === undefined ? 1 : 0),
      sessionCosts,
      costUsd: Object.values(sessionCosts).reduce((a, b) => a + b, 0),
      costSince: old.sessionCosts ? old.costSince : new Date(now).toISOString(),
    }
  })
  if (spent > 0 && isUsedUp(limits, now)) {
    await change<Credits | undefined>($, CREDITS_KEY, old => old && { ...old, spentUsd: old.spentUsd + spent })
  }
  await loadCredits($)
}

async function loadCredits($: EngineInterface): Promise<Credits | null> {
  const saved = ((await $.store.get(CREDITS_KEY)) as Credits | undefined) ?? null
  await update($, credits, () => saved)
  return saved
}

// Points the pane at the session that is open now, picking up its counts where they
// were left. Just after a /clear or a resume a read can still answer the session
// before, so nothing is carried over from a value with another session's id.
// The window Claude Code compacts in. It can be set smaller than the model's own, and then a
// context is full long before the model's window is. `of` is the model's window it was told for.
let compacting: { of: number; size: number; at?: number | null } | undefined
let compactingAt = -Infinity
const COMPACTING_AGE = 10_000

// How full the context is, against the window it is compacted in. That is asked for now and
// then, as nothing tells of a change made in the settings; with `isNew` it is asked for now.
async function contextOf($: EngineInterface, { tokens, window, percent }: SessionUsage['context'], isNew = false) {
  const now = await $.clock.now()
  if (isNew || compacting?.of !== window || now - compactingAt >= COMPACTING_AGE) {
    compactingAt = now
    let told: SessionUsage['context']['breakdown']
    try {
      told = (await $.session.usage({ breakdown: 'summary' })).context.breakdown
    } catch {
      // The model's own window will do.
    }
    compacting = { of: window, size: told?.rawMaxTokens || window, at: told && (told.isAutoCompactEnabled ? told.autoCompactThreshold : null) }
  }
  const { size, at } = compacting
  return {
    contextTokens: tokens,
    contextWindow: size,
    contextPercent: tokens === undefined || size === window ? percent : Math.min(100, Math.round((tokens / size) * 100)),
    compactsAt: at,
  }
}

const compactsText = ({ compactsAt }: Live): string => (compactsAt === undefined ? '' : compactsAt === null ? 'Auto-compact is off' : `Compacts at ${short(compactsAt)}`)
const isNearCompact = ({ contextTokens = 0, compactsAt }: Live): boolean => typeof compactsAt === 'number' && contextTokens >= compactsAt * 0.9

async function openSession($: EngineInterface) {
  touchProject(true)
  await quietly($, () => bringOver($))
  const id = await $.session.id()
  const usage = await $.session.usage()
  const kept = (await $.store.get(COUNTS_KEY)) as Record<string, SessionCounts> | undefined
  const limits = toLimits(usage.rateLimits)
  const costUsd = usage.cost?.usd ?? 0
  const isDetailed = (await $.store.get(DETAILS_KEY)) === true
  // A countdown that failed is tried again when the mod is loaded anew.
  await update($, view, v => ({ ...v, isDetailed, countdown: v.countdown === 'failed' ? undefined : v.countdown }))
  const saved = (await $.store.get(LOOKS_KEY)) as Looks | undefined
  await update($, looks, () => saved ?? {})
  await quietly($, () => recordCost($, id, costUsd, limits))
  const context = await contextOf($, usage.context, true)
  // Last, since it is what tells `sync` that everything else is in.
  await update($, live, (l): Live => ({
    ...NO_COUNTS,
    // The same session is opened again by a reload, or by two events at once: then the
    // counts in memory are the newer ones.
    ...(l.sessionId === id ? l : (kept?.[id] ?? { costBefore: costUsd })),
    sessionId: id,
    startedAt: usage.startedAt,
    ...context,
    costUsd,
    limits,
  }))
  await show($, 'person')
}

// Claude Code empties $.state at a /clear or a resume and starts no new session.start,
// so every event first checks that the figures are for the session it belongs to.
// Answers whether they were not, and it has just read them anew.
async function sync($: EngineInterface): Promise<boolean> {
  if ((await read($, live)).sessionId === (await $.session.id())) return false
  await openSession($)
  return true
}

// Takes in the engine's own figures: the context, the limits and the cost.
async function measure($: EngineInterface, usage: Pick<SessionUsage, 'context' | 'rateLimits' | 'cost'>, isNew = false) {
  // The figures at hand may be the ones of the session before.
  if (await sync($)) return
  const limits = toLimits(usage.rateLimits)
  const figures = { ...(await contextOf($, usage.context, isNew)), limits }
  const old = await read($, live)
  const costUsd = usage.cost?.usd ?? old.costUsd
  const isSame = JSON.stringify({ ...figures, costUsd }) === JSON.stringify({ ...Object.fromEntries(Object.keys(figures).map(k => [k, old[k as keyof Live]])), costUsd: old.costUsd })
  if (!isSame) await update($, live, l => ({ ...l, ...figures, costUsd }))
  if (usage.cost) await recordCost($, old.sessionId, costUsd, limits)
}

// Whether the pane was in sight at the last look.
let isPaneSeen = false

// When a key was last typed in the field for the balance, when the widgets were last
// customized, and when the pane was last scrolled.
let typedAt = -Infinity
let customizedAt = -Infinity
let scrolledAt = -Infinity

// Hands the pane the figures as they are now, where that changes anything it says, as the
// app then draws the whole pane again. What the person did shows at once; else nothing moves
// while they type, customize or scroll.
async function show($: EngineInterface, cause: 'person' | 'figures') {
  const now = await $.clock.now()
  const { isCustomizing, countdown } = await read($, view)
  if (cause !== 'person' && (now - typedAt < 10_000 || now - scrolledAt < 2000 || isCustomizing)) return
  const next: Shown = { live: await read($, live), lifetime: await read($, lifetime), credits: await read($, credits), project: await getProject($), now }
  // Times are told to the minute, and countdowns to the second run by themselves. Where they
  // cannot, the pane is drawn each second for them.
  const isOpen = isPaneSeen || (await getPlace($)).line === 'usage'
  const step = countdown === 'failed' && isOpen && next.live.limits.some(l => untilReset(l, now)) ? 1000 : 60_000
  const says = (it: Shown | null) =>
    it && JSON.stringify({ ...it, now: Math.floor(it.now / step) }, (_, value) => (typeof value === 'number' ? Math.round(value * 100) / 100 : value))
  if (says(next) === says(await read($, shown))) return
  await update($, shown, () => next)
}

// Once a second while someone can see the pane, and once a minute to be safe where a
// surface does not say that it shows it.
async function tick($: EngineInterface, isMinute: boolean) {
  isPaneSeen = await isPaneShown($)
  const isSeen = isMinute || isPaneSeen || (await hasLine($))
  // Customizing that was left open ends by itself, as the figures stand still meanwhile.
  if ((await read($, view)).isCustomizing && (await $.clock.now()) - customizedAt > 120_000) await update($, view, v => ({ ...v, isCustomizing: false }))
  if (!isSeen) return
  // Not waited for: a large project can take git a while.
  void quietly($, () => countProject($))
  await measure($, await $.session.usage())
  await show($, 'figures')
}

// Turns a place to one of the pages, or folds the line above the message box up again.
async function turn($: EngineInterface, isLine: boolean, page: Page | null) {
  await update($, view, v => ({ ...v, isCustomizing: false, isEditing: false, problem: undefined }))
  await setPlace($, isLine ? { line: page } : { pane: page ?? 'usage' })
  await show($, 'person')
}

let versionText = ''

async function version($: EngineInterface): Promise<string> {
  try {
    return String(JSON.parse(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`)).version)
  } catch {
    return 'version unknown'
  }
}

// "+120 −8 (TypeScript 100, Python 20)"
function codeText(code: Code = {}): string {
  const { added, removed } = linesOf(code)
  if (added + removed === 0) return '0'
  const names = Object.entries(code).sort((a, b) => b[1].added - a[1].added).slice(0, 4)
  return `+${short(added)} −${short(removed)} (${names.map(([name, n]) => `${name} ${short(n.added)}`).join(', ')})`
}

// "11,431 lines in 25 files, mostly TypeScript"
const projectText = ({ lines, files, language }: Project): string =>
  `${lines.toLocaleString('en-US')} ${lines === 1 ? 'line' : 'lines'} ${inFiles({ files, language })}`
const inFiles = ({ files, language }: Pick<Project, 'files' | 'language'>): string => `in ${files.toLocaleString('en-US')} ${files === 1 ? 'file' : 'files'}, mostly ${language}`

// The pane's main figures as plain lines, for /info where no pane can be drawn.
async function summary($: EngineInterface): Promise<string> {
  if ((await getProject($)) === null) await countProject($)
  const project = await getProject($)
  const kept = await read($, live)
  const s = soFar(kept, kept)
  const life = soFar(await read($, lifetime), kept)
  const wallet = await read($, credits)
  const now = await $.clock.now()
  const lines = [
    s.contextPercent === undefined
      ? 'Context window: waiting for the first reply'
      : [`Context window: ${s.contextPercent}% (${short(s.contextTokens ?? 0)} of ${short(s.contextWindow)} tokens)`, compactsText(s).replace(/^./, first => first.toLowerCase())].filter(Boolean).join(' · '),
    ...s.limits.map(l => [`${limitTitle(l.kind)}: ${l.percentUsed}% used`, l.resetsAt && resetText(l.resetsAt, now)].filter(Boolean).join(' · ')),
  ]
  if (wallet) lines.push(`Usage credits (est.): ${usd(creditsLeft(wallet))}`)
  lines.push(
    `Cost (est.): ${usd(s.costUsd)} this session · ${usd(life.costUsd)} all time`,
    `Tokens: ${short(total(s))} this session · ${short(total(life))} all time`,
    `Lines of code: ${codeText(s.code)} this session · ${codeText(life.code)} all time`,
    ...(project ? [`Whole project: ${projectText(project)}`] : []),
    `Messages: ${s.messages} · Replies: ${s.replies} · Sessions: ${short(life.sessions)}`,
  )
  if (s.model !== '') lines.push(`Model: ${modelName(s.model)}`)
  return lines.join('\n')
}

// False where the text is no balance; nothing is saved then.
async function setBalance($: EngineInterface, text: string): Promise<boolean> {
  const balanceUsd = parseBalance(text)
  if (balanceUsd === undefined) return false
  const next: Credits = { balanceUsd, setAt: new Date(await $.clock.now()).toISOString(), spentUsd: 0 }
  await $.store.set(CREDITS_KEY, next)
  await update($, credits, () => next)
  await update($, view, v => ({ ...v, isEditing: false, problem: undefined }))
  typedAt = -Infinity
  await show($, 'person')
  return true
}

// The pane, or what stands for it above the message box, at the page that is open there.
async function draw($: EngineInterface, e: Site) {
  const isLine = e.component !== 'Pane'
  const { line, pane } = await getPlace($)
  // First on the page and not around it: the desktop app leaves out what is nested too deep.
  const isRunning = isLine ? await running($) : undefined
  const repeat = e.component === 'Pane' || isRunning === undefined ? undefined : drawRepeat($, e, isRunning)
  if ((isLine ? line : pane) !== 'prompts' || (e.component === 'Pane' && e.props.placement === 'widget')) return drawUsage($, e, line !== null, repeat, isRunning)
  // Nothing of the figures is read here, so that none that moves has a form drawn anew.
  const { Box, apart } = look($, e)
  const { rows, right } = await drawPrompts($, e)
  return (
    <Box flexDirection="column" paddingX={1} paddingY={isLine ? 0.5 : 0} rowGap={apart}>
      {repeat}
      {header($, e, 'prompts', page => (page === 'prompts' ? backToList($) : turn($, isLine, page)), { right })}
      {rows}
    </Box>
  )
}

// What is there of these, one under the other. They hold buttons, which an app draws taller
// than a line of text: with less than a whole line between them they stand on each other.
function stacked($: EngineInterface, e: RenderInput<'AbovePrompt'>, rows: (RenderElement | undefined)[]): RenderElement | undefined {
  const there = rows.filter(row => row !== undefined)
  if (there.length < 2) return there[0]
  const { Box } = $.ui.resolve(e)
  return (
    <Box flexDirection="column" rowGap={e.surface === 'terminal' ? 0 : 1} width="100%">
      {there}
    </Box>
  )
}

// What the line tells, from all of it down to the two pages' names.
type LinePlan = { gauges: 'all' | 'limits' | 'fullest' | 'none'; hasNotes?: boolean; hasCost?: boolean; isRounded?: boolean; hasRings?: boolean; isTight?: boolean; isBrief?: boolean; isTiny?: boolean }
const LINE_PLANS: LinePlan[] = [
  { gauges: 'all', hasNotes: true, hasCost: true, hasRings: true },
  { gauges: 'all', hasNotes: true, hasCost: true, isRounded: true, hasRings: true },
  { gauges: 'all', hasNotes: true, hasCost: true },
  { gauges: 'all', hasNotes: true, hasCost: true, isRounded: true },
  { gauges: 'all', hasCost: true, hasRings: true },
  { gauges: 'all', hasCost: true },
  { gauges: 'all', hasRings: true },
  { gauges: 'all' },
  { gauges: 'all', isTight: true },
  { gauges: 'all', isTight: true, isBrief: true },
  { gauges: 'limits', isTight: true },
  { gauges: 'fullest', isTight: true },
  { gauges: 'none', isTight: true },
  { gauges: 'none', isTight: true, isBrief: true, isTiny: true },
]

// About how many of the app's columns a button takes: its words, and the room it puts around them.
const buttonWidth = (label: string): number => label.length * 1.05 + 1.7

const SUMMARIZING = 'Summarizing…'

async function drawUsage($: EngineInterface, e: Site, isOpen: boolean, repeat?: RenderElement, repeating?: Running) {
  const { Box, Text, Button, Input, Link, heading, caption, isTerminal, isWide, abreast, width, apart, flush } = look($, e)
  const seat = e.component === 'Pane' ? e.props.placement : 'line'
  const Svg = e.surface === 'terminal' ? undefined : $.ui.resolve(e).Svg
  const Client = e.surface === 'terminal' || e.surface === 'desktop' ? $.ui.resolve(e).Client : undefined
  const { isDetailed, isEditing, isCustomizing, problem, countdown } = await read($, view)
  const set = await read($, looks)
  const figures = await read($, shown)
  const kept = figures?.live ?? NOTHING_YET
  const s = soFar(kept, kept)
  const life = soFar(figures?.lifetime ?? NO_TOTALS, kept)
  const wallet = figures?.credits ?? null
  const project = figures?.project ?? null
  const now = figures?.now ?? 0

  const row = (label: string, value: string) => (
    <Box flexDirection="row" justifyContent="space-between" gap={1}>
      <Text dimColor>{label}</Text>
      <Text tabular>{value}</Text>
    </Box>
  )
  const bar = (percent: number, size?: Required<Look>['size']) => {
    const filled = Math.round(Math.max(0, Math.min(100, percent)))
    const { height, track, fill } = barStyle(percent, isTerminal, size)
    return (
      <Box flexGrow={1} height={height} backgroundColor={track}>
        {filled > 0 && <Box width={`${filled}%`} height={height} backgroundColor={fill} />}
      </Box>
    )
  }
  const usedUp = isUsedUp(s.limits, now) && (
    <Text color="warning">{wallet ? '● Paying from usage credits now' : '● Plan limit used up'}</Text>
  )

  const until = (l: Limit) => {
    const ms = l.resetsAt ? new Date(l.resetsAt).getTime() - now : NaN
    return ms > 0 ? duration(ms) : ''
  }
  const gauges = [
    { id: 'context', name: 'Context', percent: s.contextPercent, note: '', isShort: isNearCompact(s) },
    ...s.limits.map(l => ({ id: l.kind, name: shortTitle(l.kind), percent: l.percentUsed as number | undefined, note: until(l), isShort: pace(l, now)?.isShort === true })),
  ]

  // A new chat that carries on from this one: quiet until the chat is long, then green. The dot
  // stands beside the button, where every surface draws it in its color; an app leaves room
  // around the button's words by itself.
  const isMoving = (await getHandoff($)) !== null
  const hasChat = isMoving || s.contextTokens !== undefined
  const isLong = isLongChat(s.messages)
  const newChat = hasChat && (
    <Box flexDirection="row" alignItems="center" columnGap={isMoving || isTerminal ? 1 : 0} flexShrink={0} key="new-chat">
      {isMoving ? caption(SUMMARIZING) : isLong && <Text color="success">●</Text>}
      {isMoving ? (
        <Button key="handoff-cancel" label="Cancel" plain onPress={() => cancelHandoff($)} />
      ) : (
        <Button
          key="handoff"
          label="New chat"
          plain
          dimColor={!isLong}
          onPress={async () => {
            const problem = await startHandoff($)
            if (problem !== undefined) $.ui.toast(problem)
          }}
        >
          {isLong ? (
            <Text color="success" weight="semibold">
              New chat
            </Text>
          ) : (
            'New chat'
          )}
        </Button>
      )}
    </Box>
  )

  // One quiet line, as the app's own notes about a conversation are. A prompt that repeats is
  // told in it too: a row that comes and goes would move everything around it.
  if (e.component !== 'Pane' && !isOpen) {
    const { bodyColumns } = e.props
    const pinned = await drawPinned($, e)
    // The cents of a hundred dollars and more go before the time a limit resets does.
    const amount = (n: number, { isRounded }: LinePlan) => (isRounded && n >= 100 ? `$${Math.round(n)}` : usd(n))
    const cost = (one: LinePlan) => (isUsedUp(s.limits, now) && wallet ? `${amount(creditsLeft(wallet), one)} credits left` : amount(s.costUsd, one))
    // How far it is always shows; its name is what gives way.
    const nameRoom = ({ isTight, isTiny }: LinePlan) => (isTiny ? 0 : isTight ? 14 : 24)
    const far = ({ isBrief }: LinePlan) => (repeating === undefined ? '' : isBrief ? repeating.short : repeating.isHeld ? repeating.next : repeating.run)
    const usageName = ({ isTight }: LinePlan) => (isTight ? 'Usage' : PAGE_NAMES.usage)
    const [fullest] = gauges.filter(({ id }) => id !== 'context').sort((a, b) => (b.percent ?? 0) - (a.percent ?? 0))
    const told = ({ gauges: some, hasNotes }: LinePlan) =>
      gauges
        .filter(({ id }) => some === 'all' || (some === 'limits' && id !== 'context') || (some === 'fullest' && id === fullest?.id))
        .map(gauge => ({ ...gauge, text: [`${gauge.name} ${gauge.percent === undefined ? '–' : `${gauge.percent}%`}`, hasNotes && (gauge.id !== 'seven_day' || gauge.isShort) ? gauge.note : ''].filter(Boolean).join(' · ') }))
    // With the space after it, as it stands right beside the two pages' names.
    const chatWidth = !hasChat ? 0 : isMoving ? SUMMARIZING.length + 2 + buttonWidth('Cancel') : (isLong ? 1 : 0) + buttonWidth('New chat') + 1
    // What does not fit is left out from the least needed on, never wrapped or cut.
    const plan =
      LINE_PLANS.find(one => {
        const parts = [
          ...told(one).map(({ text }) => text.length + (one.hasRings ? 3.2 : 0)),
          ...(one.hasCost ? [cost(one).length] : []),
          ...(repeating ? [shorten(repeating.name, nameRoom(one)).length + far(one).length + 4, buttonWidth(one.isTight ? 'Stop' : 'Stop repeating')] : []),
          (one.isTiny ? 0 : chatWidth) + buttonWidth(usageName(one)) + 1 + buttonWidth(PAGE_NAMES.prompts),
        ]
        return parts.reduce((sum, width) => sum + width + 2.3, 2) <= bodyColumns
      }) ?? LINE_PLANS.at(-1)!
    const open = (page: Page, name: string) => (
      <Button key={`open-${page}`} plain dimColor onPress={() => turn($, true, page)}>
        {name}
      </Button>
    )
    const line = (
      <Box flexDirection="row" alignItems="center" columnGap={plan.isTiny ? 1 : 2} paddingX={1} width="100%" key="line">
        {repeating && (
          <Box flexDirection="row" alignItems="center" columnGap={1} flexShrink={0} key="repeat">
            <Text color="suggestion">↻</Text>
            {!plan.isTiny && caption(shorten(repeating.name, nameRoom(plan)))}
            {caption(far(plan))}
          </Box>
        )}
        {repeating && (
          <Box flexShrink={0} key="stop">
            <Button key="repeat-stop" label="Stop repeating" onPress={repeating.stop}>
              {plan.isTight ? 'Stop' : 'Stop repeating'}
            </Button>
          </Box>
        )}
        {told(plan).map(({ id, percent, isShort, text }) => (
          <Box flexDirection="row" alignItems="center" columnGap={1} flexShrink={0} key={id}>
            {Svg && plan.hasRings && <Svg source={ringSvg(percent ?? 0, isShort)} alt="" width={14} height={14} />}
            {/* The circle's color says enough. The words take one only where there is no circle. */}
            {caption(text, !(Svg && plan.hasRings) && (isShort || (percent ?? 0) >= 90) ? 'warning' : undefined, 'truncate')}
          </Box>
        ))}
        <Box flexGrow={1} />
        {plan.hasCost && caption(cost(plan))}
        <Box flexDirection="row" alignItems="center" columnGap={1} flexShrink={0} marginRight={flush} key="open">
          {!plan.isTiny && newChat}
          {open('usage', usageName(plan))}
          {open('prompts', PAGE_NAMES.prompts)}
        </Box>
      </Box>
    )
    return stacked($, e, [pinned, line])
  }

  // Above the prompt, and as the desktop app's small widget, there is room for a few
  // rows: what is worth a glance, with the rest in /info's text.
  if (seat === 'inline' || seat === 'widget') {
    const { added, removed } = linesOf(s.code)
    // Circles side by side, unless every widget was turned into a bar.
    const isRound = Svg && gauges.some(({ id }) => lookOf(set, id).shape === 'ring')
    return (
      <Box flexDirection="column" paddingX={1} rowGap={isTerminal ? 0 : 0.5}>
        {isRound ? (
          <Box flexDirection="row" flexWrap="wrap" justifyContent="space-around" columnGap={2} rowGap={1} marginBottom={0.5}>
            {gauges.map(({ id, name, percent, note, isShort }) => (
              <Box flexDirection="column" alignItems="center" key={id}>
                <Svg source={ringSvg(percent ?? 0)} alt={percent === undefined ? `${name}: no reply yet` : `${name} ${percent}% used`} width={48} height={48} />
                <Text weight="semibold" tabular color={isShort ? 'warning' : undefined}>
                  {percent === undefined ? '–' : `${percent}%`}
                </Text>
                {caption(name)}
                {note !== '' && caption(note)}
              </Box>
            ))}
          </Box>
        ) : (
          gauges.map(({ id, name, percent, note }) => (
            <Box flexDirection="row" alignItems="center" gap={1} key={id}>
              <Box width={8}>
                <Text dimColor>{name}</Text>
              </Box>
              {bar(percent ?? 0)}
              <Text tabular>{percent === undefined ? 'no reply yet' : [`${percent}%`, note].filter(Boolean).join(' · ')}</Text>
            </Box>
          ))
        )}
        {usedUp}
        {isTerminal ? row('Cost (est.)', `${usd(s.costUsd)} · ${usd(life.costUsd)} all time`) : row('Cost (est.)', usd(s.costUsd))}
        {!isTerminal && row('All time', usd(life.costUsd))}
        {wallet && row('Credits (est.)', usd(creditsLeft(wallet)))}
        {!isTerminal && added + removed > 0 && row('Lines of code', `+${added} −${removed}`)}
      </Box>
    )
  }

  // A press changes what is drawn at once, then what is saved for the next session.
  const restyle = async (next: (old: Looks) => Looks) => {
    customizedAt = await $.clock.now()
    await update($, looks, next)
    await quietly($, () => change<Looks>($, LOOKS_KEY, old => next(old ?? {})))
  }
  const resize = (id: string, sizes: readonly Required<Look>['size'][], by: 1 | -1) =>
    restyle(old => {
      const look = lookOf(old, id)
      const at = Math.max(0, Math.min(sizes.length - 1, sizes.indexOf(look.size) + by))
      return { ...old, [id]: { ...look, size: sizes[at]! } }
    })
  const reshape = (id: string) =>
    restyle(old => {
      const look = lookOf(old, id)
      return { ...old, [id]: { ...look, shape: look.shape === 'ring' ? 'bar' : 'ring' } }
    })

  const customize = async (isOn: boolean) => {
    customizedAt = await $.clock.now()
    await update($, view, v => ({ ...v, isCustomizing: isOn }))
    if (!isOn) await show($, 'person')
  }
  // The controls of all widgets, in one place above them, where no change moves them.
  const controls = (id: string, name: string, { sizes = SIZES as readonly Required<Look>['size'][], hasShape = true } = {}) => {
    const { size, shape } = lookOf(set, id)
    return (
      <Box flexDirection="row" alignItems="center" gap={1} width={34} flexShrink={1} key={`look-${id}`}>
        <Box width={8} flexShrink={0}>
          <Text wrap="truncate">{name}</Text>
        </Box>
        <Button key={`smaller-${id}`} label="Smaller" dimColor={size === sizes[0]} onPress={() => resize(id, sizes, -1)}>
          −
        </Button>
        <Button key={`larger-${id}`} label="Larger" dimColor={size === sizes[sizes.length - 1]} onPress={() => resize(id, sizes, 1)}>
          +
        </Button>
        {Svg && hasShape && (
          <Button key={`shape-${id}`} onPress={() => reshape(id)}>
            {shape === 'ring' ? 'Bar' : 'Circle'}
          </Button>
        )}
        {!Svg && caption(size)}
      </Box>
    )
  }

  // How full something is: a bar under its name, or a ring beside it. Small leaves out
  // the captions, but not a warning.
  // The notes keep to one line each, so that none pushes what is below it up and down.
  const gauge = (id: string, title: string, percent: number, notes: { text: string; color?: string; until?: number }[]) => {
    const { size, shape } = lookOf(set, id)
    const value = `${percent}%`
    const said = notes.filter(note => note.text !== '')
    const color = size === 'small' ? said.find(note => note.color)?.color : undefined
    const words = (note: (typeof said)[number]) => caption(note.text, note.color, 'truncate')
    const shownNotes = (size === 'small' ? [] : said).map(note =>
      Client && note.until !== undefined && countdown !== 'failed' ? (
        <Box flexDirection="row" key="until">
          {countdown !== 'running' && words(note)}
          <Client key={`until-${id}`} module="./countdown.tsx" props={{ at: note.until, isQuiet: countdown !== 'running' }} />
        </Box>
      ) : (
        words(note)
      ),
    )
    // There is no room to say that a week is for all models; one for a single model says so.
    const name = title.replace(' (all models)', '')
    if (Svg && shape === 'ring') {
      const width = RING_WIDTH[size]
      return (
        <Box flexDirection="row" alignItems="center" gap={2} key={id}>
          <Svg source={ringSvg(percent)} alt={`${title} ${value} used`} width={width} height={width} />
          <Box flexDirection="column" flexGrow={1} flexShrink={1}>
            {size === 'small' ? heading(name, value, color) : <Text weight="semibold">{name}</Text>}
            {size !== 'small' && (
              <Text size="title" weight="semibold" tabular>
                {value}
              </Text>
            )}
            {shownNotes}
          </Box>
        </Box>
      )
    }
    return (
      <Box flexDirection="column" rowGap={isTerminal ? 0 : 0.5} key={id}>
        {heading(name, value, color)}
        {bar(percent, size)}
        {shownNotes.length > 0 && (
          <Box flexDirection="row" justifyContent="space-between" gap={1}>
            {shownNotes}
          </Box>
        )}
      </Box>
    )
  }

  const context = () => {
    if (s.contextPercent === undefined) {
      return (
        <Box flexDirection="column" key="context">
          {heading('Context window')}
          {caption('Waiting for the first reply.')}
        </Box>
      )
    }
    const used = `${short(s.contextTokens ?? 0)} of ${short(s.contextWindow)} tokens`
    const left = `${short(Math.max(0, s.contextWindow - (s.contextTokens ?? 0)))} left`
    const compacts = compactsText(s)
    return gauge('context', 'Context window', s.contextPercent, [{ text: isTerminal && compacts === '' ? `${used} · ${left}` : used }, { text: compacts, color: isNearCompact(s) ? 'warning' : undefined }])
  }

  const limit = (l: Limit) => {
    const going = pace(l, now)
    return gauge(l.kind, limitTitle(l.kind), l.percentUsed, [
      { text: l.resetsAt ? shortReset(l.resetsAt, now, countdown === 'failed') : '', until: untilReset(l, now) },
      { text: going?.text ?? '', color: going?.isShort ? 'warning' : undefined },
    ])
  }

  const edit = (isOpen: boolean) => update($, view, v => ({ ...v, isEditing: isOpen, problem: undefined }))
  const type = async (text: string) => {
    typedAt = text === '' ? -Infinity : await $.clock.now()
  }
  const save = async (text: string) => {
    let wrong: string | undefined
    try {
      if (!(await setBalance($, text))) wrong = 'Type an amount, such as 12.78.'
    } catch (error) {
      wrong = `Not saved: ${error instanceof Error ? error.message : String(error)}`
    }
    if (wrong) await update($, view, v => ({ ...v, problem: wrong }))
  }
  // The link opens Claude's own page with the figure; the field to type it in waits beneath.
  const field = (link: string) => (
    <Box flexDirection="column" rowGap={isTerminal ? 0 : 0.5}>
      <Text>
        <Link href={USAGE_PAGE}>{link}</Link>
      </Text>
      <Input key="balance" placeholder="12.78" submitLabel="save" onInput={text => type(text)} onSubmit={text => save(text)} />
      {caption(problem ?? 'Type your current balance, then Enter.', problem && 'error')}
    </Box>
  )
  const balance = () => (
    <Box flexDirection="column" rowGap={isTerminal ? 0 : 0.5} key="credits">
      {heading('Usage credits', wallet ? usd(creditsLeft(wallet)) : undefined)}
      {!wallet && field('Add balance ↗')}
      {wallet && caption(`Estimate · ${usd(wallet.spentUsd)} spent since ${day(wallet.setAt).replace(/,.*/, '')}`)}
      {wallet && isEditing && field('See your balance ↗')}
      {wallet && (
        <Box flexDirection="row">
          <Button key={isEditing ? 'cancel-balance' : 'edit-balance'} onPress={() => edit(!isEditing)}>
            {isEditing ? 'Cancel' : 'Update balance'}
          </Button>
        </Box>
      )}
    </Box>
  )

  const figure = (value: string, label: string) => (
    <Box flexDirection="column" width="50%">
      <Text size="title" weight="semibold" tabular>
        {value}
      </Text>
      {caption(label)}
    </Box>
  )

  // What makes up a figure: a bar in colors, and a table whose dots are the bar's key.
  // `ink` is the color in a drawing, which cannot use the theme's.
  type Row = { label: string; color: string; ink?: string; session: number; all: number }
  const line = (key: string, label: RenderChildren, session: RenderChildren, all: RenderChildren) => (
    <Box flexDirection="row" key={key}>
      <Box flexDirection="row" flexGrow={1} flexShrink={1} gap={1}>
        {label}
      </Box>
      {[session, all].map((value, i) => (
        <Box width={isTerminal ? 10 : 7} flexShrink={0} justifyContent="flex-end" key={`${key}-${i}`}>
          {value}
        </Box>
      ))}
    </Box>
  )
  const breakdown = (id: string, title: string, rows: Row[], sums: Omit<Row, 'color'>[], foot?: RenderChildren) => {
    const { size, shape } = lookOf(set, id)
    const isPie = Svg !== undefined && shape === 'ring'
    const { height, track } = barStyle(0, isTerminal, size)
    const widths = shares(rows.map(r => (rows.some(one => one.session > 0) ? r.session : r.all)))
    const number = (n: number, isSum = false) => (
      <Text weight={isSum ? 'semibold' : undefined} tabular>
        {short(n)}
      </Text>
    )
    return (
      <Box flexDirection="column" rowGap={isTerminal ? 0 : 0.5} key={id}>
        {line('title', <Text weight="semibold">{title}</Text>, caption('Session'), caption('All time'))}
        {Svg && isPie ? (
          <Box flexDirection="row" justifyContent="center" marginY={0.5} key="shares">
            <Svg
              source={pieSvg(rows.map((r, i) => ({ color: r.ink ?? r.color, percent: widths[i]! })))}
              alt={`${title}: ${rows.map((r, i) => `${r.label} ${widths[i]}%`).join(', ')}`}
              width={PIE_WIDTH[size]}
              height={PIE_WIDTH[size]}
            />
          </Box>
        ) : (
          <Box flexDirection="row" height={height} backgroundColor={track} marginBottom={isTerminal ? 0 : 0.5} key="shares">
            {rows.map((r, i) => widths[i]! > 0 && <Box key={r.label} width={`${widths[i]}%`} height={height} backgroundColor={r.color} />)}
          </Box>
        )}
        {(size === 'small' ? [] : rows).map(r =>
          line(
            `${r.label}-row`,
            [
              <Text color={isPie ? (r.ink ?? r.color) : r.color} key="dot">
                ●
              </Text>,
              <Text dimColor wrap="truncate" key="label">
                {r.label}
              </Text>,
            ],
            number(r.session),
            number(r.all),
          ),
        )}
        {sums.map(sum => line(`${sum.label}-sum`, <Text weight="semibold">{sum.label}</Text>, number(sum.session, true), number(sum.all, true)))}
        {foot}
      </Box>
    )
  }

  const tokens = () =>
    breakdown(
      'tokens',
      'Tokens',
      [
        { label: 'Input', color: 'success', ink: '#4fa866', session: s.input, all: life.input },
        { label: 'Output', color: 'claude', ink: '#d1704c', session: s.output, all: life.output },
        { label: 'Cache read', color: 'suggestion', ink: '#4a8fe0', session: s.cacheRead, all: life.cacheRead },
        { label: 'Cache write', color: 'merged', ink: '#9270dc', session: s.cacheWrite, all: life.cacheWrite },
      ],
      [{ label: 'Total', session: total(s), all: total(life) }],
    )

  // The languages most written, all time; past five, the rest go together.
  const code = () => {
    // All the code there is, next to what Claude wrote of it.
    const whole = project && (
      <Box flexDirection="column" marginTop={isTerminal ? 0 : 0.5} key="project">
        {heading('Whole project', project.lines.toLocaleString('en-US'))}
        {caption(inFiles(project))}
      </Box>
    )
    const names = Object.keys(life.code ?? {}).sort((a, b) => life.code![b]!.added - life.code![a]!.added)
    if (names.length === 0) {
      return (
        <Box flexDirection="column" key="code">
          {heading('Lines of code')}
          {caption('None written by Claude yet.')}
          {whole}
        </Box>
      )
    }
    const top = names.length > 6 ? names.slice(0, 5) : names
    const rest = names.slice(top.length)
    const added = (of: Code | undefined, which: string[]) => which.reduce((sum, name) => sum + (of?.[name]?.added ?? 0), 0)
    const rows: Row[] = top.map(name => ({ label: name, color: LANGUAGES[name]?.color ?? '#8c8c8c', session: added(s.code, [name]), all: added(life.code, [name]) }))
    if (rest.length > 0) rows.push({ label: 'Other', color: 'inactive', ink: '#8c8c8c', session: added(s.code, rest), all: added(life.code, rest) })
    return breakdown('code', 'Lines of code', rows, [
      { label: 'Added', session: linesOf(s.code).added, all: linesOf(life.code).added },
      { label: 'Removed', session: linesOf(s.code).removed, all: linesOf(life.code).removed },
    ], whole)
  }

  const costed = Object.keys(life.sessionCosts ?? {}).length
  const details = [
    s.model !== '' && row('Model', modelName(s.model)),
    s.startedAt > 0 && row('Started', `${duration(now - s.startedAt)} ago`),
    row('Your messages', `${s.messages} · ${short(life.messages)} all time`),
    row('Claude replies', `${s.replies} · ${short(life.replies)} all time`),
    row('Last reply', `${short(s.lastTurnTokens)} tokens`),
    row('Sessions', short(life.sessions)),
    s.costBefore !== undefined && s.replies > 0 && row('Cost per reply', usd(Math.max(0, s.costUsd - s.costBefore) / s.replies)),
    costed > 0 && row('Cost per session', usd(life.costUsd / costed)),
    life.costSince && row('Counting cost since', day(life.costSince)),
    versionText !== '' && row('Version', versionText),
  ].filter(Boolean)
  const table = (rows: RenderChildren[]) => (
    <Box flexDirection="column" rowGap={isTerminal ? 0 : 0.5} key="figures">
      {rows}
    </Box>
  )
  const toggleDetails = async () => {
    await update($, view, v => ({ ...v, isDetailed: !isDetailed }))
    await quietly($, () => $.store.set(DETAILS_KEY, !isDetailed))
  }

  const cost = () => {
    if (lookOf(set, 'cost').size === 'small') return heading('Cost', `${usd(s.costUsd)} · ${usd(life.costUsd)} all time`)
    return (
      <Box flexDirection="column" rowGap={isTerminal ? 0 : 0.5} key="cost">
        {heading('Cost')}
        <Box flexDirection="row">
          {figure(usd(s.costUsd), 'This session')}
          {figure(usd(life.costUsd), 'All time')}
        </Box>
        {caption('Estimate at API rates, not your bill.')}
      </Box>
    )
  }
  // The desktop app leaves out what is nested eight deep, as a table's figures once were, so
  // the pane itself is what holds the columns.
  const column = (key: string, children: RenderChildren) => (
    <Box flexDirection="column" rowGap={apart} width={width} flexGrow={1} flexShrink={1} marginBottom={apart} key={key}>
      {children}
    </Box>
  )
  const chat = newChat && (
    <Box flexDirection="row" alignItems="center" justifyContent="space-between" gap={1} marginRight={flush} key="chat">
      {caption(`${s.messages} ${s.messages === 1 ? 'message' : 'messages'}${isLong ? ': a new chat uses less' : ' in this chat'}`)}
      {newChat}
    </Box>
  )
  const limits = [
    context(),
    chat,
    usedUp,
    s.limits.length === 0 && (
      <Box flexDirection="column" key="no-limits">
        {heading('Plan usage')}
        {caption('No limit reading yet.')}
      </Box>
    ),
    ...s.limits.map(limit),
  ]
  const toggle = (
    <Button key="details" plain dimColor onPress={toggleDetails}>
      {isDetailed ? 'Hide details' : 'Show details'}
    </Button>
  )
  const top = header($, e, 'usage', page => turn($, e.component !== 'Pane', page), {
    left: isCustomizing
      ? [
          <Button key="done" variant="primary" onPress={() => customize(false)}>
            Done
          </Button>,
          <Button key="reset-looks" onPress={() => restyle(() => ({}))}>
            Reset all
          </Button>,
        ]
      : undefined,
    right: !isCustomizing && [
      isWide && toggle,
      <Button key="customize" plain dimColor onPress={() => customize(true)}>
        Customize
      </Button>,
    ],
    // As far from what follows as on the prompts page.
    below: isWide && !isTerminal && !isCustomizing ? 1 : 0,
  })
  const settings = isCustomizing && (
    <Box flexDirection="row" flexWrap="wrap" columnGap={4} rowGap={isTerminal ? 0 : 0.5} width={isWide ? '100%' : undefined} marginBottom={isWide ? apart : 0} key="looks">
      {controls('context', 'Context')}
      {s.limits.map(l => controls(l.kind, shortTitle(l.kind)))}
      {controls('cost', 'Cost', { sizes: ['small', 'medium'], hasShape: false })}
      {controls('tokens', 'Tokens')}
      {controls('code', 'Code')}
      {caption(Svg ? 'The figures stand still until you are done.' : 'The figures stand still until you are done. Circles are drawn in the apps only.')}
    </Box>
  )

  if (!isWide)
    return (
      <Box flexDirection="column" paddingX={1} paddingY={seat === 'line' ? 0.5 : 0} rowGap={apart}>
        {[
          repeat,
          top,
          settings,
          ...limits,
          balance(),
          cost(),
          tokens(),
          code(),
          <Box flexDirection="row" marginLeft={flush} key="toggle">
            {toggle}
          </Box>,
          isDetailed && table(details),
        ]}
      </Box>
    )

  const half = Math.ceil(details.length / 2)
  // The empty ones at the end keep a last column from stretching over the whole width.
  return (
    <Box flexDirection="row" flexWrap="wrap" paddingX={1} paddingY={seat === 'line' ? 0.5 : 0} columnGap={4} rowGap={isTerminal ? 0 : 1}>
      {[
        repeat,
        top,
        settings,
        column('limits', limits),
        // There is room below the cost where the columns are not in pairs, so that nothing moves
        // when the details are opened; two abreast, they are two halves below everything.
        column('money', [balance(), cost(), isDetailed && abreast > 2 && table(details)]),
        // The tables stand side by side rather than in one tall column, but for a third column.
        ...(abreast === 3 ? [column('counts', [tokens(), code()])] : [column('tokens-only', [tokens()]), column('code-only', [code()])]),
        ...(isDetailed && abreast === 2 ? [column('details-1', table(details.slice(0, half))), column('details-2', table(details.slice(half)))] : []),
        ...[1, 2, 3].map(n => <Box width={width} flexGrow={1} flexShrink={1} key={`room-${n}`} />),
      ]}
    </Box>
  )
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)

    await quietly($, () =>
      $.command.register({
        name: 'info',
        description: 'Open your Claude usage, or set your usage-credit balance',
        argumentHint: '[balance]',
        // Runs while Claude is working too, instead of waiting for the turn to end.
        immediate: true,
      }),
    )
    // While Claude is working too, to be told to wait. One of the person's own stays theirs.
    await quietly($, () => addCommands($, [{ name: HANDOFF, description: 'Have Claude sum this chat up, and carry on in a new one with that', immediate: true }]))
    await quietly($, () => openSession($))
    setInteractive(e.isInteractive)
    await quietly($, () => startClean($))
    // One that was being written when the mod was loaded anew has nobody left to finish it.
    await quietly($, () => cancelHandoff($))
    await quietly($, async () => {
      await addCommands($, COMMANDS)
      await loadProject($)
      try {
        await bringPrompts($)
      } finally {
        await refresh($)
      }
    })
    versionText = await version($)
    let ticks = 0
    await quietly($, async () =>
      $.clock.every(1000, () => {
        void quietly($, () => tick($, ++ticks % 60 === 0))
        void quietly($, () => sendDue($, () => nearLimit($)))
      }),
    )

    return result
  })

  // The desktop app puts any pane of a mod under a tab of its own, marked as a plugin's. So
  // there it is a line above the message box, which opens into everything in its place.
  // Elsewhere the pane opens by itself, but only where it docks beside the conversation. A
  // terminal without the fullscreen layout (tmux by default) would lose rows of the prompt to
  // it at every start, so there it waits for /info. The site above the prompt is always
  // drawn, and is where the layout is told. A remote surface may not say, and is left to place
  // the pane as it can.
  let isOffered = false
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.surface === 'desktop') {
      sawLine(e.requestId)
      if (e.props.hasSurvey || e.props.isCollapsed) {
        // The page is off the screen for a while, with whatever is being typed on it.
        void quietly($, () => keepTyped($))
        return next(e)
      }
      return (await draw($, e)) ?? next(e)
    }
    const isDocking = e.viewport?.isFullscreen
    if (!isOffered && (e.surface === 'terminal' ? isDocking === true : isDocking !== false)) {
      isOffered = true
      void quietly($, () => $.ui.open({ id: PANE, title: TITLE }))
    }

    if (e.props.hasSurvey) return next(e)
    const repeating = await running($)
    return stacked($, e, [repeating && drawRepeat($, e, repeating), await drawPinned($, e)]) ?? next(e)
  })
  on('ui.render', { component: 'ContextMenu' }, async ($, e, next) => (await drawMenu($, e)) ?? next(e))

  // A /clear, a resume or a branch inside this process. Both events are heard: the terminal
  // raises session.load once the new session's id and cost are in, which SessionStart can
  // come ahead of, and other hosts raise SessionStart alone. The second finds nothing to do.
  on('classic.SessionStart', { source: ['clear', 'resume', 'fork'] }, async ($, e, next) => {
    const result = await next(e)
    chatChanged($, e.source === 'clear')
    await quietly($, () => sync($))
    await quietly($, async () => {
      await loadProject($)
      await refresh($)
    })

    return result
  })
  on('session.load', async ($, e, next) => {
    const result = await next(e)
    await quietly($, () => sync($))

    return result
  })

  // What was spent after the last measurement: background agents, an interrupted turn.
  on('session.end', async ($, e, next) => {
    await quietly($, async () => {
      const usage = await $.session.usage()
      if (usage.cost) await recordCost($, e.sessionId, usage.cost.usd, toLimits(usage.rateLimits))
    })

    return next(e)
  })

  // Every answer is for the person alone: reading the usage should not add to it.
  on('command.run', { command: 'info' }, async ($, e) => {
    const answer = (text: string) => ({ text, isTextDisplayOnly: true as const })
    const args = e.args.trim()
    // The balance, after the word credits or alone; what starts as an amount is meant as one.
    const balance = /^(?:credits\s+)?([-$.\d].*)$/i.exec(args)?.[1] ?? /^credits\s+(.+)$/i.exec(args)?.[1]
    // Run just as the session starts, it waits until the figures are in.
    await quietly($, () => sync($))
    try {
      if (balance !== undefined) {
        if (!(await setBalance($, balance))) return answer(`"${balance}" is not a balance. ${USAGE}`)
        return answer(`Usage-credit balance set to ${usd(parseBalance(balance)!)}. The pane counts down from here as credits are spent.`)
      }
      if (/^credits$/i.test(args)) {
        const c = await loadCredits($)
        return answer(
          c
            ? `About ${usd(creditsLeft(c))} left (${usd(c.balanceUsd)} entered ${c.setAt.slice(0, 10)}, ${usd(c.spentUsd)} spent since).`
            : 'No balance set. Copy it from Settings → Usage → Current balance: /info 12.78',
        )
      }
    } catch (error) {
      return answer(`The credit balance could not be ${balance === undefined ? 'read' : 'saved'}: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (args !== '') return answer(USAGE)

    let note: string
    await quietly($, () => show($, 'person'))
    try {
      if ((await getPlace($)).line === 'usage' && (await hasLine($))) {
        await turn($, true, null)
        return {}
      }
      const opened = await openPage($, 'usage')
      // The pane is the answer; the chat stays as it was.
      if (opened.isPlaced) return {}
      note = `The pane can't be shown here (${opened.reason}).`
    } catch (error) {
      note = `The pane could not be opened (${error instanceof Error ? error.message : String(error)}).`
    }

    // Without a pane the figures come as text: a -p run, for one, draws none.
    return answer(`${await summary($)}\n\n${note} (Info+ ${await version($)})`)
  })

  on('command.run', { command: HANDOFF }, async ($, e, next) => {
    if (!isOwnCommand(e.command)) return next(e)
    try {
      return say((await startHandoff($)) ?? 'Claude is summing this chat up. The new one starts as soon as it is done.')
    } catch (error) {
      return say(`That did not work: ${reason(error)}`)
    }
  })

  // One of those another plugin has under the same name is left to it.
  // The app's own menu for when to compact sends this too, so that a new size shows at once.
  on('command.run', { command: 'autocompact' }, async ($, e, next) => {
    const answer = await next(e)
    await quietly($, async () => {
      await measure($, await $.session.usage(), true)
      await show($, 'person')
    })
    return answer
  })

  on('command.run', { command: /^(?:prompts|p|p-[a-z0-9_-]+)$/ }, async ($, e, next) => {
    if (!isOwnCommand(e.command)) return next(e)
    try {
      return await runCommand($, e.command, e.args)
    } catch (error) {
      return say(`That did not work: ${reason(error)}`)
    }
  })

  on('prompt.submit', async ($, e, next) => {
    const isTyped = ['composer', 'bridge', 'sdk'].includes(e.origin.kind) && e.command === undefined && !e.isMeta && e.text.trim() !== ''
    // Each `;;name` in what the person typed gives way to that prompt.
    let { text } = e
    if (isTyped && text.includes(';;') && (await getPrefs($)).hasInline) {
      const swapped = await swapInline($, text)
      if (swapped.stop !== undefined) return { drop: swapped.stop }
      text = swapped.text
    }
    let settle = async (_isIn: boolean) => {}
    if (isTyped) {
      await quietly($, async () => {
        settle = await hear($, text, e.turnId)
      })
    }
    let isIn = false
    let result
    try {
      result = await next(text === e.text ? e : { ...e, text })
      isIn = result.drop === undefined
    } finally {
      await quietly($, () => settle(isIn))
    }
    if (result.drop !== undefined || e.isMeta) return result
    // What /p-save saves when it is given no prompt.
    if (isTyped) await quietly($, () => setLastSent($, () => text))
    if (!NOT_THE_PERSON.has(e.origin.kind)) {
      await quietly($, async () => {
        await sync($)
        await count($, { messages: 1 })
      })
    }

    return result
  })

  // The lines Claude, or an agent of its, writes, with its file tools or with a command.
  let lastShared = ''
  on('tool.call', { tool: ['Edit', 'Write', 'NotebookEdit', 'Bash'] }, async ($, e, next) => {
    const ran = await next(e)
    // Not waited for: Claude's work goes on while the store is written.
    void quietly($, async () => {
      if (ran.deny !== undefined) return
      let code: Code
      if (e.tool === 'Bash') {
        // Commands that ran side by side can share one comparison, and each bring it along.
        const { bashEditDiff: diff } = (ran.result ?? {}) as Partial<BuiltinToolResults['Bash']>
        const shared = diff?.shared ? JSON.stringify([diff.files, diff.changedFiles, diff.changedLines]) : ''
        if (shared !== '' && shared === lastShared) return
        lastShared = shared
        code = writtenByShell(e.command, ran.result)
      } else {
        const written = ran.isError ? undefined : writtenBy(e.tool, ran.result)
        code = written ? { [written.language]: { added: written.added, removed: written.removed } } : {}
      }
      const { added, removed } = linesOf(code)
      if (added + removed === 0) return
      touchProject()
      await sync($)
      await count($, { code })
    })

    return ran
  }).catch(($, e, next) => next(e))

  // A long turn makes many requests; each one's tokens show as it ends, not at the turn's end.
  on('turn.step', async function* ($, e, next) {
    const result = yield* next(e)
    const u = result.usage
    if (u) {
      await quietly($, async () => {
        await sync($)
        const loop = e.agentId ?? MAIN
        await update($, live, l => {
          const before = l.running?.[loop]
          const used = plusTokens(before?.turnId === e.turnId ? before.used : ZERO, tokensOf(u))
          return { ...l, running: { ...l.running, [loop]: { turnId: e.turnId, used } } }
        })
      })
    }

    return result
  })

  on('turn.start', async ($, e, next) => {
    const result = await next(e)
    if (!e.agentId) {
      await quietly($, () => turnBegan($))
      await quietly($, () => chatBegan($, e.turnId))
    }

    return result
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (!e.agentId) {
      await quietly($, () => chatEnded($, e.turnId))
      await quietly($, async () => {
        const rest = await turnEnded($, e.reason, e.turnId)
        // Right when it is due. The tick above still sends what can't go by then.
        if (rest !== undefined) $.clock.after(rest, () => void quietly($, () => sendDue($, () => nearLimit($))))
      })
    }
    touchProject()
    const u = e.usage
    if (u) {
      const used = tokensOf(u)
      await quietly($, async () => {
        await sync($)
        if (e.agentId) await count($, used, {}, e.agentId)
        else await count($, { ...used, replies: 1 }, { lastTurnTokens: total(used), model: u.model }, MAIN)
        await show($, 'figures')
      })
    }

    return result
  })

  on('session.measure', async ($, e, next) => {
    await quietly($, async () => {
      await measure($, e)
      await show($, 'figures')
    })

    return next(e)
  })

  // At the end of the pane an app goes on asking for moves of no rows, and each would have the
  // pane drawn again.
  on('ui.scroll', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    if (e.by === 0) return {}
    scrolledAt = await $.clock.now()
    return next(e)
  }).catch(($, e, next) => next(e))
  on('ui.scroll', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.by === 0) return {}
    scrolledAt = await $.clock.now()
    return next(e)
  }).catch(($, e, next) => next(e))

  // The countdowns tell that they run, and take the place of the plain words then. Where they
  // cannot run, the words stay and count the seconds themselves.
  on('ui.message', async ($, e, next) => {
    await quietly($, async () => {
      if ((await read($, view)).countdown === undefined) await update($, view, (v): View => ({ ...v, countdown: 'running' }))
    })

    return next(e)
  })
  on('ui.fault', async ($, e, next) => {
    await quietly($, async () => {
      await $.ui.log(`countdown (${e.surface}, ${e.phase}): ${e.reason}`, { to: 'debug' })
      await update($, view, (v): View => ({ ...v, countdown: 'failed' }))
    })

    return next(e)
  })

  // Drawn as Claude's own Usage page is: plain headings, dim captions, blue bars, and
  // color otherwise kept for what needs a look.
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e, next) => (await draw($, e)) ?? next(e))
}
