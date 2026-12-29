import { expect, mock, test } from 'claude-code/testing'
import type { On, PromptOrigin, SessionRateLimit } from 'claude-code'

import type { Lifetime } from '../types'

const PANE = {
  plugin: 'info-plus',
  component: 'Pane',
  requestId: 'info',
  props: { title: 'Info+', isFocused: false, bodyColumns: 36, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const

const BAND = { plugin: 'info-plus', component: 'AbovePrompt', requestId: 'band', props: { bodyColumns: 160, hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, scroll: { offset: 0, bodyRows: 10 }, view: {} } } as const

const NOW = Date.parse('2026-01-15T12:00:00Z')
const HOUR = 3_600_000

// Values that carry a version, as $.state and $.store keep them.
class Values {
  kept = new Map<string, { value: any; version: number }>()
  constructor(start: Record<string, unknown> = {}) {
    for (const [key, value] of Object.entries(start)) this.set(key, value)
  }
  get(key: string) {
    return this.kept.get(key) ?? { value: undefined, version: 0 }
  }
  set(key: string, value: unknown, ifVersion?: number) {
    const { version } = this.get(key)
    if (ifVersion !== undefined && ifVersion !== version) return { isSet: false as const, version }
    this.kept.set(key, { value, version: version + 1 })
    return { isSet: true as const, version: version + 1 }
  }
}

type Engine = {
  id: string
  cost: number
  context: { tokens?: number; window: number; percent?: number }
  startedAt: number
  limits: SessionRateLimit[]
  /** What the person set to compact at, and whether that is on at all. */
  compact: { size: number; isOn: boolean }
  logged: string[]
  /** Where the session draws. */
  surfaces: ('terminal' | 'desktop' | 'mobile' | 'vscode')[]
  /** How many times the mod opened its pane. */
  opened: number
  /** Whether a pane can be shown at all. Where it can, the command says nothing. */
  canPlace: boolean
  /** Whether the pane is on screen. */
  isShown: boolean
  /** The mod's $.store, which every session shares. */
  store: Values
  /** The mod's $.state, which Claude Code empties at a /clear and a resume. */
  state: Values
  clock: ReturnType<typeof mock.clock>
  env: Record<string, string | undefined>
  /** The one call that fails: an event, and for the store its key. */
  failing?: string
  /** The project's folder, whether git keeps it, and the code in it: lines by path. */
  project: { root: string; isGit: boolean; files: Record<string, number>; exitCode?: number }
  /** Each time git was asked for them. */
  counted: { argv: readonly string[]; cwd?: string }[]
  /** What a write to the store waits for. */
  held?: Promise<void>
}

// What stands in for Claude Code beneath the mod. A test moves the session by changing
// `id` and `cost`, as a /clear or a resume does, and then raising the event. A test's own
// answer to one of these events is registered before this, so that it comes first.
function engine(on: On, { stored, files = {}, now = NOW }: { stored?: Record<string, unknown>; files?: Record<string, string>; now?: number } = {}): Engine {
  const it: Engine = {
    id: 'session-a',
    cost: 0,
    context: { window: 200_000 },
    startedAt: NOW,
    limits: [],
    compact: { size: 200_000, isOn: true },
    logged: [],
    opened: 0,
    surfaces: ['terminal'],
    canPlace: false,
    isShown: false,
    store: new Values(stored),
    state: new Values(),
    clock: mock.clock(on, { now }),
    // Not /home: on a Mac that is a network location to Claude Code, which won't look for git there.
    env: { HOME: '/Users/me' },
    project: { root: '/Users/me/work', isGit: true, files: {} },
    counted: [],
  }
  on('session.root', () => ({ value: it.project.root }))
  on('vcs.detect', () => (it.project.isGit ? { vcs: 'git', root: it.project.root, mainRoot: null, revision: null, branch: 'main', defaultBranch: 'main', remote: null } : null))
  on('process.run', (_$, e) => {
    it.counted.push({ argv: e.argv, cwd: e.init?.cwd })
    const stdout = Object.entries(it.project.files).map(([path, lines]) => `${path}\0${lines}\n`).join('')
    return { value: { exitCode: it.project.exitCode ?? (stdout === '' ? 1 : 0), stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('state.get', (_$, e) => ({ value: it.state.get(e.key) }) as any)
  on('state.set', (_$, e) => ({ value: it.state.set(e.key, e.value, e.ifVersion) }))
  on('store.get', (_$, e) => (e.isVersioned ? { value: it.store.get(e.key).value, version: it.store.get(e.key).version } : { value: it.store.get(e.key).value }) as any)
  on('store.set', async (_$, e) => {
    await it.held
    return it.failing === `store.set ${e.key}` ? { deny: 'busy' } : { value: it.store.set(e.key, e.value, e.ifVersion) }
  })
  on('session.id', () => ({ value: it.id }))
  on('session.usage', (_$, e) => {
    if (e.breakdown !== undefined && it.failing === 'session.usage breakdown') return { deny: 'busy' }
    // Of all that comes with a breakdown, what the mod reads.
    const { size, isOn } = it.compact
    const breakdown = { rawMaxTokens: size, isAutoCompactEnabled: isOn, autoCompactThreshold: isOn ? size - 33_000 : undefined }
    const context = { ...it.context, ...(e.breakdown === undefined ? {} : { breakdown }) }
    return { value: { startedAt: it.startedAt, context, rateLimits: it.limits, cost: { usd: it.cost } } } as any
  })
  on('fs.read', (_$, e) => {
    const name = Object.keys(files).find(one => e.path.endsWith(one))
    return name === undefined || it.failing === 'fs.read' ? { deny: 'no such file' } : { value: files[name]! }
  })
  on('env.get', (_$, e) => ({ value: it.env[e.name] }))
  on('fs.list', (_$, e) => {
    if (it.failing === 'fs.list') return { deny: 'busy' }
    // By its end, as the path of another system comes with this one's folder before it.
    const names = Object.keys(files).filter(one => e.path!.endsWith(one.slice(0, one.lastIndexOf('/'))))
    return { value: names.map(one => ({ name: one.slice(one.lastIndexOf('/') + 1), kind: 'file' as const, size: 1, mtimeMs: 0, isLink: false })) }
  })
  on('command.register', () => ({ value: { command: 'info' } }))
  on('ui.open', () => {
    it.opened++
    return { value: it.canPlace ? { isPlaced: true as const } : { isPlaced: false as const, reason: 'no surface' } }
  })
  on('ui.panes', () => ({ value: [{ id: 'info', title: 'Info+', isShown: it.isShown, isFocused: false, isPlaced: true }] }))
  on('session.surfaces', () => ({ value: it.surfaces }))
  on('ui.log', (_$, e) => {
    it.logged.push(e.text)
    return { value: undefined }
  })
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  // The kit lets a test answer a load only with a skip; the mod goes by the session's id.
  on('session.load', () => ({ skip: 'no conversation in a test' }))
  on('classic.SessionStart', () => ({}))
  on('ui.invalidate', () => ({ value: undefined }))
  on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
  on('session.measure', (_$, e) => ({ changed: e.changed }))
  on('turn.complete', (_$, e) => ({ text: e.answer }))
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  return it
}

const START = { cwd: '/', surface: 'terminal', isInteractive: true } as const

const turn = (model: string, agentId?: string) => ({
  answer: 'hi',
  durationMs: 1000,
  isAborted: false,
  turnId: 't1',
  reason: 'answer' as const,
  ...(agentId ? { agentId } : {}),
  usage: { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, model },
})

const prompt = (kind: 'composer' | 'bridge' | 'task-notification' | 'peer') => ({ text: 'hi', wait: false, origin: { kind } as PromptOrigin })

const run = (args: string) => ({
  command: 'info',
  args,
  origin: { kind: 'composer' as const },
  presentation: { isFullscreen: true, columns: 160 },
})

const limit = (kind: string, percentUsed: number, resetsAt = new Date(NOW + HOUR).toISOString()): SessionRateLimit => ({ kind, percentUsed, resetsAt })

const measured = (it: Engine, usd: number, limits: SessionRateLimit[] = it.limits) => {
  it.cost = usd
  it.limits = limits
  return { context: { tokens: 50_000, window: 200_000, percent: 25 }, rateLimits: limits, cost: { usd }, changed: ['cost' as const] }
}

test("a subagent's tokens count, but not as a reply", async ($, on) => {
  engine(on, { stored: { isDetailed: true } })
  await $.session.start(START)
  await $.turn.complete(turn('claude-opus-5-5'))
  await $.turn.complete(turn('claude-haiku-5-5', 'agent-1'))

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: '3000' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '1 · 1 all time' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'Opus 5.5' })).toBeDefined()
  await ui.unmount()
})

test('the balance has a link to the page that shows it, and a field to type it in', async ($, on) => {
  const it = engine(on)
  await $.session.start(START)

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const link = await ui.find({ type: 'Link', text: 'Add balance' })
  expect(link?.props.href).toBe('https://claude.ai/settings/usage')
  await ui.input({ key: 'balance', text: '12,78' })
  await ui.redraw()
  expect(await ui.find({ type: 'Text', text: 'Type an amount' })).toBeDefined()
  expect(it.store.get('credits').value).toBeUndefined()
  await ui.input({ key: 'balance', text: '$12.78' })
  await ui.redraw()
  expect(await ui.find({ type: 'Text', text: '$12.78' })).toBeDefined()
  expect(await ui.find({ type: 'Input' })).toBeUndefined()
  expect(it.store.get('credits').value.balanceUsd).toBe(12.78)

  await ui.press({ key: 'edit-balance' })
  await ui.redraw()
  expect(await ui.find({ type: 'Link' })).toBeDefined()
  await ui.input({ key: 'balance', text: '20' })
  await ui.redraw()
  expect(await ui.find({ type: 'Text', text: '$20.00' })).toBeDefined()
  expect(await ui.find({ type: 'Input' })).toBeUndefined()
  await ui.unmount()
})

test('while a balance is being typed the pane is not redrawn under it, and never stops for good', async ($, on) => {
  const it = engine(on)
  it.isShown = true
  await $.session.start(START)
  const drawn = () => it.state.get('shown').value.live.costUsd as number
  const spend = async (usd: number, ms: number) => {
    it.cost = usd
    await it.clock.advance(ms)
  }
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.input({ key: 'balance', text: '12', kind: 'change' })
  await spend(1, 6000)
  expect(drawn()).toBe(0)
  // Left there, or the pane closed, it goes on after a while.
  await it.clock.advance(6000)
  expect(drawn()).toBe(1)

  // So it does at once when the balance is set another way, which closes the field.
  await $.command.run(run('credits 5'))
  await ui.redraw()
  await ui.press({ key: 'edit-balance' })
  await ui.redraw()
  await ui.input({ key: 'balance', text: '1', kind: 'change' })
  await $.command.run(run('credits 12.78'))
  await ui.redraw()
  expect(await ui.find({ type: 'Input' })).toBeUndefined()
  await spend(2, 6000)
  expect(drawn()).toBe(2)
  await ui.unmount()
})

test('each widget can be made smaller or larger, and drawn as a bar or a circle', async ($, on) => {
  const it = engine(on)
  await $.session.start(START)
  await $.session.measure(measured(it, 1, [limit('five_hour', 10), limit('seven_day', 62)]))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const press = async (key: string) => {
    await ui.press({ key })
    await ui.redraw()
  }
  const ring = async (alt: string) => (await ui.findAll({ type: 'Svg' })).find(one => one.props.alt === alt)
  expect(await ui.find({ key: 'shape-five_hour' })).toBeUndefined()

  await press('customize')
  expect(await ring('Current session 10% used')).toBeUndefined()
  await press('shape-five_hour')
  expect((await ring('Current session 10% used'))?.props.width).toBe(56)
  await press('larger-five_hour')
  await press('larger-five_hour')
  expect((await ring('Current session 10% used'))?.props.width).toBe(104)
  // The others stay as they were.
  expect(await ring('Current week (all models) 62% used')).toBeUndefined()

  expect(await ring('Context window 25% used')).toBeDefined()
  await press('shape-context')
  expect(await ring('Context window 25% used')).toBeUndefined()
  await press('smaller-seven_day')
  expect(it.store.get('looks').value).toEqual({
    five_hour: { size: 'large', shape: 'ring' },
    context: { size: 'medium', shape: 'bar' },
    seven_day: { size: 'small', shape: 'bar' },
  })

  // Meanwhile the figures stand still, so that nothing moves under the pointer.
  await $.session.measure(measured(it, 2, [limit('five_hour', 55), limit('seven_day', 62)]))
  await ui.redraw()
  expect(await ring('Current session 10% used')).toBeDefined()
  await press('done')
  expect(await ring('Current session 55% used')).toBeDefined()
  await $.session.measure(measured(it, 2, [limit('five_hour', 10), limit('seven_day', 62)]))
  await ui.redraw()
  expect(await ui.find({ key: 'shape-five_hour' })).toBeUndefined()
  expect(await ring('Current session 10% used')).toBeDefined()
  await press('customize')
  await press('reset-looks')
  expect(it.store.get('looks').value).toEqual({})
  expect(await ring('Current session 10% used')).toBeUndefined()
  expect(await ring('Context window 25% used')).toBeDefined()

  // Left open, it ends by itself.
  await it.clock.advance(119_000)
  await ui.redraw()
  expect(await ui.find({ key: 'done' })).toBeDefined()
  await it.clock.advance(3000)
  await ui.redraw()
  expect(await ui.find({ key: 'done' })).toBeUndefined()
  await ui.unmount()
})

test('the look of the widgets is kept for the next session, and one that makes no sense is not used', async ($, on) => {
  engine(on, {
    stored: {
      looks: { context: { size: 'huge', shape: 'cube' }, tokens: { size: 'large', shape: 'ring' }, cost: { size: 'small' } },
      lifetime: { input: 30, output: 70, cacheRead: 0, cacheWrite: 0, messages: 0, replies: 0, sessions: 0, costUsd: 0, since: '', sessionCosts: {} },
    },
  })
  await $.session.start(START)
  for (const surface of ['desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const pie = (await ui.findAll({ type: 'Svg' })).find(one => one.props.alt === 'Tokens: Input 30%, Output 70%, Cache read 0%, Cache write 0%')
    expect(pie?.props.width).toBe(136)
    expect(await ui.find({ type: 'Text', text: '$0.00 · $0.00 all time' })).toBeDefined()
    await ui.unmount()
  }
  // The terminal draws no circles: the size holds, the shape is a bar.
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'customize' })
  await ui.redraw()
  expect(await ui.find({ key: 'larger-tokens' })).toBeDefined()
  expect(await ui.find({ key: 'shape-tokens' })).toBeUndefined()
  await ui.unmount()
})

const patch = (...lines: string[]) => [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines }]

test('lines of code are counted by language, from what the file tools really changed', async ($, on) => {
  let ran: unknown
  on('tool.call', () => ran as any)
  const it = engine(on)
  await $.session.start(START)
  const write = async (tool: 'Write' | 'Edit' | 'NotebookEdit', result: Record<string, unknown>, rest = {}) => {
    ran = { result, ...rest }
    await $.tool.call({ tool, file_path: '/x', content: '', old_string: '', new_string: '', notebook_path: '/x', new_source: '' } as any)
  }
  const edited = { oldString: '', newString: '', originalFile: '', userModified: false, replaceAll: false }
  await write('Write', { type: 'create', filePath: 'C:\\code\\app.js', content: 'a\nb\nc\n', structuredPatch: [], originalFile: null })
  await write('Write', { type: 'update', filePath: '/w/app.js', content: 'a\nX\nc\n', structuredPatch: patch(' a', '-b', '+X', ' c'), originalFile: 'a\nb\nc\n' })
  await write('Edit', { ...edited, filePath: '/w/main.py', structuredPatch: patch('+one', '+two', '-old') })
  await write('NotebookEdit', { new_source: 'x\ny\nz', old_source: 'x\ny', cell_type: 'code', language: 'python', edit_mode: 'replace', notebook_path: '/n.ipynb', original_file: '', updated_file: '' })
  await write('Write', { type: 'update', filePath: '/w/big.go', content: 'a\nb\nc\n', structuredPatch: [], originalFile: 'a\nold\n' })
  await write('Edit', { ...edited, filePath: '/w/big.rs', oldString: 'a\nb', newString: 'a\nc\nd', structuredPatch: [] })
  // None of these is code that was written.
  await write('Write', { type: 'update', filePath: '/w/unknown.go', content: 'a\nb\n', structuredPatch: [], originalFile: null })
  await write('Write', { type: 'create', filePath: '/w/README.md', content: 'words\n', structuredPatch: [], originalFile: null })
  await write('Edit', { ...edited, filePath: '/w/held.py', structuredPatch: patch('+held'), staged: true })
  await write('Edit', { ...edited, filePath: '/w/bad.py', structuredPatch: patch('+bad') }, { isError: true })
  ran = { deny: 'no' }
  await $.tool.call({ tool: 'Write', file_path: '/w/no.js', content: 'x' } as any)

  expect(it.store.get('lifetime').value.code).toEqual({ JavaScript: { added: 4, removed: 1 }, Python: { added: 3, removed: 1 }, Go: { added: 2, removed: 1 }, Rust: { added: 2, removed: 1 } })
  expect((await $.command.run(run(''))).text).toContain('Lines of code: +11 −4 (JavaScript 4, Python 3, Go 2, Rust 2) this session · +11 −4 (JavaScript 4, Python 3, Go 2, Rust 2) all time')
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    for (const text of ['Lines of code', 'JavaScript', 'Python', 'Added', 'Removed']) expect(await ui.find({ type: 'Text', text })).toBeDefined()
    await ui.unmount()
  }
})

