/* @jsx h */
/**
 * wrapped — Claude Mod
 *
 * `/wrapped [year] [side]` opens your year with Claude Code as a carousel of slides over the whole
 * window (`placement: "full"`), or in the side pane with `side`: a welcome, the year in numbers,
 * a calendar that fills week by week, month by month, the busiest day, your hour, your favorite
 * model, tokens, top tools, where you spent your time, your records, your Claude Code personality,
 * and a thank-you for using Claude Code and aitmpl.com.
 *
 * Every number is the person's own and never leaves the machine. Two local sources:
 * - `<config>/stats-cache.json`, what `/stats` computes and keeps: every day up to its
 *   `lastComputedDate`, even after the transcripts are cleaned up.
 * - `<config>/projects/<slug>/<session>.jsonl` changed this year: the days after that date, plus
 *   tools by name and projects. Each file is read in 4 MiB ranges and folded once; the result is
 *   kept in the plugin's data folder by size and modification time, so the next run reads only
 *   the sessions that changed.
 *
 * The slides are a `Client` surface module (`deck.tsx`) with its own frame clock: clicks on the
 * right two thirds or → go forward, the left third or ← back, Esc closes.
 *
 * Needs Claude Code >= 2.1.337 (full-window panes, `Client`). Typed against Anthropic's
 * declarations: https://github.com/anthropics/claude-code/tree/main/mods
 *
 * Options:
 *   language: string  "en" (default) or "es"
 *   seat:     string  "full" (default) for the whole window, "side" for the side pane
 */
import type { EngineInterface, Register } from 'claude-code'
import type { DeckProps } from './deck.tsx'
import type { Lang } from './i18n.ts'
import { addLines, insights, localDate, mergeYear, newFileAgg, parseStatsCache, type FileAgg, type Insights } from './stats.ts'

const PANE = 'wrapped'
const CHUNK = 4 * 1024 * 1024
const CACHE_VERSION = 2
const DARK = '#141413'

type Dollar = EngineInterface
type ScanCache = { version: number; year: number; files: Record<string, { size: number; mtimeMs: number; agg: FileAgg }> }

let isOpen = false
let status: DeckProps['status'] = 'loading'
let progress = { done: 0, total: 0 }
let result: Insights | undefined
let error: string | undefined
let year = new Date().getFullYear()
let loadedAt = 0
let loading = false

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))
const dirname = (p: string) => p.replace(/[\\/]+$/, '').replace(/[\\/][^\\/]*$/, '')
const join = (a: string, b: string) => `${a.replace(/[\\/]+$/, '')}/${b}`

