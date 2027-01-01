/**
 * wrapped — the numbers behind the slides.
 *
 * Two local sources, read by the hooks module and folded here with no I/O:
 *
 * - `stats-cache.json` in the Claude Code configuration folder: what `/stats` computes and keeps.
 *   It holds every day up to `lastComputedDate`, even after the transcripts are cleaned up
 *   (`cleanupPeriodDays`, 30 by default), so it is the only record of most of the year.
 * - The transcripts (`projects/<slug>/<session>.jsonl`) touched this year: the days after
 *   `lastComputedDate`, and what the cache does not keep (tools by name, projects).
 *
 * Days are counted the way `/stats` counts them, so the two sources agree: every user or assistant
 * line is a message, every `tool_use` block a tool call, a line's tokens are its input, output,
 * cache-read and cache-write tokens, and a session belongs to the day of its first line.
 */

export type Day = { messages: number; sessions: number; tools: number; tokens: number }

/** What one transcript adds, kept per file so a rescan only reads files that changed. */
export type FileAgg = {
  days: Record<string, Day>
  models: Record<string, number>
  /** tokens per day per model, for the days the cache does not cover */
  dayModels: Record<string, Record<string, number>>
  tools: Record<string, number>
  /** the session's working directory (full path); grouped into repos by `repoName` */
  project?: string
  /** first and last timestamp in the year (ms), and the line count, for the longest session */
  start?: number
  end?: number
  lines: number
  /** hour (0-23, the module's local clock) of the first line in the year */
  startHour?: number
}

export type StatsCache = {
  lastComputedDate?: string
  dailyActivity: { date: string; messageCount: number; sessionCount: number; toolCallCount: number }[]
  dailyModelTokens: { date: string; tokensByModel: Record<string, number> }[]
  hourCounts: Record<string, number>
  longestSession?: { duration: number; messageCount: number; timestamp: string }
  /** per model, the share of its tokens Claude wrote (output), from the all-time `modelUsage` */
  outputShare?: Record<string, number>
}

export type YearStats = {
  year: number
  days: Record<string, Day>
  models: Record<string, number>
  tools: Record<string, number>
  projects: Record<string, { sessions: number; messages: number }>
  hours: number[]
  longest?: { ms: number; messages: number; date: string }
  /** tokens Claude wrote this year, estimated: each model's year tokens times its output share */
  written: number
  /** messages in the transcripts alone, to compare with their tool calls */
  transcriptMessages: number
  sources: { cache: boolean; transcripts: number }
}

/** Claude Code deletes transcripts after 30 days by default: an empty stretch this long between active days is likely data `/stats` never saved */
const MIN_GAP = 30

function prevDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return localDate(new Date(y, m - 1, d - 1).getTime())
}

export type Insights = {
  /** the longest empty stretch (>= 30 days) between two active days */
  gap?: { from: string; to: string; days: number }
  year: number
  sessions: number
  messages: number
  toolCalls: number
  tokens: number
  activeDays: number
  /** 0-based weekday of Jan 1 and the year's length, for the calendar */
  calendar: { firstWeekday: number; levels: number[] }
  months: number[]
  topMonth?: { month: number; messages: number }
  busiestDay?: { date: string; messages: number; sessions: number }
  streak: number
  hours: number[]
  peakHour?: number
  persona: 'early' | 'day' | 'evening' | 'night'
  models: { id: string; name: string; tokens: number; share: number }[]
  tools: { name: string; count: number }[]
  projects: { name: string; sessions: number; messages: number }[]
  longest?: { ms: number; messages: number; date: string }
  archetype: 'operator' | 'builder' | 'explorer' | 'delegator' | 'researcher' | 'conversationalist'
  novels: number
}

const empty = (): Day => ({ messages: 0, sessions: 0, tools: 0, tokens: 0 })
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0)
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)