test('lines a shell command writes count where Claude Code tells of them', async ($, on) => {
  let ran: unknown
  on('tool.call', () => ran as any)
  const it = engine(on)
  await $.session.start(START)
  const shell = async (command: string, bashEditDiff?: unknown, rest = {}) => {
    ran = { result: { stdout: '', stderr: '', interrupted: false, ...(bashEditDiff ? { bashEditDiff } : {}) }, ...rest }
    await $.tool.call({ tool: 'Bash', command } as any)
  }
  const diff = (files: Record<string, [number, number] | null>, more = {}) => ({
    files: [],
    moreFiles: 0,
    changedFiles: Object.keys(files),
    changedLines: Object.values(files).map(n => n && { added: n[0], removed: n[1] }),
    ...more,
  })
  await shell("cat > app.py <<'E'", diff({ '/w/app.py': [30, 2], '/w/README.md': [9, 9], '/w/big.js': null }))
  // What failed can have written all the same.
  await shell('sed -i s/a/b/ main.ts && false', diff({ '/w/main.ts': [4, 4] }), { isError: true })
  // Two side by side that bring the same comparison along are one.
  for (const command of ['a', 'b']) await shell(command, diff({ '/w/x.go': [5, 0] }, { shared: true }))
  // Some sessions name the files without their totals: the hunks have the lines.
  const hunks = [{ filePath: '/w/y.rs', hunks: patch('+a', '-b') }]
  await shell('c', { files: hunks, moreFiles: 0, changedFiles: ['/w/y.rs'] })
  await shell('c', { files: hunks, moreFiles: 0, changedFiles: ['/w/y.rs'], changedLines: [{ added: 1, removed: 1 }] })
  // No code of Claude's: none told of, another branch's, not known.
  await shell('ls')
  await shell('cd /w && git checkout -q other', diff({ '/w/app.py': [500, 500] }))
  await shell('git -C /w pull', diff({ '/w/app.py': [500, 500] }))
  await shell('d', diff({ '/w/app.py': [500, 500] }, { unavailable: true }))
  // A commit moves nothing.
  await shell('echo x >> app.py && git add -A && git commit -qm checkout', diff({ '/w/app.py': [1, 0] }))

  await it.clock.advance(1)
  expect(it.store.get('lifetime').value.code).toEqual({
    Python: { added: 31, removed: 2 },
    TypeScript: { added: 4, removed: 4 },
    Go: { added: 5, removed: 0 },
    Rust: { added: 2, removed: 2 },
  })
})