function bytesFrom(base64: string): Uint8Array {
  const bin = atob(base64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** The Claude Code configuration folder: from this session's transcript path, else the environment. */
async function configDir($: Dollar): Promise<string | undefined> {
  const info = await $.session.info().catch(() => undefined)
  if (info?.transcriptPath) return dirname(dirname(dirname(info.transcriptPath)))
  const custom = await $.env.get('CLAUDE_CONFIG_DIR').catch(() => undefined)
  if (custom) return custom
  const home = (await $.env.get('HOME').catch(() => undefined)) || (await $.env.get('USERPROFILE').catch(() => undefined))
  return home ? join(home, '.claude') : undefined
}

async function scanFile($: Dollar, path: string, size: number, y: number): Promise<FileAgg> {
  const agg = newFileAgg()
  const decoder = new TextDecoder()
  // bytes after the last newline wait for the next range, so no character is cut in two
  let carry = new Uint8Array(0)
  for (let offset = 0; offset < size; offset += CHUNK) {
    const { base64 } = await $.fs.read(path, { as: 'bytes', offset, length: Math.min(CHUNK, size - offset) })
    const got = bytesFrom(base64)
    const buf = new Uint8Array(carry.length + got.length)
    buf.set(carry)
    buf.set(got, carry.length)
    const cut = buf.lastIndexOf(10) + 1
    if (cut > 0) addLines(agg, decoder.decode(buf.subarray(0, cut)), y)
    carry = buf.slice(cut)
  }
  if (carry.length) addLines(agg, `${decoder.decode(carry)}\n`, y)
  return agg
}

async function load($: Dollar, y: number, repaint: () => void): Promise<void> {
  loading = true
  status = 'loading'
  progress = { done: 0, total: 0 }
  error = undefined
  try {
    const dir = await configDir($)
    if (!dir) throw new Error('no Claude Code configuration folder found')
    const cacheText = await $.fs.read(join(dir, 'stats-cache.json')).catch(() => undefined)
    const statsCache = typeof cacheText === 'string' ? parseStatsCache(cacheText) : undefined

    const env = await $.process.hookEnv().catch(() => undefined)
    const dataDir = env?.CLAUDE_PLUGIN_DATA
    const scanPath = dataDir ? join(dataDir, `scan-${y}.json`) : undefined
    let scan: ScanCache = { version: CACHE_VERSION, year: y, files: {} }
    if (scanPath) {
      const text = await $.fs.read(scanPath).catch(() => undefined)
      try {
        const parsed = typeof text === 'string' ? (JSON.parse(text) as ScanCache) : undefined
        if (parsed?.version === CACHE_VERSION && parsed.year === y && parsed.files) scan = parsed
      } catch {
        // a broken cache is rebuilt
      }
    }

    const projectsDir = join(dir, 'projects')
    const yearStart = new Date(y, 0, 1).getTime()
    const files: { path: string; size: number; mtimeMs: number }[] = []
    const projects = await $.fs.list(projectsDir).catch(() => [])
    for (const p of projects) {
      if (p.kind !== 'dir') continue
      const entries = await $.fs.list(join(projectsDir, p.name)).catch(() => [])
      for (const f of entries)
        if (f.kind === 'file' && f.name.endsWith('.jsonl') && f.mtimeMs >= yearStart)
          files.push({ path: join(join(projectsDir, p.name), f.name), size: f.size, mtimeMs: f.mtimeMs })
    }
    progress = { done: 0, total: files.length }
    repaint()

    const aggs: FileAgg[] = []
    const kept: ScanCache['files'] = {}
    let lastPaint = Date.now()
    for (const f of files) {
      const hit = scan.files[f.path]
      let agg: FileAgg
      if (hit && hit.size === f.size && hit.mtimeMs === f.mtimeMs) agg = hit.agg
      else agg = await scanFile($, f.path, f.size, y).catch(() => newFileAgg())
      kept[f.path] = { size: f.size, mtimeMs: f.mtimeMs, agg }
      if (agg.lines > 0) aggs.push(agg)
      progress = { done: progress.done + 1, total: files.length }
      if (Date.now() - lastPaint > 250) {
        lastPaint = Date.now()
        repaint()
      }
    }
    if (scanPath) await $.fs.write(scanPath, JSON.stringify({ version: CACHE_VERSION, year: y, files: kept })).catch(() => undefined)

    result = insights(mergeYear(y, statsCache, aggs), localDate(Date.now()))
    status = 'ready'
    loadedAt = Date.now()
  } catch (err) {
    error = message(err)
    status = 'error'
  } finally {
    loading = false
    repaint()
  }
}

export const register: Register = (on, options) => {
  const lang: Lang = options.language === 'es' ? 'es' : 'en'
  const defaultSeat = options.seat === 'side' ? 'side' : 'full'

  on('session.start', async ($, e, next) => {
    const r = await next(e)
    await $.command
      .register({
        name: 'wrapped',
        description: 'Your year with Claude Code as a carousel of slides, from your own sessions (side opens it in the side pane)',
        argumentHint: '[year] [side | full | stop]',
        immediate: true,
      })
      .catch(err => $.ui.log(`wrapped: /wrapped not registered: ${err}`))
    return r
  })

  on('command.run', { command: 'wrapped' }, async ($, e) => {
    const args = e.args.trim().toLowerCase().split(/\s+/).filter(Boolean)
    if (args.some(a => /^(stop|close|quit)$/.test(a))) {
      await $.ui.close({ id: PANE }).catch(() => undefined)
      isOpen = false
      return { text: 'wrapped closed' }
    }
    const asked = args.find(a => /^20\d\d$/.test(a))
    const wantYear = asked ? Number(asked) : new Date().getFullYear()
    const seat = args.includes('side') ? 'side' : args.includes('full') ? 'full' : defaultSeat
    const repaint = () => $.ui.invalidate('ui.render')
    // a fresh read when the year changes or the last one is ten minutes old
    if (!loading && (wantYear !== year || status !== 'ready' || Date.now() - loadedAt > 600_000)) {
      year = wantYear
      result = undefined
      void load($, year, repaint)
    }
    isOpen = true
    await $.ui.open({
      id: PANE,
      title: `Wrapped ${year}`,
      focus: true,
      closeOnEscape: true,
      backgroundColor: DARK,
      ...(seat === 'full' ? { placement: 'full' as const, holdToasts: true as const } : { columns: 64 }),
    })
    repaint()
    return { text: `Wrapped ${year} · click or → for the next slide · Esc closes` }
  })

  on('ui.close', async ($, e, next) => {
    if (e.id !== PANE) return next(e)
    const r = await next(e)
    isOpen = false
    return r
  })

  on('ui.message', async ($, e, next) => {
    if (e.requestId !== PANE) return next(e)
    const data = e.data as { close?: unknown } | null
    if (data?.close === true) {
      await $.ui.close({ id: PANE }).catch(() => undefined)
      isOpen = false
      return {}
    }
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    if (e.surface !== 'terminal' && e.surface !== 'desktop') return next(e)
    const { Client } = $.ui.resolve(e)
    // plain JSON: a Client's props may hold no undefined
    const props = JSON.parse(JSON.stringify({ status, progress, insights: result, year, lang, error } satisfies DeckProps)) as DeckProps
    return (
      <Client
        key="deck"
        module="./deck.tsx"
        width={e.props.bodyColumns}
        height={Math.max(12, e.props.scroll.bodyRows)}
        autoFocus
        props={props}
      />
    )
  })
}
