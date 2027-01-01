// Run with: claude plugin test ui/wrapped
import { describe, expect, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import { addLines, compact, duration, insights, localDate, mergeYear, modelName, newFileAgg, parseStatsCache, repoName } from '../hooks/stats.ts'
import { bigText, bigWidth } from '../hooks/font.ts'

const Y = 2026
const ts = (date: string, hh = 10, mm = 0) => new Date(`${date}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00`).toISOString()
const user = (t: string, cwd = '/work/alpha') => JSON.stringify({ type: 'user', timestamp: t, cwd, message: { role: 'user', content: 'go' } })
const assistant = (t: string, model: string, tools: string[] = [], usage = { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 300, cache_creation_input_tokens: 4000 }) =>
  JSON.stringify({
    type: 'assistant',
    timestamp: t,
    message: { model, role: 'assistant', content: [{ type: 'text', text: 'ok' }, ...tools.map((name, i) => ({ type: 'tool_use', id: `t${i}`, name, input: {} }))], usage },
  })

const CACHE = JSON.stringify({
  version: 5,
  lastComputedDate: '2026-12-10',
  dailyActivity: [
    { date: '2025-12-31', messageCount: 999, sessionCount: 9, toolCallCount: 9 },
    { date: '2026-03-02', messageCount: 40, sessionCount: 2, toolCallCount: 12 },
    { date: '2026-03-03', messageCount: 10, sessionCount: 1, toolCallCount: 3 },
    { date: '2026-03-04', messageCount: 6, sessionCount: 1, toolCallCount: 1 },
    { date: '2026-10-11', messageCount: 236, sessionCount: 4, toolCallCount: 80 },
    { date: 'bad', messageCount: 1 },
  ],
  dailyModelTokens: [
    { date: '2026-03-02', tokensByModel: { 'claude-opus-5-5': 900_000, 'claude-sonnet-5-5': 100_000 } },
    { date: '2026-10-11', tokensByModel: { 'claude-opus-5-5': 2_000_000 } },
  ],
  hourCounts: { '22': 5, '23': 3, '10': 1 },
  longestSession: { sessionId: 'x', duration: 5_400_000, messageCount: 120, timestamp: '2026-10-11T22:00:00Z' },
  totalSessions: 8,
  modelUsage: {
    'claude-opus-5-5': { inputTokens: 0, outputTokens: 2, cacheReadInputTokens: 98, cacheCreationInputTokens: 0 },
    'claude-sonnet-5-5': { inputTokens: 40, outputTokens: 10, cacheReadInputTokens: 50, cacheCreationInputTokens: 0 },
  },
})

describe('stats', () => {
  test('counts transcript lines the way /stats does, skipping other years and non-messages', () => {
    const agg = newFileAgg()
    const text = [
      user(ts('2026-12-11', 9)),
      assistant(ts('2026-12-11', 9, 1), 'claude-opus-5-5', ['Bash', 'Read']),
      JSON.stringify({ type: 'summary', summary: 'x' }),
      user(ts('2025-06-01')),
      'not json',
      assistant(ts('2026-12-11', 9, 5), '<synthetic>'),
    ].join('\n')
    // the chunk ends mid-line: the tail waits for the next one
    const tail = addLines(agg, `${text}\n${user(ts('2026-12-11', 9, 9)).slice(0, 30)}`, Y)
    expect(tail.length).toBe(30)
    const day = agg.days['2026-12-11']!
    expect(day).toEqual({ messages: 3, sessions: 1, tools: 2, tokens: 4330 })
    expect(agg.tools).toEqual({ Bash: 1, Read: 1 })
    expect(agg.project).toBe('/work/alpha')
    expect(agg.startHour).toBe(9)
  })

  test('JSON with spaces after the colons still counts', () => {
    const agg = newFileAgg()
    addLines(agg, `${JSON.stringify(JSON.parse(user(ts('2026-05-05'))), null, 0).replace(/":"/g, '": "')}\n`, Y)
    expect(agg.days['2026-05-05']?.messages).toBe(1)
  })

  test('the cache wins up to lastComputedDate, transcripts add the days after it and the tools', () => {
    const cache = parseStatsCache(CACHE)!
    expect(cache.dailyActivity.length).toBe(5)
    const old = newFileAgg()
    // a day the cache already has: its counts are not added twice, its tools still are
    addLines(old, `${user(ts('2026-10-11', 21))}\n${assistant(ts('2026-10-11', 21, 2), 'claude-opus-5-5', ['Edit'])}\n`, Y)
    const recent = newFileAgg()
    addLines(recent, `${user(ts('2026-12-11', 23), '/work/beta')}\n${assistant(ts('2026-12-11', 23, 30), 'claude-haiku-5-5', ['Bash', 'Bash'])}\n`, Y)
    const year = mergeYear(Y, cache, [old, recent])
    expect(year.days['2025-12-31']).toBeUndefined()
    expect(year.days['2026-10-11']!.messages).toBe(236)
    expect(year.days['2026-12-11']).toEqual({ messages: 2, sessions: 1, tools: 2, tokens: 4330 })
    expect(year.tools).toEqual({ Edit: 1, Bash: 2 })
    expect(Object.keys(year.projects).sort()).toEqual(['alpha', 'beta'])
    // the cache keeps more session starts by hour than the transcripts: its hours stand
    expect(year.hours[22]).toBe(5)
    expect(year.longest).toEqual({ ms: 5_400_000, messages: 120, date: '2026-10-11' })

    const ins = insights(year, '2026-12-12')
    expect(ins.messages).toBe(40 + 10 + 6 + 236 + 2)
    expect(ins.sessions).toBe(2 + 1 + 1 + 4 + 1)
    expect(ins.activeDays).toBe(5)
    expect(ins.streak).toBe(3)
    expect(ins.busiestDay).toEqual({ date: '2026-10-11', messages: 236, sessions: 4 })
    expect(ins.topMonth).toEqual({ month: 9, messages: 236 })
    expect(ins.peakHour).toBe(22)
    expect(ins.persona).toBe('night')
    expect(ins.models[0]!.name).toBe('Opus 5.5')
    expect(ins.tools[0]).toEqual({ name: 'Bash', count: 2 })
    expect(ins.calendar.levels.length).toBe(365)
    expect(ins.calendar.levels[283]).toBe(4)
    // tool calls against the transcripts' own messages (3 calls in 4 lines), not the whole year's
    expect(ins.archetype).toBe('operator')
    // novels count only what Claude wrote: year tokens per model times its output share (haiku: the average)
    expect(Math.round(year.written)).toBe(Math.round(2_900_000 * 0.02 + 100_000 * 0.1 + 4330 * 0.06))
    expect(ins.novels).toBe(1)
    // March 5 to October 10 is empty between two active days: shown as lost data
    expect(ins.gap).toEqual({ from: '2026-03-05', to: '2026-10-10', days: 220 })
  })

  test('worktrees count as their repo', () => {
    // a live worktree: its .git file names the repo
    expect(repoName('/Users/me/conductor/x/character-select-3d-load-cd2af3', 'gitdir: /Users/me/code/chaos-monkey/.git/worktrees/character-select-3d-load-cd2af3\n')).toBe('chaos-monkey')
    expect(repoName('C:\\w\\fix-a1b2c3', 'gitdir: C:/code/claude-code-templates/.git/worktrees/fix-a1b2c3')).toBe('claude-code-templates')
    // gone: the path decides
    expect(repoName('/Users/me/code/claude-code-templates/.claude/worktrees/levantar-server-994706')).toBe('claude-code-templates')
    expect(repoName('/Users/me/code/app/.worktrees/feat')).toBe('app')
    expect(repoName('/Users/me/.claude-worktrees/chaos-monkey/forest-sequoia-scenario-6be5d7')).toBe('chaos-monkey')
    expect(repoName('/Users/me/conductor/workspaces/chaos-monkey/lima')).toBe('chaos-monkey')
    expect(repoName('/Users/me/code/claude-code-templates/')).toBe('claude-code-templates')
    // a submodule's .git file is not a worktree
    expect(repoName('/r/app/vendor/lib', 'gitdir: ../../.git/modules/lib')).toBe('lib')

    const a = newFileAgg()
    addLines(a, `${user(ts('2026-12-10', 10), '/c/claude-code-templates/.claude/worktrees/one')}\n`, Y)
    const b = newFileAgg()
    addLines(b, `${user(ts('2026-12-10', 11), '/w/two-abc123')}\n${user(ts('2026-12-10', 11, 1), '/w/two-abc123')}\n`, Y)
    const year = mergeYear(Y, undefined, [a, b], { '/w/two-abc123': 'gitdir: /c/claude-code-templates/.git/worktrees/two-abc123' })
    expect(year.projects).toEqual({ 'claude-code-templates': { sessions: 2, messages: 3 } })
  })

  test('nothing to read is an empty year, never a throw', () => {
    expect(parseStatsCache('{oops')).toBeUndefined()
    const ins = insights(mergeYear(Y, undefined, []), '2026-12-12')
    expect(ins.messages).toBe(0)
    expect(ins.peakHour).toBeUndefined()
    expect(ins.models).toEqual([])
  })

  test('names, numbers and the big font', () => {
    expect(modelName('claude-opus-5-5')).toBe('Opus 5.5')
    expect(modelName('claude-sonnet-4-5-20250929')).toBe('Sonnet 4.5')
    expect(modelName('claude-3-5-haiku-20241022')).toBe('Haiku 3.5')
    expect(modelName('gpt-x')).toBe('gpt-x')
    expect(compact(1234)).toBe('1,234')
    expect(compact(12_345)).toBe('12.3K')
    expect(compact(587_000_000)).toBe('587M')
    expect(compact(1_234_000_000)).toBe('1.2B')
    expect(duration(10_260_000)).toBe('2h 51m')
    expect(localDate(new Date(2026, 0, 2, 23).getTime())).toBe('2026-01-02')
    const rows = bigText('12.3K')
    expect(rows.length).toBe(5)
    expect(new Set(rows.map(r => r.length)).size).toBe(1)
    expect(bigWidth('2026', 2)).toBe(bigWidth('2026') * 2)
    // no plain spaces: Claude Desktop would collapse them
    expect(rows.join('').includes(' ')).toBe(false)
  })
})

const PANE_PROPS = { title: 'Wrapped 2026', isFocused: true, bodyColumns: 158, placement: 'full' as const, scroll: { offset: 0, bodyRows: 44 }, view: {} }

function fakeHost(on: On, opened: unknown[]) {
  on('ui.open', (_$, e) => {
    opened.push(e)
    return { value: { isPlaced: true as const } }
  })
  on('ui.close', () => ({ value: undefined }))
  on('ui.invalidate', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('session.info', () => ({ value: { transcriptPath: '/home/u/.claude/projects/-work-alpha/s1.jsonl' } }))
  on('process.hookEnv', () => ({ value: {} }))
  on('fs.read', (_$, e) => (e.path === '/home/u/.claude/stats-cache.json' ? { value: CACHE } : { deny: 'ENOENT' }))
  on('fs.list', () => ({ value: [] }))
}

describe('the pane', () => {
  for (const surface of ['terminal', 'desktop'] as const) {
    test(`${surface}: /wrapped opens a full-window pane drawn by the deck Client with plain props`, async ($, on) => {
      const opened: unknown[] = []
      fakeHost(on, opened)
      await $.command.run({ command: 'wrapped', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 160 } })
      const open = opened[0] as { id: string; placement?: string; closeOnEscape?: boolean }
      expect(open.id).toBe('wrapped')
      expect(open.placement).toBe('full')
      expect(open.closeOnEscape).toBe(true)
      const ui = await $.ui.mount({ plugin: 'wrapped', surface, component: 'Pane', requestId: 'wrapped', props: PANE_PROPS })
      await ui.redraw()
      const client = await ui.find({ key: 'deck' })
      expect(client).toBeDefined()
      expect(client!.props.module).toBe('hooks/deck.tsx')
      expect(JSON.stringify(client!.props.props)).toContain('"year"')
      await ui.unmount()
    })
  }

  test('/wrapped side asks for the side pane, not the whole window', async ($, on) => {
    const opened: unknown[] = []
    fakeHost(on, opened)
    await $.command.run({ command: 'wrapped', args: 'side', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 200 } })
    const open = opened[0] as { placement?: string; columns?: number }
    expect(open.placement).toBeUndefined()
    expect(open.columns).toBe(64)
  })
})