test('a weekly limit for one model goes by its name', async ($, on) => {
  const it = engine(on)
  await $.session.start(START)
  await $.session.measure(measured(it, 1, [limit('seven_day', 62), limit('seven_day_fable', 69)]))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: 'Current week (Fable)' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '69%' })).toBeDefined()
  await ui.unmount()
})

test('of two older copies the newer name is the one brought over', async ($, on) => {
  const saved = (costUsd: number) =>
    JSON.stringify({ lifetime: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, messages: 0, replies: 0, sessions: 1, costUsd, since: '2026-01-01T00:00:00Z', sessionCosts: { x: costUsd } } })
  const folder = '/Users/me/.claude/plugins/store'
  engine(on, { files: { [`${folder}/usage-panel_claude-usage-panel-b68933c2d13f.json`]: saved(7), [`${folder}/usage-dial_claude-usage-panel-88da9f564779.json`]: saved(9), [`${folder}/other_x-1.json`]: saved(99) } })
  await $.session.start(START)
  expect((await $.command.run(run(''))).text).toContain('$9.00 all time')
})

test('what Usage Dial saved is brought over, before what it had taken over itself', async ($, on) => {
  const saved = (costUsd: number, more = {}) =>
    JSON.stringify({ lifetime: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, messages: 0, replies: 0, sessions: 1, costUsd, since: '2026-01-01T00:00:00Z', sessionCosts: { x: costUsd }, isMoved: true }, ...more })
  const folder = '/Users/me/.claude/plugins/store'
  const it = engine(on, {
    files: {
      [`${folder}/usage-panel_claude-usage-panel-b68933c2d13f.json`]: saved(7),
      [`${folder}/usage-dial_claude-usage-panel-88da9f564779.json`]: saved(9),
      [`${folder}/usage-dial_usage-dial-0a1b2c3d4e5f.json`]: saved(11, { credits: { balanceUsd: 150.18, setAt: '2026-01-02T00:00:00Z', spentUsd: 0 }, looks: { cost: { size: 'small' } } }),
      [`${folder}/usage-dial_inline-ad0ee6be3616.json`]: saved(99),
    },
  })
  for (let start = 0; start < 2; start++) await $.session.start(START)
  expect((await $.command.run(run(''))).text).toContain('$11.00 all time')
  expect((await $.command.run(run('credits'))).text).toContain('$150.18 left')
  expect(it.store.get('looks').value).toEqual({ cost: { size: 'small' } })
})

const STORE = '/.claude/plugins/store'
const OLD = 'usage-panel_claude-usage-panel-b68933c2d13f.json'
const old = (more = {}) =>
  JSON.stringify({
    lifetime: { input: 700, output: 300, cacheRead: 0, cacheWrite: 0, messages: 9, replies: 8, sessions: 2, costUsd: 7, since: '2026-01-01T00:00:00Z', sessionCosts: { 'session-a': 2, x: 5 } },
    credits: { balanceUsd: 12.78, setAt: '2026-01-02T00:00:00Z', spentUsd: 2 },
    ...more,
  })

test('on Windows the old totals are found where HOME is another folder', async ($, on) => {
  const it = engine(on, { files: { [`C:\\Users\\me${STORE}/${OLD}`]: old() } })
  it.env = { HOME: 'H:/', USERPROFILE: 'C:\\Users\\me' }
  await $.session.start(START)
  expect((await $.command.run(run('credits'))).text).toContain('$10.78 left')
})

for (const event of ['fs.list', 'fs.read', 'store.set credits'])
  test(`old totals that do not come over because of a failed ${event} do at the next start, with what was counted since`, async ($, on) => {
    const it = engine(on, { files: { [`/Users/me${STORE}/${OLD}`]: old() } })
    it.failing = event
    it.cost = 3
    await $.session.start(START)
    await $.turn.complete(turn('claude-opus-5-5'))
    expect((await $.command.run(run(''))).text).toContain('$3.00 all time')

    it.failing = undefined
    for (let start = 0; start < 2; start++) await $.session.start(START)
    const { text } = await $.command.run(run(''))
    expect(text).toContain('$8.00 all time')
    expect(text).toContain('Sessions: 2')
    expect(it.store.get('lifetime').value.messages).toBe(9)
    expect(it.store.get('lifetime').value.replies).toBe(9)
    expect(it.store.get('credits').value.balanceUsd).toBe(12.78)
  })