/** `YYYY-MM-DD` of a time on the module's local clock (the machine's, as `/stats` dates days). */
export function localDate(ms: number): string {
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** Reads `stats-cache.json`; anything malformed is dropped, never thrown. */
export function parseStatsCache(text: string): StatsCache | undefined {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return undefined
  }
  if (!raw || typeof raw !== 'object') return undefined
  const o = raw as Record<string, unknown>
  const list = (v: unknown) => (Array.isArray(v) ? v : [])
  const dailyActivity = list(o.dailyActivity)
    .filter((d): d is Record<string, unknown> => !!d && typeof d === 'object' && isDate((d as { date?: unknown }).date))
    .map(d => ({
      date: d.date as string,
      messageCount: num(d.messageCount),
      sessionCount: num(d.sessionCount),
      toolCallCount: num(d.toolCallCount),
    }))
  const dailyModelTokens = list(o.dailyModelTokens)
    .filter((d): d is Record<string, unknown> => !!d && typeof d === 'object' && isDate((d as { date?: unknown }).date))
    .map(d => {
      const by: Record<string, number> = {}
      const src = d.tokensByModel && typeof d.tokensByModel === 'object' ? (d.tokensByModel as Record<string, unknown>) : {}
      for (const [k, v] of Object.entries(src)) if (num(v)) by[k] = num(v)
      return { date: d.date as string, tokensByModel: by }
    })
  const hourCounts: Record<string, number> = {}
  if (o.hourCounts && typeof o.hourCounts === 'object')
    for (const [k, v] of Object.entries(o.hourCounts as Record<string, unknown>)) if (/^\d{1,2}$/.test(k) && num(v)) hourCounts[k] = num(v)
  const ls = o.longestSession as Record<string, unknown> | undefined
  const longestSession =
    ls && typeof ls === 'object' && typeof ls.timestamp === 'string' && num(ls.duration)
      ? { duration: num(ls.duration), messageCount: num(ls.messageCount), timestamp: ls.timestamp }
      : undefined
  // cache reads are most of the tokens and are the same context read again: only output is "written"
  let outputShare: Record<string, number> | undefined
  if (o.modelUsage && typeof o.modelUsage === 'object')
    for (const [m, u] of Object.entries(o.modelUsage as Record<string, unknown>)) {
      if (!u || typeof u !== 'object') continue
      const r = u as Record<string, unknown>
      const total = num(r.inputTokens) + num(r.outputTokens) + num(r.cacheReadInputTokens) + num(r.cacheCreationInputTokens)
      if (total > 0) (outputShare ??= {})[m] = num(r.outputTokens) / total
    }
  return {
    outputShare,
    lastComputedDate: isDate(o.lastComputedDate) ? o.lastComputedDate : undefined,
    dailyActivity,
    dailyModelTokens,
    hourCounts,
    longestSession,
  }
}

export const newFileAgg = (): FileAgg => ({ days: {}, models: {}, dayModels: {}, tools: {}, lines: 0 })

const basename = (p: string) => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? p

const WORKTREE_DIR = /^\.?(?:[\w.]+-)?(?:worktrees|workspaces)$/i

/**
 * The repository a working directory belongs to, so the worktrees of one repo count as that repo.
 * `gitFile` is the text of `<cwd>/.git` when it is a file: a linked worktree points at
 * `<repo>/.git/worktrees/<name>`. Without it (the worktree is gone) the path decides:
 * `<repo>/.claude/worktrees/<name>`, `<repo>/.worktrees/<name>`, `<root>/<x>-worktrees/<repo>/<name>`.
 */
export function repoName(cwd: string, gitFile?: string): string {
  const m = gitFile?.match(/^gitdir:\s*(.+?)[\\/]\.git[\\/]worktrees[\\/][^\\/\r\n]+[\\/]?\s*$/m)
  if (m) return basename(m[1]!)
  const seg = cwd.replace(/[\\/]+$/, '').split(/[\\/]/)
  const claude = seg.lastIndexOf('worktrees')
  if (claude >= 2 && seg[claude - 1] === '.claude') return seg[claude - 2]!
  for (let i = seg.length - 2; i >= 1; i--) {
    if (!WORKTREE_DIR.test(seg[i]!)) continue
    // `<root>/<x>-worktrees/<repo>/<name>`, or `<repo>/.worktrees/<name>`
    return i + 2 < seg.length ? seg[i + 1]! : seg[i - 1]!
  }
  return basename(cwd)
}

/**
 * Folds transcript lines into `agg`. A line that is not JSON, not a user or assistant message,
 * or outside the year is skipped. `text` may end mid-line: the unfinished tail is returned for
 * the next chunk.
 */
export function addLines(agg: FileAgg, text: string, year: number): string {
  const lines = text.split('\n')
  const tail = lines.pop() ?? ''
  for (const line of lines) addLine(agg, line, year)
  return tail
}

const TYPE_RE = /"type":\s*"(?:user|assistant)"/

