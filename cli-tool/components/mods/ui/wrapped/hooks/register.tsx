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
import type { Register } from 'claude-code'
import type { DeckProps } from './deck.tsx'
import type { Lang } from './i18n.ts'
import { addLines, insights, localDate, mergeYear, newFileAgg, parseStatsCache, type FileAgg, type Insights, type StatsCache } from './stats.ts'

const PANE = 'wrapped'
const CHUNK = 4 * 1024 * 1024
const CACHE_VERSION = 3
const DARK = '#141413'
// how long one render may spend reading before it draws and asks for the next frame
const SLICE_MS = 150

type ScanCache = { version: number; year: number; files: Record<string, { size: number; mtimeMs: number; agg: FileAgg }> }
type FileRef = { path: string; size: number; mtimeMs: number }
/** The read in progress: `start` finds the files, `scan` folds them a range at a time, then `done`. */
type Job = {
  phase: 'start' | 'scan'
  year: number
  statsCache?: StatsCache
  scanPath?: string
  scan: ScanCache
  files: FileRef[]
  index: number
  offset: number
  carry: Uint8Array
  agg: FileAgg
  aggs: FileAgg[]
  kept: ScanCache['files']
}

let status: DeckProps['status'] = 'loading'
let progress = { done: 0, total: 0 }
let result: Insights | undefined
let error: string | undefined
let year = new Date().getFullYear()
let loadedAt = 0
let job: Job | undefined
let stepping = false

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))
const dirname = (p: string) => p.replace(/[\\/]+$/, '').replace(/[\\/][^\\/]*$/, '')
const join = (a: string, b: string) => `${a.replace(/[\\/]+$/, '')}/${b}`
const decoder = new TextDecoder()