test('a newer old file that is broken leaves the older one to be used', async ($, on) => {
  engine(on, { files: { [`/Users/me${STORE}/${OLD}`]: old(), [`/Users/me${STORE}/usage-dial_claude-usage-panel-88da9f564779.json`]: '' } })
  await $.session.start(START)
  expect((await $.command.run(run(''))).text).toContain('$7.00 all time')
})

test("a mod installed under the marketplace's old name does not take its own file for an old one", async ($, on) => {
  const files: Record<string, string> = {}
  const it = engine(on, { files })
  it.cost = 4
  await $.session.start(START)
  files[`/Users/me${STORE}/usage-dial_claude-usage-panel-88da9f564779.json`] = JSON.stringify({ lifetime: it.store.get('lifetime').value })
  await $.session.start(START)
  expect((await $.command.run(run(''))).text).toContain('$4.00 all time')
  expect(it.store.get('lifetime').value.sessions).toBe(1)
})

test("figures of the session before, come late, are not taken for the new one's", async ($, on) => {
  const it = engine(on, { stored: { credits: { balanceUsd: 100, setAt: '2026-01-02T00:00:00Z', spentUsd: 0 } } })
  await $.session.start(START)
  const late = measured(it, 10, [limit('five_hour', 100)])
  await $.session.measure(late)
  expect((await $.command.run(run(''))).text).toContain('$10.00 all time')
  const spent = it.store.get('credits').value.spentUsd

  it.id = 'session-b'
  it.cost = 0
  await $.session.measure(late)
  expect((await $.command.run(run(''))).text).toContain('$0.00 this session · $10.00 all time')
  expect(it.store.get('credits').value.spentUsd).toBe(spent)
})

test("Claude's edit does not wait for its lines to be counted", async ($, on) => {
  on('tool.call', () => ({ result: { type: 'create', filePath: '/w/a.js', content: 'a\n', structuredPatch: [], originalFile: null } }) as any)
  const it = engine(on)
  await $.session.start(START)
  let free = () => {}
  it.held = new Promise(done => (free = done))
  const ran = await $.tool.call({ tool: 'Write', file_path: '/w/a.js', content: 'a\n' } as any)
  expect(ran.deny).toBeUndefined()
  expect(it.store.get('lifetime').value.code?.JavaScript).toBeUndefined()
  free()
  await it.clock.advance(1)
  await $.session.end({ reason: 'prompt_input_exit', sessionId: 'session-a', resume: { id: 'session-a' } })
  expect(it.store.get('lifetime').value.code?.JavaScript).toEqual({ added: 1, removed: 0 })
})

test('an old file that cannot be read leaves a fresh start', async ($, on) => {
  engine(on, { files: { '/Users/me/.claude/plugins/store/usage-panel_claude-usage-panel-b68933c2d13f.json': '{ broken' } })
  await $.session.start(START)
  expect((await $.command.run(run(''))).text).toContain('$0.00 all time')
})

test('what was saved under the old name is brought over once', async ($, on) => {
  const old = {
    lifetime: { input: 700, output: 300, cacheRead: 0, cacheWrite: 0, messages: 9, replies: 8, sessions: 4, costUsd: 7, since: '2026-01-01T00:00:00Z', sessionCosts: { 'session-a': 2, x: 5 } },
    credits: { balanceUsd: 12.78, setAt: '2026-01-02T00:00:00Z', spentUsd: 2 },
  }
  const it = engine(on, { files: { '/Users/me/.claude/plugins/store/usage-panel_claude-usage-panel-b68933c2d13f.json': JSON.stringify(old) } })
  it.cost = 3
  await $.session.start(START)
  expect((await $.command.run(run('credits'))).text).toContain('$10.78 left')
  const { text } = await $.command.run(run(''))
  expect(text).toContain('$3.00 this session · $8.00 all time')
  expect(text).toContain('1000 all time')
  expect(text).toContain('Sessions: 4')

  // Later starts keep the new figures.
  await $.command.run(run('credits 50'))
  await $.session.start(START)
  expect((await $.command.run(run('credits'))).text).toContain('$50.00 left')
})

test('a limit says where it is heading, once there is enough of its window to go by', async ($, on) => {
  const it = engine(on)
  await $.session.start(START)
  const reads = async (kind: string, percent: number, hoursLeft: number) => {
    await $.session.measure(measured(it, 1, [limit(kind, percent, new Date(NOW + hoursLeft * HOUR).toISOString())]))
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    const texts = (await ui.findAll({ type: 'Text', text: /by reset|Lasts/ })).map(t => t.text)
    await ui.unmount()
    return texts.join()
  }
  expect(await reads('five_hour', 20, 3)).toBe('~50% by reset')
  expect(await reads('seven_day', 62, 54)).toBe('~91% by reset')
  expect(await reads('five_hour', 80, 3)).toBe('Lasts ~30m')
  expect(await reads('five_hour', 50, 3)).toBe('Lasts ~2h')
  // About as long as the window is no warning.
  expect(await reads('five_hour', 41, 3)).toBe('~100% by reset')
  expect(await reads('five_hour', 3, 4.8)).toBe('')
  expect(await reads('five_hour', 100, 3)).toBe('')
  expect(await reads('spend_limit', 50, 3)).toBe('')
})

test('the pane moves on by itself, and only when it has something new to say', async ($, on) => {
  const it = engine(on)
  it.isShown = true
  it.limits = [limit('five_hour', 40)]
  await $.session.start(START)
  const at = () => it.state.get('shown').version as number
  const reads = async (text: string) => {
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    const found = await ui.find({ type: 'Text', text })
    await ui.unmount()
    return found !== undefined
  }
  // Nothing happens: the app is asked to draw once a minute, for what is told to the minute.
  const first = at()
  await it.clock.advance(59_000)
  expect(at()).toBe(first)
  await it.clock.advance(1000)
  expect(at()).toBe(first + 1)
  expect(await reads('Resets in 59m')).toBe(true)

  // Claude works, and its cost climbs all the time: it shows within the second. Not for less than a cent.
  it.cost = 0.001
  await it.clock.advance(10_000)
  expect(at()).toBe(first + 1)
  for (let second = 1; second <= 20; second++) {
    it.cost = second
    await it.clock.advance(1000)
  }
  expect(at()).toBe(first + 21)

  // A limit that moves does too, with no reply here ending.
  it.limits = [limit('five_hour', 41)]
  await it.clock.advance(1000)
  expect(await reads('41%')).toBe(true)

  // A reply that ends shows at once.
  await $.turn.complete(turn('claude-opus-5-5'))
  expect(await reads('$20.00')).toBe(true)

  // Hidden, it rests until the minute.
  it.isShown = false
  it.cost = 40
  await it.clock.advance(5000)
  expect(await reads('$40.00')).toBe(false)
  await it.clock.advance(60_000)
  expect(await reads('$40.00')).toBe(true)
})

test('asked again at each step of a scroll, the pane answers the same, and a move of no rows asks for none', async ($, on) => {
  const it = engine(on)
  const moves: number[] = []
  on('ui.scroll', ($, e) => {
    moves.push(e.by)
    return {}
  })
  it.limits = [limit('five_hour', 40), limit('seven_day', 62, new Date(NOW + 54 * HOUR).toISOString())]
  await $.session.start(START)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const drawn = JSON.stringify(await ui.drawn())
  for (let offset = 1; offset < 6; offset++) {
    it.cost += 1
    await it.clock.advance(700)
    await ui.redraw({ ...PANE.props, scroll: { offset, bodyRows: 40 } } as any)
    expect(JSON.stringify(await ui.drawn())).toBe(drawn)
  }
  await ui.unmount()
})

test('while the person scrolls the figures stand still, and catch up after', async ($, on) => {
  const it = engine(on)
  on('ui.scroll', () => ({}))
  it.isShown = true
  await $.session.start(START)
  const at = () => it.state.get('shown').version as number
  const first = at()
  for (let step = 1; step <= 6; step++) {
    await $.ui.scroll({ component: 'Pane', requestId: 'info', by: 1 } as any)
    it.cost += 1
    await it.clock.advance(1000)
    expect(at()).toBe(first)
  }
  await it.clock.advance(2000)
  expect(at()).toBe(first + 1)
})