export function addLine(agg: FileAgg, line: string, year: number): void {
  if (line.length < 20 || !TYPE_RE.test(line)) return
  let o: Record<string, unknown>
  try {
    o = JSON.parse(line)
  } catch {
    return
  }
  if (o.type !== 'user' && o.type !== 'assistant') return
  const ms = typeof o.timestamp === 'string' ? Date.parse(o.timestamp) : NaN
  if (!Number.isFinite(ms) || new Date(ms).getFullYear() !== year) return
  const date = localDate(ms)
  const day = (agg.days[date] ??= empty())
  if (agg.start === undefined) {
    agg.start = ms
    agg.startHour = new Date(ms).getHours()
    day.sessions += 1
  }
  agg.end = ms
  agg.lines += 1
  day.messages += 1
  if (!agg.project && typeof o.cwd === 'string' && o.cwd) agg.project = o.cwd
  const msg = o.message as Record<string, unknown> | undefined
  if (o.type !== 'assistant' || !msg || typeof msg !== 'object') return
  if (Array.isArray(msg.content))
    for (const block of msg.content as Record<string, unknown>[])
      if (block && block.type === 'tool_use' && typeof block.name === 'string') {
        day.tools += 1
        agg.tools[block.name] = (agg.tools[block.name] ?? 0) + 1
      }
  const u = msg.usage as Record<string, unknown> | undefined
  const model = typeof msg.model === 'string' ? msg.model : ''
  if (!u || !model || model.startsWith('<')) return
  const tokens = num(u.input_tokens) + num(u.output_tokens) + num(u.cache_read_input_tokens) + num(u.cache_creation_input_tokens)
  day.tokens += tokens
  agg.models[model] = (agg.models[model] ?? 0) + tokens
  const dm = (agg.dayModels[date] ??= {})
  dm[model] = (dm[model] ?? 0) + tokens
}

/**
 * The year from both sources: the cache for every day up to `lastComputedDate`, the transcripts
 * for the days after it; tools and projects from the transcripts alone.
 */
export function mergeYear(year: number, cache: StatsCache | undefined, files: FileAgg[], gitFiles: Record<string, string> = {}): YearStats {
  const prefix = `${year}-`
  const cut = cache?.lastComputedDate ?? ''
  const fromCache = (date: string) => !!cache && date <= cut
  const days: Record<string, Day> = {}
  const models: Record<string, number> = {}
  const tools: Record<string, number> = {}
  const projects: Record<string, { sessions: number; messages: number }> = {}
  if (cache) {
    for (const d of cache.dailyActivity)
      if (d.date.startsWith(prefix) && d.date <= cut)
        days[d.date] = { messages: d.messageCount, sessions: d.sessionCount, tools: d.toolCallCount, tokens: 0 }
    for (const d of cache.dailyModelTokens)
      if (d.date.startsWith(prefix) && d.date <= cut)
        for (const [m, t] of Object.entries(d.tokensByModel)) {
          ;(days[d.date] ??= empty()).tokens += t
          models[m] = (models[m] ?? 0) + t
        }
  }
  let longest: YearStats['longest']
  const startHours = new Array(24).fill(0)
  for (const f of files) {
    for (const [date, d] of Object.entries(f.days)) {
      if (!date.startsWith(prefix) || fromCache(date)) continue
      const day = (days[date] ??= empty())
      day.messages += d.messages
      day.sessions += d.sessions
      day.tools += d.tools
      day.tokens += d.tokens
    }
    for (const [date, by] of Object.entries(f.dayModels))
      if (date.startsWith(prefix) && !fromCache(date)) for (const [m, t] of Object.entries(by)) models[m] = (models[m] ?? 0) + t
    for (const [t, n] of Object.entries(f.tools)) tools[t] = (tools[t] ?? 0) + n
    if (f.project && f.lines > 0) {
      const p = (projects[repoName(f.project, gitFiles[f.project])] ??= { sessions: 0, messages: 0 })
      p.sessions += 1
      p.messages += f.lines
    }
    if (f.start !== undefined && f.end !== undefined && f.lines > 1) {
      const ms = f.end - f.start
      // a session left open for days is not a long session: cap at 24 h
      if (ms <= 86_400_000 && (!longest || ms > longest.ms)) longest = { ms, messages: f.lines, date: localDate(f.start) }
    }
    if (f.startHour !== undefined) startHours[f.startHour] += 1
  }
  const cl = cache?.longestSession
  if (cl && cl.timestamp.startsWith(prefix) && cl.duration <= 86_400_000 && (!longest || cl.duration > longest.ms))
    longest = { ms: cl.duration, messages: cl.messageCount, date: cl.timestamp.slice(0, 10) }
  // `/stats` keeps the hour of every session start on the machine's clock: the better source when it has one
  const cacheHours = new Array(24).fill(0)
  if (cache) for (const [h, n] of Object.entries(cache.hourCounts)) if (Number(h) < 24) cacheHours[Number(h)] += n
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0)
  const hours = sum(cacheHours) >= sum(startHours) ? cacheHours : startHours
  const shares = Object.values(cache?.outputShare ?? {})
  const avgShare = shares.length ? shares.reduce((a, b) => a + b, 0) / shares.length : 0
  const written = Object.entries(models).reduce((n, [m, t]) => n + t * (cache?.outputShare?.[m] ?? avgShare), 0)
  const transcriptMessages = files.reduce((n, f) => n + f.lines, 0)
  return { year, days, models, tools, projects, hours, longest, written, transcriptMessages, sources: { cache: !!cache, transcripts: files.length } }
}