function bytesFrom(base64: string): Uint8Array {
  const bin = atob(base64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function newJob(y: number): Job {
  return { phase: 'start', year: y, scan: { version: CACHE_VERSION, year: y, files: {} }, files: [], index: 0, offset: 0, carry: new Uint8Array(0), agg: newFileAgg(), aggs: [], kept: {} }
}

/** Folds one range of bytes into the file's aggregate; bytes after the last newline wait for the next range. */
function foldRange(j: Job, got: Uint8Array) {
  const buf = new Uint8Array(j.carry.length + got.length)
  buf.set(j.carry)
  buf.set(got, j.carry.length)
  const cut = buf.lastIndexOf(10) + 1
  if (cut > 0) addLines(j.agg, decoder.decode(buf.subarray(0, cut)), j.year)
  j.carry = buf.slice(cut)
}

/** Closes the current file: its aggregate is kept for the cache and counted when it has lines. */
function finishFile(j: Job, f: FileRef) {
  if (j.carry.length) addLines(j.agg, `${decoder.decode(j.carry)}\n`, j.year)
  j.kept[f.path] = { size: f.size, mtimeMs: f.mtimeMs, agg: j.agg }
  if (j.agg.lines > 0) j.aggs.push(j.agg)
  j.index += 1
  j.offset = 0
  j.carry = new Uint8Array(0)
  j.agg = newFileAgg()
  progress = { done: j.index, total: j.files.length }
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
      return { text: 'wrapped closed' }
    }
    const asked = args.find(a => /^20\d\d$/.test(a))
    const wantYear = asked ? Number(asked) : new Date().getFullYear()
    const seat = args.includes('side') ? 'side' : args.includes('full') ? 'full' : defaultSeat
    // a fresh read when the year changes or the last one is ten minutes old; the pane's render does it
    if (!job && (wantYear !== year || status !== 'ready' || Date.now() - loadedAt > 600_000)) {
      year = wantYear
      result = undefined
      error = undefined
      status = 'loading'
      progress = { done: 0, total: 0 }
      job = newJob(year)
    }
    await $.ui.open({
      id: PANE,
      title: `Wrapped ${year}`,
      focus: true,
      closeOnEscape: true,
      backgroundColor: DARK,
      ...(seat === 'full' ? { placement: 'full' as const, holdToasts: true as const } : { columns: 64 }),
    })
    $.ui.invalidate('ui.render')
    return { text: `Wrapped ${year} · click or → for the next slide · Esc closes` }
  })

  on('ui.message', async ($, e, next) => {
    if (e.requestId !== PANE) return next(e)
    const data = e.data as { close?: unknown } | null
    if (data?.close === true) {
      await $.ui.close({ id: PANE }).catch(() => undefined)
      return {}
    }
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    if (e.surface !== 'terminal' && e.surface !== 'desktop') return next(e)

    // --- one slice of the read, by this hook's own $
    const j = job
    if (j && !stepping) {
      stepping = true
      try {
        if (j.phase === 'start') {
          const info = await $.session.info().catch(() => undefined)
          let dir = info?.transcriptPath ? dirname(dirname(dirname(info.transcriptPath))) : undefined
          if (!dir) dir = await $.env.get('CLAUDE_CONFIG_DIR').catch(() => undefined)
          if (!dir) {
            const home = (await $.env.get('HOME').catch(() => undefined)) || (await $.env.get('USERPROFILE').catch(() => undefined))
            if (home) dir = join(home, '.claude')
          }
          if (!dir) throw new Error('no Claude Code configuration folder found')
          const cacheText = await $.fs.read(join(dir, 'stats-cache.json')).catch(err => {
            $.ui.log(`wrapped: no stats-cache.json (${message(err)}); only this year's transcripts count`, { to: 'debug' })
            return undefined
          })
          j.statsCache = typeof cacheText === 'string' ? parseStatsCache(cacheText) : undefined
          const env = await $.process.hookEnv().catch(() => undefined)
          if (env?.CLAUDE_PLUGIN_DATA) {
            j.scanPath = join(env.CLAUDE_PLUGIN_DATA, `scan-${j.year}.json`)
            const text = await $.fs.read(j.scanPath).catch(() => undefined)
            try {
              const parsed = typeof text === 'string' ? (JSON.parse(text) as ScanCache) : undefined
              if (parsed?.version === CACHE_VERSION && parsed.year === j.year && parsed.files) j.scan = parsed
            } catch {
              $.ui.log('wrapped: scan cache unreadable, rebuilding it', { to: 'debug' })
            }
          }
          const projectsDir = join(dir, 'projects')
          const yearStart = new Date(j.year, 0, 1).getTime()
          const projects = await $.fs.list(projectsDir).catch(() => [])
          for (const p of projects) {
            if (p.kind !== 'dir') continue
            const entries = await $.fs.list(join(projectsDir, p.name)).catch(() => [])
            for (const f of entries)
              if (f.kind === 'file' && f.name.endsWith('.jsonl') && f.mtimeMs >= yearStart)
                j.files.push({ path: join(join(projectsDir, p.name), f.name), size: f.size, mtimeMs: f.mtimeMs })
          }
          progress = { done: 0, total: j.files.length }
          j.phase = 'scan'
        } else {
          const until = Date.now() + SLICE_MS
          while (j.index < j.files.length && Date.now() < until) {
            const f = j.files[j.index]!
            const hit = j.scan.files[f.path]
            if (j.offset === 0 && hit && hit.size === f.size && hit.mtimeMs === f.mtimeMs) {
              j.agg = hit.agg
              finishFile(j, f)
              continue
            }
            if (j.offset < f.size) {
              const range = await $.fs.read(f.path, { as: 'bytes', offset: j.offset, length: Math.min(CHUNK, f.size - j.offset) }).catch(err => {
                $.ui.log(`wrapped: skipped ${f.path}: ${message(err)}`, { to: 'debug' })
                return undefined
              })
              if (!range) j.offset = f.size
              else {
                foldRange(j, bytesFrom(range.base64))
                j.offset += CHUNK
              }
            }
            if (j.offset >= f.size) finishFile(j, f)
          }
          if (j.index >= j.files.length) {
            if (j.scanPath)
              await $.fs
                .write(j.scanPath, JSON.stringify({ version: CACHE_VERSION, year: j.year, files: j.kept }))
                .catch(err => $.ui.log(`wrapped: scan cache not saved: ${message(err)}`, { to: 'debug' }))
            // a linked worktree's `.git` is a file naming its repo: read it once per directory
            const gitFiles: Record<string, string> = {}
            for (const cwd of new Set(j.aggs.map(a => a.project).filter((p): p is string => !!p)))
              await $.fs
                .read(join(cwd, '.git'))
                .then(text => (gitFiles[cwd] = text))
                .catch(() => undefined)
            result = insights(mergeYear(j.year, j.statsCache, j.aggs, gitFiles), localDate(Date.now()))
            status = 'ready'
            loadedAt = Date.now()
            job = undefined
          }
        }
      } catch (err) {
        error = message(err)
        status = 'error'
        job = undefined
      } finally {
        stepping = false
      }
      // the next slice, or the slides once the read is done
      $.ui.invalidate('ui.render')
    }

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