test('the countdown runs to the second by itself, with the pane left alone', async ($, on) => {
  // The countdown goes by the clock of the computer it is drawn on.
  const now = Date.now()
  const it = engine(on, { now })
  it.limits = [limit('five_hour', 40, new Date(now + 2 * HOUR + 30_500).toISOString()), limit('seven_day', 62, new Date(now + 54 * HOUR).toISOString())]
  await $.session.start(START)
  for (const surface of ['terminal', 'desktop'] as const) {
    it.state.set('view', { isDetailed: false, isEditing: false })
    const ui = await $.ui.mount({ ...PANE, surface })
    // The words stay until it says that it runs. The week is told by its day.
    expect(await ui.find({ type: 'Text', text: 'Resets in 2h 0m' })).toBeDefined()
    expect((await ui.findAll({ type: 'Client' })).length).toBe(1)
    await ui.advance(1000)
    await ui.redraw()
    expect(await ui.find({ type: 'Text', text: 'Resets in 2h 0m' })).toBeUndefined()
    const seconds = async () => Number(/^Resets in 2h 0m (\d\d)s$/.exec((await ui.find({ type: 'Text', text: /^Resets in 2h/, in: 'until-five_hour' }))?.text ?? '')?.[1])
    const drawn = it.state.get('shown').version
    const before = await seconds()
    expect(before).toBeGreaterThan(20)
    const until = Date.now() + 1100
    while (Date.now() < until) await Promise.resolve()
    await ui.advance(1000)
    expect(await seconds()).toBeLessThan(before)
    expect(it.state.get('shown').version).toBe(drawn)
    await ui.unmount()
  }
  // These have no such region.
  for (const surface of ['vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: 'Resets in 2h 0m' })).toBeDefined()
    await ui.unmount()
  }
})

test('where the countdown cannot run by itself, the pane counts the seconds', async ($, on) => {
  const it = engine(on)
  it.isShown = true
  it.limits = [limit('five_hour', 40)]
  await $.session.start(START)
  it.state.set('view', { isDetailed: false, isEditing: false, countdown: 'failed' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Client' })).toBeUndefined()
  for (const text of ['Resets in 59m 59s', 'Resets in 59m 58s', 'Resets in 59m 57s']) {
    await it.clock.advance(1000)
    await ui.redraw()
    expect(await ui.find({ type: 'Text', text })).toBeDefined()
  }
  // With no countdown to show, it is drawn once a minute again.
  it.limits = [limit('seven_day', 62, new Date(NOW + 54 * HOUR).toISOString())]
  await it.clock.advance(1000)
  const at = it.state.get('shown').version
  await it.clock.advance(30_000)
  expect(it.state.get('shown').version).toBe(at)
  await ui.unmount()
  // Loaded anew, it is tried again.
  await $.session.start(START)
  expect(it.state.get('view').value.countdown).toBeUndefined()
})

// The desktop app left out what was nested eight deep: every figure of the tables.
test('nothing the pane draws is nested deeper than the desktop app draws', async ($, on) => {
  const code = { TypeScript: { added: 166, removed: 96 } }
  const it = engine(on, { stored: { isDetailed: true, lifetime: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, messages: 0, replies: 0, sessions: 0, costUsd: 0, since: '2026-01-01T00:00:00Z', sessionCosts: {}, code } } })
  await $.session.start(START)
  await $.command.run(run('credits 5'))
  await $.session.measure(measured(it, 1, [limit('five_hour', 80), limit('seven_day', 62)]))
  await $.turn.complete(turn('claude-opus-5-5'))
  type Node = string | { type: string; children?: Node[] }
  const depth = (node: Node): number => (typeof node === 'string' ? 0 : 1 + Math.max(0, ...(node.children ?? []).map(depth)))
  // Above the message box what is drawn is one level further down.
  it.state.set('view', { isDetailed: true, isEditing: true })
  it.state.set('place', { line: 'usage', pane: 'usage' })
  for (const bodyColumns of [45, 90, 200]) {
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, bodyColumns } })
    expect(depth((await ui.drawn()) as Node)).toBeLessThanOrEqual(6)
    expect((await ui.findAll({ type: 'Text', text: '166' })).length).toBe(2)
    await ui.unmount()
  }
  for (const placement of ['dock', 'full', 'widget'] as const)
    for (const isCustomizing of [false, true]) {
      const ui = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, placement, bodyColumns: placement === 'full' ? 200 : 30 } })
      const button = await ui.find({ key: isCustomizing ? 'customize' : 'done' })
      if (button) {
        await ui.press({ key: isCustomizing ? 'customize' : 'done' })
        await ui.redraw()
      }
      expect(depth((await ui.drawn()) as Node)).toBeLessThanOrEqual(6)
      if (placement !== 'widget') expect((await ui.findAll({ type: 'Text', text: '166' })).length).toBe(2)
      await ui.unmount()
    }
})

test("a running turn's tokens show step by step, and count once when it ends", async ($, on) => {
  const usage = turn('claude-opus-5-5').usage
  on('turn.step', async function* (_$, e) {
    return { turnId: e.turnId, index: e.index, answer: 'hi', toolUses: [], stopReason: 'end_turn', usage }
  })
  engine(on)
  await $.session.start(START)
  const tokens = async () => /Tokens: (.*)/.exec((await $.command.run(run(''))).text ?? '')?.[1]
  const step = async (index: number, agentId?: string) => {
    for await (const _ of $.turn.step({ turnId: agentId ?? 't1', index, model: 'claude-opus-5-5', messageCount: 1, ...(agentId ? { agentId } : {}) })) {
    }
  }
  await step(0)
  expect(await tokens()).toBe('1500 this session · 1500 all time')
  await step(1)
  await step(0, 'agent-1')
  expect(await tokens()).toBe('4500 this session · 4500 all time')
  const whole = turn('claude-opus-5-5')
  await $.turn.complete({ ...whole, usage: { ...usage, input_tokens: 2000, output_tokens: 1000 } })
  expect(await tokens()).toBe('4500 this session · 4500 all time')
  await $.turn.complete(turn('claude-opus-5-5', 'agent-1'))
  expect(await tokens()).toBe('4500 this session · 4500 all time')
})

test('cost per reply leaves out what was spent before the mod was there', async ($, on) => {
  const it = engine(on, { stored: { isDetailed: true } })
  it.cost = 8
  await $.session.start(START)
  await $.command.run(run(''))
  await $.turn.complete(turn('claude-opus-5-5'))
  await $.turn.complete(turn('claude-opus-5-5'))
  await $.session.measure(measured(it, 9))

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: '$0.50' })).toBeDefined()
  await ui.unmount()
})

test('a finished turn adds its tokens to the session and lifetime totals on every surface', async ($, on) => {
  engine(on, { stored: { isDetailed: true } })
  await $.session.start(START)
  await $.turn.complete(turn('claude-opus-5-5'))

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: 'All time' })).toBeDefined()
    // Text matches by substring: the session total, the all-time total and "1500 tokens" for the last reply.
    expect((await ui.findAll({ type: 'Text', text: '1500' })).length).toBe(3)
    expect(await ui.find({ type: 'Text', text: 'Opus 5.5' })).toBeDefined()
    await ui.unmount()
  }
})

test('the pane has its sections, with the details a press away and remembered', async ($, on) => {
  const it = engine(on)
  await $.session.start(START)

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  for (const text of ['Context window', 'Plan usage', 'Usage credits', 'Cost', 'Tokens', 'This session', 'All time', 'Estimate at API rates'])
    expect(await ui.find({ type: 'Text', text })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'Your messages' })).toBeUndefined()
  await ui.press({ key: 'details' })
  await ui.redraw()
  expect(await ui.find({ type: 'Text', text: 'Your messages' })).toBeDefined()
  expect(it.store.get('isDetailed').value).toBe(true)
  await ui.unmount()
})

test("all-time cost is the sum of each session's own total, so repeats and reloads never double it", async ($, on) => {
  const it = engine(on, { stored: { isDetailed: true } })
  await $.session.start(START)
  await $.session.measure(measured(it, 2.5, [limit('five_hour', 40)]))
  await $.session.measure(measured(it, 2.5))
  await $.session.start(START) // a reload of the mod
  await $.session.measure(measured(it, 4))

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // This session, all time and the average per session.
  expect((await ui.findAll({ type: 'Text', text: '$4.00' })).length).toBe(3)
  expect(await ui.find({ type: 'Text', text: '40%' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '25%' })).toBeDefined()
  await ui.unmount()
  expect((await $.command.run(run(''))).text).toContain('Sessions: 1')
})