const MONTH_DAYS = (year: number) => [31, year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

/** `claude-opus-5-5` -> `Opus 5.5`, `claude-sonnet-4-5-20250929` -> `Sonnet 4.5`, others as given. */
export function modelName(id: string): string {
  const m = /^claude-(?:(\d+)-(\d+)-)?([a-z]+)(?:-(\d{1,2})(?:-(\d{1,2}))?)?(?:-\d{8})?(?:\[1m\])?$/.exec(id)
  if (!m) return id
  const family = m[3]!.charAt(0).toUpperCase() + m[3]!.slice(1)
  const major = m[4] ?? m[1]
  const minor = m[4] ? m[5] : m[2]
  if (!major) return family
  return `${family} ${major}${minor ? `.${minor}` : ''}`
}

const TOOL_GROUPS: Record<Insights['archetype'], RegExp> = {
  operator: /^(Bash|BashOutput|KillShell|PowerShell)$/,
  builder: /^(Edit|MultiEdit|Write|NotebookEdit)$/,
  explorer: /^(Read|Grep|Glob|LS|LSP)$/,
  delegator: /^(Agent|Task|SendMessage|TeamCreate)$/,
  researcher: /^(WebSearch|WebFetch)$|^mcp__/,
  conversationalist: /^$/,
}

/** What the slides draw, from the merged year. `today` bounds the streak and the calendar. */
export function insights(s: YearStats, today: string): Insights {
  const year = s.year
  const mdays = MONTH_DAYS(year)
  const firstWeekday = new Date(year, 0, 1).getDay()
  const total = mdays.reduce((a, b) => a + b, 0)
  const counts: number[] = []
  const months = new Array(12).fill(0)
  let sessions = 0
  let messages = 0
  let toolCalls = 0
  let tokens = 0
  let activeDays = 0
  let busiestDay: Insights['busiestDay']
  let streak = 0
  let run = 0
  // the longest run of empty days between two active ones: past 30 days it is usually lost data
  let gap: Insights['gap']
  let lastActive: string | undefined
  let emptyFrom: string | undefined
  let emptyDays = 0
  for (let m = 0, i = 0; m < 12; m++)
    for (let d = 1; d <= mdays[m]!; d++, i++) {
      const date = `${year}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
      const day = s.days[date]
      const n = day?.messages ?? 0
      counts.push(n)
      if (day) {
        sessions += day.sessions
        messages += day.messages
        toolCalls += day.tools
        tokens += day.tokens
        months[m] += day.messages
      }
      if (n > 0) {
        if (lastActive && emptyFrom && emptyDays >= MIN_GAP && (!gap || emptyDays > gap.days)) gap = { from: emptyFrom, to: prevDate(date), days: emptyDays }
        lastActive = date
        emptyFrom = undefined
        emptyDays = 0
        activeDays += 1
        run += 1
        streak = Math.max(streak, run)
        if (!busiestDay || n > busiestDay.messages) busiestDay = { date, messages: n, sessions: day?.sessions ?? 0 }
      } else if (date <= today) {
        run = 0
        if (lastActive) {
          emptyFrom ??= date
          emptyDays += 1
        }
      }
    }
  // calendar levels 0-4 by quartiles of the active days, as GitHub's graph does
  const active = counts.filter(n => n > 0).sort((a, b) => a - b)
  const q = (p: number) => active[Math.min(active.length - 1, Math.floor(p * active.length))] ?? 0
  const [q1, q2, q3] = [q(0.25), q(0.5), q(0.75)]
  const levels = counts.slice(0, total).map(n => (n === 0 ? 0 : n <= q1 ? 1 : n <= q2 ? 2 : n <= q3 ? 3 : 4))
  let topMonth: Insights['topMonth']
  months.forEach((n, month) => {
    if (n > 0 && (!topMonth || n > topMonth.messages)) topMonth = { month, messages: n }
  })
  const hours = s.hours.length === 24 ? s.hours : new Array(24).fill(0)
  const hourTotal = hours.reduce((a, b) => a + b, 0)
  let peakHour: number | undefined
  if (hourTotal > 0) peakHour = hours.indexOf(Math.max(...hours))
  // the persona is where most sessions start, by four windows of the day
  const windowSum = (from: number, to: number) => {
    let n = 0
    for (let h = from; h !== to; h = (h + 1) % 24) n += hours[h]!
    return n
  }
  const windows: [Insights['persona'], number][] = [
    ['early', windowSum(5, 11)],
    ['day', windowSum(11, 17)],
    ['evening', windowSum(17, 22)],
    ['night', windowSum(22, 5)],
  ]
  const persona = windows.reduce((a, b) => (b[1] > a[1] ? b : a))[0]
  const modelTotal = Object.values(s.models).reduce((a, b) => a + b, 0)
  const byName = new Map<string, { id: string; tokens: number }>()
  for (const [id, t] of Object.entries(s.models)) {
    const name = modelName(id)
    const cur = byName.get(name)
    if (cur) cur.tokens += t
    else byName.set(name, { id, tokens: t })
  }
  const models = [...byName.entries()]
    .map(([name, v]) => ({ id: v.id, name, tokens: v.tokens, share: modelTotal ? v.tokens / modelTotal : 0 }))
    .sort((a, b) => b.tokens - a.tokens)
    .slice(0, 4)
  const tools = Object.entries(s.tools)
    .map(([name, count]) => ({ name: name.startsWith('mcp__') ? name.split('__').slice(1).join(' · ') : name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5)
  const projects = Object.entries(s.projects)
    .map(([name, p]) => ({ name, ...p }))
    .sort((a, b) => b.messages - a.messages)
    .slice(0, 3)
  const groups = Object.entries(TOOL_GROUPS).map(([k, re]) => [
    k as Insights['archetype'],
    Object.entries(s.tools).reduce((n, [t, c]) => (re.test(t) ? n + c : n), 0),
  ]) as [Insights['archetype'], number][]
  const toolSum = Object.values(s.tools).reduce((a, b) => a + b, 0)
  const top = groups.reduce((a, b) => (b[1] > a[1] ? b : a))
  // few tool calls for the messages sent: mostly talking it through
  // both sides from the transcripts: the year's messages would dwarf a month of tool calls
  const archetype = toolSum === 0 || toolSum < s.transcriptMessages * 0.05 || top[1] === 0 ? 'conversationalist' : top[0]
  // a novel is about 90,000 words, some 120,000 tokens, counting only what Claude wrote
  const novels = Math.round(s.written / 120_000)
  return {
    year,
    sessions,
    messages,
    toolCalls,
    tokens,
    activeDays,
    calendar: { firstWeekday, levels },
    months,
    topMonth,
    busiestDay,
    streak,
    hours,
    peakHour,
    persona,
    models,
    tools,
    projects,
    longest: s.longest,
    archetype,
    novels,
    gap,
  }
}

/** 1234 -> 1.2K, 3400000 -> 3.4M, 1200000000 -> 1.2B; under 10,000 with a thousands comma. */
export function compact(n: number): string {
  const r = (v: number) => (v >= 100 ? String(Math.round(v)) : v.toFixed(1).replace(/\.0$/, ''))
  if (n >= 1e9) return `${r(n / 1e9)}B`
  if (n >= 1e6) return `${r(n / 1e6)}M`
  if (n >= 1e4) return `${r(n / 1e3)}K`
  return Math.round(n).toLocaleString('en-US')
}

export function duration(ms: number): string {
  const m = Math.round(ms / 60_000)
  if (m < 60) return `${m}m`
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}