test('a /clear starts the session over and keeps the totals, the balance and the start time', async ($, on) => {
  const it = engine(on, { stored: { isDetailed: true } })
  await $.session.start(START)
  await $.command.run(run('credits 12.78'))
  await $.turn.complete(turn('claude-opus-5-5'))
  await $.session.measure(measured(it, 2))

  // Claude Code empties the mod's state here and raises no session.start.
  await $.session.end({ reason: 'clear', sessionId: 'session-a', resume: { id: 'session-a' } })
  it.state = new Values()
  it.id = 'session-b'
  it.cost = 0
  it.startedAt = NOW - 2 * HOUR
  await $.session.load({ messages: [] })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: '$12.78' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '2h 0m ago' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '0 · 1 all time' })).toBeDefined()
  await ui.unmount()

  const { text } = await $.command.run(run(''))
  expect(text).toContain('$0.00 this session · $2.00 all time')
  expect(text).toContain('Tokens: 0 this session · 1500 all time')
  expect(text).toContain('Sessions: 2')
})

test('where only SessionStart tells of a /clear, the balance and totals still come back', async ($, on) => {
  const it = engine(on, { stored: { isDetailed: true } })
  await $.session.start(START)
  await $.command.run(run('credits 12.78'))
  await $.turn.complete(turn('claude-opus-5-5'))
  it.state = new Values()
  it.id = 'session-b'
  await $.classic.SessionStart({ source: 'clear' })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: '$12.78' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '0 · 1 all time' })).toBeDefined()
  await ui.unmount()
})

test('the pane opens by itself once, and only where it docks beside the conversation', async ($, on) => {
  const it = engine(on)
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box />
  })
  await $.session.start(START)
  expect(it.opened).toBe(0)

  const draw = async (surface: 'terminal' | 'desktop', viewport?: { columns: number; rows: number; isFullscreen?: boolean }) => {
    const ui = await $.ui.mount({ ...BAND, surface, viewport })
    await ui.unmount()
  }
  await draw('terminal', { columns: 180, rows: 50, isFullscreen: false })
  await draw('terminal')
  expect(it.opened).toBe(0)
  await draw('terminal', { columns: 180, rows: 50, isFullscreen: true })
  await draw('terminal', { columns: 160, rows: 50, isFullscreen: true })
  await draw('desktop')
  expect(it.opened).toBe(1)
})

test('in the desktop app it is a line above the message box, which opens into everything', async ($, on) => {
  const it = engine(on, { stored: { credits: { balanceUsd: 12.78, setAt: '2026-01-01T00:00:00Z', spentUsd: 0 } } })
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box key="none" />
  })
  it.surfaces = ['desktop']
  await $.session.start(START)
  await $.session.measure(measured(it, 2, [limit('five_hour', 40), limit('seven_day', 62, new Date(NOW + 54 * HOUR).toISOString())]))
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, bodyColumns: 92 } })
  const texts = async () => (await ui.findAll({ type: 'Text' })).map(found => found.text)

  // The page says that it is about the code too, where there is room to.
  expect(JSON.stringify(await ui.drawn())).toContain('"Usage & Code"')

  // No pane, so no tab.
  expect(it.opened).toBe(0)
  expect(await texts()).toEqual(['Context 25%', 'Session 40% · 1h 0m', 'Week 62%', '$2.00'])
  // Seen without a pane too, it is kept up to date.
  it.cost = 3
  await it.clock.advance(1000)
  await ui.redraw()
  expect(await texts()).toContain('$3.00')

  await ui.press({ key: 'open-usage' })
  await ui.redraw()
  for (const text of ['Context window', 'Current session', 'Usage credits', 'Tokens', 'Lines of code']) expect(await ui.find({ type: 'Text', text })).toBeDefined()
  await ui.press({ key: 'customize' })
  await ui.redraw()
  expect(await ui.find({ key: 'done' })).toBeDefined()
  await ui.press({ key: 'close' })
  await ui.redraw()
  expect(await texts()).toHaveLength(4)

  // The command opens it and folds it up, with nothing said in the chat.
  expect((await $.command.run(run(''))).text).toBeUndefined()
  await ui.redraw()
  expect(await ui.find({ key: 'done' })).toBeUndefined()
  expect(await ui.find({ key: 'customize' })).toBeDefined()
  await $.command.run(run(''))
  await ui.redraw()
  expect(await texts()).toHaveLength(4)
  expect(it.opened).toBe(0)

  // The side panel is there for whoever wants it.
  it.canPlace = true
  await $.command.run(run(''))
  await ui.redraw()
  await ui.press({ key: 'dock' })
  await ui.redraw()
  expect(it.opened).toBe(1)
  expect(await texts()).toHaveLength(4)

  // It gives way to a survey, and to being folded away.
  await ui.redraw({ ...BAND.props, hasSurvey: true } as any)
  expect(await texts()).toHaveLength(0)
  await ui.unmount()

  // Where there is little room, the least needed is left out.
  const narrow = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, bodyColumns: 45 } })
  expect((await narrow.findAll({ type: 'Text' })).map(found => found.text)).toEqual(['Session 40%', 'Week 62%'])
  expect(JSON.stringify(await narrow.drawn())).toContain('"Usage"')
  await narrow.unmount()

  // The cents of a large cost go before the time left does.
  it.cost = 148.72
  it.context = { tokens: 50_000, window: 200_000, percent: 25 }
  await it.clock.advance(3000)
  const large = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, bodyColumns: 92 } })
  expect((await large.findAll({ type: 'Text' })).map(found => found.text)).toEqual(['Context 25%', 'Session 40% · 59m', 'Week 62%', '$148.72'])
  await large.unmount()
  const less = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, bodyColumns: 89 } })
  expect((await less.findAll({ type: 'Text' })).map(found => found.text)).toEqual(['Context 25%', 'Session 40% · 59m', 'Week 62%', '$149'])
  await less.unmount()
})

test('above the prompt and as a widget, the pane is a few rows', async ($, on) => {
  const it = engine(on)
  await $.session.start(START)
  await $.command.run(run('credits 5'))
  await $.session.measure(measured(it, 2, [limit('five_hour', 40), limit('seven_day', 91.5), limit('spend_limit', 130)]))

  const inline = await $.ui.mount({ ...PANE, surface: 'terminal', props: { ...PANE.props, placement: 'inline' } })
  for (const text of ['Context', '25%', 'Session', '40% · 1h 0m', 'Week', '91.5%', 'Spend', '130%', '$2.00 · $2.00 all time', '$5.00'])
    expect(await inline.find({ type: 'Text', text })).toBeDefined()
  expect(await inline.find({ type: 'Text', text: 'Cache read' })).toBeUndefined()
  await inline.unmount()

  const glance = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, placement: 'widget' } })
  for (const text of ['Context', '25%', 'Session', '40%', '1h 0m', 'Week', '91.5%', 'Spend', '130%', '$2.00', 'All time', '$5.00'])
    expect(await glance.find({ type: 'Text', text })).toBeDefined()
  expect((await glance.findAll({ type: 'Svg' })).length).toBe(4)
  // A press may not reach a widget, so it offers none.
  expect(await glance.find({ type: 'Button' })).toBeUndefined()
  expect(await glance.find({ type: 'Text', text: 'Cache read' })).toBeUndefined()
  await glance.unmount()
})

test('the widget draws bars once every gauge was turned into one', async ($, on) => {
  const it = engine(on, { stored: { looks: { context: { size: 'medium', shape: 'bar' } } } })
  await $.session.start(START)
  await $.session.measure(measured(it, 2, [limit('five_hour', 40)]))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, placement: 'widget' } })
  expect(await ui.find({ type: 'Svg' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: '40% · 1h 0m' })).toBeDefined()
  await ui.unmount()
})

test("the command's answers stay out of the conversation Claude reads", async ($, on) => {
  engine(on)
  await $.session.start(START)
  for (const args of ['', 'credits', 'credits 5', 'credits x', 'help'])
    expect((await $.command.run(run(args))).isTextDisplayOnly).toBe(true)
})

test('a resumed session goes on from its own counts, is not counted again and spends no credits', async ($, on) => {
  const it = engine(on)
  await $.session.start(START)
  await $.command.run(run('credits 50'))
  await $.turn.complete(turn('claude-opus-5-5'))
  await $.session.measure(measured(it, 10))

  it.state = new Values()
  it.id = 'session-b'
  it.cost = 0
  await $.session.load({ messages: [] })
  await $.session.measure(measured(it, 1, [limit('five_hour', 100)]))

  // Back to the first, whose cost comes back with it while the limit is used up.
  it.state = new Values()
  it.id = 'session-a'
  it.cost = 10
  await $.session.load({ id: 'session-a' })
  await $.turn.complete(turn('claude-opus-5-5'))
  await $.session.measure(measured(it, 12))

  const { text } = await $.command.run(run(''))
  expect(text).toContain('$12.00 this session · $13.00 all time')
  expect(text).toContain('Tokens: 3000 this session · 3000 all time')
  expect(text).toContain('Replies: 2 · Sessions: 2')
  // $1 in the second session and $2 after the resume, not the $9 between the two sessions.
  expect((await $.command.run(run('credits'))).text).toContain('About $47.00 left')
})

test('an event that comes before the mod hears of the new session still counts for it', async ($, on) => {
  const it = engine(on)
  await $.session.start(START)
  await $.turn.complete(turn('claude-opus-5-5'))
  it.state = new Values()
  it.id = 'session-b'
  await $.turn.complete(turn('claude-opus-5-5'))

  expect((await $.command.run(run(''))).text).toContain('Tokens: 1500 this session · 3000 all time')
})

test('what is spent after the last measurement is saved when the session ends', async ($, on) => {
  const it = engine(on)
  await $.session.start(START)
  await $.session.measure(measured(it, 1))
  it.cost = 1.5
  await $.session.end({ reason: 'prompt_input_exit', sessionId: 'session-a', resume: { id: 'session-a' } })

  expect(it.store.get('lifetime').value.costUsd).toBe(1.5)
})

test('a count another session saves between this one\'s read and write is kept', async ($, on) => {
  let meddle: (() => void) | undefined
  on('store.get', { key: /./ }, async (_$, e, next) => {
    const read = await next(e)
    if (e.key === 'lifetime') {
      meddle?.()
      meddle = undefined
    }
    return read
  })
  const it = engine(on)
  await $.session.start(START)

  const other = (add: Partial<Lifetime>) => () => {
    const { value } = it.store.get('lifetime')
    it.store.set('lifetime', { ...value, ...add })
  }
  meddle = other({ input: 70_000 })
  await $.turn.complete(turn('claude-opus-5-5'))
  expect(it.store.get('lifetime').value.input).toBe(71_000)

  meddle = other({ sessionCosts: { 'session-a': 0, other: 5 }, costUsd: 5 })
  await $.session.measure(measured(it, 3))
  expect(it.store.get('lifetime').value.costUsd).toBe(8)
  expect(it.logged).toEqual([])
})

test("only the person's own prompts are their messages", async ($, on) => {
  on('prompt.submit', { text: 'dropped' }, () => ({ drop: 'no' }))
  engine(on)
  await $.session.start(START)
  for (const kind of ['composer', 'bridge', 'task-notification', 'peer'] as const) await $.prompt.submit(prompt(kind))
  await $.prompt.submit({ ...prompt('composer'), isMeta: true })
  await $.prompt.submit({ ...prompt('composer'), text: 'dropped' })

  expect((await $.command.run(run(''))).text).toContain('Messages: 2')
})

test('the credit balance counts down only while a plan limit is used up', async ($, on) => {
  const it = engine(on)
  await $.session.start(START)
  const set = await $.command.run(run('credits $12.78'))
  expect(set.text).toBe('Usage-credit balance set to $12.78. The pane counts down from here as credits are spent.')

  const at = (percent: number, resetsAt?: string) => [limit('five_hour', percent, resetsAt), limit('seven_day', 28)]
  await $.session.measure(measured(it, 1, at(60))) // within the plan: no credits spent
  await $.session.measure(measured(it, 3, at(100))) // limit used up: $2.00 from credits
  await $.session.measure(measured(it, 3.5, at(100))) // $0.50 more

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: '$10.28' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '$2.50' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'Paying from usage credits now' })).toBeDefined()
  await ui.unmount()

  await $.session.measure(measured(it, 9, at(100, new Date(NOW - 1000).toISOString()))) // a reading from before the reset
  expect((await $.command.run(run('credits'))).text).toContain('About $10.28 left')
})

test('with no balance set, a used-up limit is not called paying from credits', async ($, on) => {
  const it = engine(on)
  await $.session.start(START)
  await $.session.measure(measured(it, 1, [limit('five_hour', 100)]))

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: 'Plan limit used up' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'Paying from usage credits' })).toBeUndefined()
  await ui.unmount()
})

test('a balance is read as typed or refused, never misread', async ($, on) => {
  const it = engine(on)
  await $.session.start(START)
  expect((await $.command.run(run('credits 1,234.50'))).text).toContain('set to $1,235.')
  for (const bad of ['12,78', 'abc', '-5', '12.789', '1 2'])
    expect((await $.command.run(run(`credits ${bad}`))).text).toContain(`"${bad}" is not a balance.`)
  expect(it.store.get('credits').value.balanceUsd).toBe(1234.5)
  expect((await $.command.run(run('credit 5'))).text).toContain('Usage: /info')

  // The word credits can be left out, and nothing is misread for that either.
  for (const [typed, balanceUsd] of [['150.18', 150.18], [' $20 ', 20], ['1,234.50', 1234.5]] as const) {
    expect((await $.command.run(run(typed))).text).toContain('balance set to $')
    expect(it.store.get('credits').value.balanceUsd).toBe(balanceUsd)
  }
  for (const bad of ['12,78', '-5', '12.789', '1 2', '$', '5 dollars'])
    expect((await $.command.run(run(bad))).text).toContain(`"${bad}" is not a balance.`)
  for (const other of ['help', 'abc']) expect((await $.command.run(run(other))).text).toBe('Usage: /info, /info credits, or /info <balance> (for example 12.78)')
  expect(it.store.get('credits').value.balanceUsd).toBe(1234.5)
})

test('times and large numbers read right at their edges', async ($, on) => {
  const it = engine(on, { files: { 'baseline.json': '{"input":999999,"output":"oops","cacheRead":999999999}' } })
  await $.session.start(START)
  await $.session.measure(measured(it, 999.999, [limit('five_hour', 23.5), limit('seven_day', 5, 'not a date')]))

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: '1.0M' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '1.00B' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '$1,000' })).toBeDefined()
  expect((await ui.find({ type: 'Text', text: 'Resets' }))?.text).toMatch(/^Resets in 1h 0m/)
  expect((await $.command.run(run(''))).text).toMatch(/Resets \d{1,2}[ap]m · in 1h 0m\n/)
  expect(await ui.find({ type: 'Text', text: /NaN|Invalid/ })).toBeUndefined()
  await ui.unmount()
})

test('totals saved by v0.2.4 carry on', async ($, on) => {
  const saved: Lifetime = {
    input: 5000, output: 0, cacheRead: 0, cacheWrite: 0,
    messages: 7, replies: 7, sessions: 3, costUsd: 6, since: '2026-01-01T00:00:00.000Z',
    sessionCosts: { one: 2, two: 4 }, costSince: '2026-01-01T00:00:00.000Z',
  }
  const it = engine(on, { stored: { lifetime: saved } })
  await $.session.start(START)
  await $.turn.complete(turn('claude-opus-5-5'))
  await $.session.measure(measured(it, 1))

  const { text } = await $.command.run(run(''))
  expect(text).toContain('$1.00 this session · $7.00 all time')
  expect(text).toContain('Tokens: 1500 this session · 6500 all time')
  expect(text).toContain('Sessions: 4')
})

test('a store that cannot be written costs the totals, not the session figures or the prompt', async ($, on) => {
  on('store.set', { key: /./ }, () => ({ deny: 'read-only' }))
  const it = engine(on)
  await $.session.start(START)
  expect((await $.prompt.submit(prompt('composer'))).drop).toBeUndefined()
  expect((await $.turn.complete(turn('claude-opus-5-5'))).text).toBe('hi')

  expect((await $.command.run(run(''))).text).toContain('Tokens: 1500 this session')
  expect((await $.command.run(run('credits 5'))).text).toContain('could not be saved')
  expect(it.logged.length).toBeGreaterThan(0)
})

test('/info says why where no surface can draw the pane', async ($, on) => {
  on('ui.open', { id: 'info' }, () => ({ value: { isPlaced: false, reason: 'no surface places panes' } }))
  engine(on)
  await $.session.start(START)
  await $.turn.complete(turn('claude-opus-5-5'))

  const r = await $.command.run(run(''))
  expect(r.text).toContain('Tokens: 1500 this session')
  expect(r.text).toContain('Model: Opus 5.5')
  expect(r.text).toContain("The pane can't be shown here (no surface places panes).")
})

test('/info opens the pane and says nothing in the chat; without a pane it prints the figures', async ($, on) => {
  const it = engine(on, { files: { 'plugin.json': '{"version":"9.9.9"}' }, stored: { isDetailed: true } })
  await $.session.start(START)
  await $.turn.complete(turn('claude-opus-5-5'))

  it.canPlace = true
  const shown = await $.command.run(run(''))
  expect(it.opened).toBe(1)
  expect(shown.text).toBeUndefined()
  expect(shown.context).toBeUndefined()
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: '9.9.9' })).toBeDefined()
  await ui.unmount()

  it.canPlace = false
  const { text } = await $.command.run(run(''))
  expect(text).toContain('Tokens: 1500 this session')
  expect(text).toContain('(Info+ 9.9.9)')
})

test('the context is measured against the size the person has it compacted at', async ($, on) => {
  const it = engine(on)
  on('command.run', { command: 'autocompact' }, (_$, e) => {
    it.compact.size = Number(e.args)
    return { text: 'set' }
  })
  it.context = { tokens: 330_000, window: 1_000_000, percent: 33 }
  it.compact.size = 400_000
  it.isShown = true
  await $.session.start(START)
  const told = async () => /Context window: (.*)/.exec((await $.command.run(run(''))).text ?? '')?.[1]
  expect(await told()).toBe('83% (330K of 400K tokens) · compacts at 367K')
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: '330K of 400K tokens' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: 'Compacts at 367K' })).toBeDefined()
    await ui.unmount()
  }

  // Picked in the app's own menu, a new size shows at once.
  const picked = await $.command.run({ ...run('500000'), command: 'autocompact' })
  expect(picked.text).toBe('set')
  expect(await told()).toBe('66% (330K of 500K tokens) · compacts at 467K')

  // Set in another way, it shows within seconds.
  it.compact.size = 1_000_000
  await it.clock.advance(11_000)
  expect(await told()).toBe('33% (330K of 1.0M tokens) · compacts at 967K')
  it.compact.isOn = false
  await it.clock.advance(11_000)
  expect(await told()).toBe('33% (330K of 1.0M tokens) · auto-compact is off')

  // An answer that comes with figures of its own is measured the same way.
  it.compact = { size: 400_000, isOn: true }
  await it.clock.advance(11_000)
  await $.session.measure({ context: { tokens: 360_000, window: 1_000_000, percent: 36 }, rateLimits: [], cost: { usd: 0 }, changed: ['context'] })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, bodyColumns: 90 } })
  expect(await ui.find({ type: 'Text', text: 'Context 90%' })).toBeDefined()
  await ui.unmount()
})

test('in the line the circle warns and the words stay as they are, unless there is no circle', async ($, on) => {
  const it = engine(on)
  it.surfaces = ['desktop']
  await $.session.start(START)
  // The context is 87% full. A fifth into its window, the session limit is 40% used, so it runs out early.
  const limits = [limit('five_hour', 40, new Date(NOW + 4 * HOUR).toISOString()), limit('seven_day', 2, new Date(NOW + 54 * HOUR).toISOString())]
  it.context = { tokens: 174_000, window: 200_000, percent: 87 }
  await $.session.measure({ ...measured(it, 1, limits), context: it.context })
  const line = async (bodyColumns: number) => {
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, bodyColumns } })
    const words = (await ui.findAll({ type: 'Text' })).filter(one => /^(Context|Session|Week)/.test(one.text)).map(one => one.props.color)
    const circles = (await ui.findAll({ type: 'Svg' })).map(one => (String(one.props.source).includes('#d08a20') ? 'yellow' : 'blue'))
    await ui.unmount()
    return { words, circles }
  }
  expect(await line(160)).toEqual({ words: [undefined, undefined, undefined], circles: ['yellow', 'yellow', 'blue'] })
  expect(await line(80)).toEqual({ words: ['warning', 'warning', undefined], circles: [] })
})

test('where Claude Code does not say when it compacts, the model\'s own window is used', async ($, on) => {
  const it = engine(on)
  it.context = { tokens: 50_000, window: 200_000, percent: 25 }
  it.failing = 'session.usage breakdown'
  await $.session.start(START)
  expect((await $.command.run(run(''))).text).toMatch(/^Context window: 25% \(50\.0K of 200K tokens\)$/m)
})

test('the page says how many lines of code the whole project has, and keeps up with it', async ($, on) => {
  const it = engine(on)
  it.surfaces = ['desktop']
  it.isShown = true
  // What is no code is not counted, whatever git says of it.
  it.project.files = { 'src/app.ts': 900, 'src/deep/a b.TSX': 300, 'tool.py': 34, Dockerfile: 5, 'notes.md': 4000 }
  await $.session.start(START)
  await it.clock.advance(3000)
  const reads = async (text: string) => {
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    const found = await ui.find({ type: 'Text', text })
    await ui.unmount()
    return found !== undefined
  }
  expect(await reads('Whole project')).toBe(true)
  expect(await reads('1,239')).toBe(true)
  expect(await reads('in 4 files, mostly TypeScript')).toBe(true)
  expect(it.counted.length).toBe(1)
  expect(it.counted[0]).toMatchObject({ cwd: '/Users/me/work' })
  expect(it.counted[0]!.argv).toContain('--untracked')
  // Nothing changed, so git is left alone.
  await it.clock.advance(120_000)
  expect(it.counted.length).toBe(1)
  // Claude changed something.
  it.project.files['src/new.ts'] = 1000
  await $.turn.complete(turn('claude-opus-5-5'))
  await it.clock.advance(3000)
  expect(it.counted.length).toBe(2)
  expect(await reads('2,239')).toBe(true)
  // One answer after the other does not have it counted each time.
  for (let i = 0; i < 4; i++) {
    await $.turn.complete(turn('claude-opus-5-5'))
    await it.clock.advance(1000)
  }
  expect(it.counted.length).toBeLessThanOrEqual(3)
})

for (const [what, project, isCounted] of [
  ['a folder without git', { root: '/Users/me/work', isGit: false }, true],
  ['the home folder', { root: '/Users/me', isGit: false }, false],
  ['the folder of all homes', { root: '/Users', isGit: false }, false],
  ['a home folder that is a repository', { root: '/Users/me', isGit: true }, true],
] as const) {
  test(`${what} is ${isCounted ? '' : 'not '}counted`, async ($, on) => {
    const it = engine(on)
    it.project = { ...project, files: { 'a.py': 7 } }
    await $.session.start(START)
    expect((await $.command.run(run(''))).text?.includes('Whole project: 7 lines in 1 file, mostly Python')).toBe(isCounted)
    expect(it.counted.length).toBe(isCounted ? 1 : 0)
    if (!isCounted) return
    const { argv } = it.counted[0]!
    // Never the files of a whole home folder that nobody added.
    expect(argv.includes('--untracked')).toBe(false)
    expect(argv.includes('--no-index')).toBe(!project.isGit)
  })
}

test('where git can not count, the page goes without and does not keep asking', async ($, on) => {
  const it = engine(on)
  it.isShown = true
  it.project = { root: '/Users/me/work', isGit: true, files: { 'a.py': 7 }, exitCode: 128 }
  await $.session.start(START)
  await it.clock.advance(300_000)
  expect(it.counted.length).toBe(1)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: 'Lines of code' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'Whole project' })).toBeUndefined()
  await ui.unmount()
  // Later it may work.
  it.project.exitCode = undefined
  await it.clock.advance(400_000)
  expect(it.counted.length).toBe(2)
})
