// What stands in for Claude Code in the tests of the whole mod: a prompt box,
// a disk, a clipboard and a store, all in memory, and a note of what was done.
import { mock } from 'claude-code/testing'
import type { MockClock } from 'claude-code/testing'
import type { AgentInfo, ModelForkResult, On, SessionRateLimit } from 'claude-code'

export const NOW = new Date(2026, 0, 2, 3, 4).getTime()
export const HOME = '/home/me'
export const ROOT = '/work/app'
/** How the desktop app starts a session: without a terminal, as `claude -p` does. */
export const IN_APP = { cwd: ROOT, surface: null, isInteractive: false } as const

export type Stage = {
  box: { text: string; cursor: number }
  filled: string[]
  sent: { text: string; asUser?: boolean }[]
  copied: string[]
  toasts: string[]
  commands: string[]
  opened: string[]
  files: Map<string, string>
  /** Where the session is drawn: nowhere in a `claude -p` run. */
  surfaces: 'desktop'[]
  /** What the app does before it says what is in the message box. */
  reading?: () => Promise<unknown> | undefined
  /** While true, nothing in the store can be read. */
  isStoreLost: boolean
  /** Files that are there and can't be read. */
  locked: Set<string>
  /** While set, a sent prompt waits for it, as one does for a busy Claude. */
  busy: Promise<void> | undefined
  asked: string[]
  /** Why Claude Code turns a sent prompt down, while set. */
  refusal: string | undefined
  limits: SessionRateLimit[]
  agents: AgentInfo[]
  /** How many tokens Claude's next answer takes. */
  answerTokens: number
  /** The conversation's own id, which a /clear gives anew. */
  id: string
  /** Tokens in the context, once Claude has answered. */
  tokens: number | undefined
  /** What Claude says when it is asked to sum the chat up, and what that waits for. */
  summary: ModelForkResult | string
  summing: Promise<void> | undefined
  /** What Claude was asked over the conversation itself. */
  forked: string[]
  /** How often the chat was cleared, and whether a mod may do that. */
  cleared: number
  canClear: boolean
  /** What this session can't do. */
  without: Set<'box' | 'clipboard' | 'pane'>
  taken: Set<string>
  selection: string | undefined
  branch: string | null
  reply: string
  clock: MockClock
  /** What the store holds, as another session of the same mod reads and writes it. */
  kept: Map<string, { value: unknown; version: number }>
  write: (key: string, value: unknown) => void
  /** Runs once, right before the next write lands: another session being faster. */
  race: (() => void) | undefined
}

type Kept = Record<string, unknown>

export const stage = (on: On, kept: Kept = {}): Stage => {
  const so: Stage = {
    box: { text: '', cursor: 0 },
    filled: [],
    sent: [],
    copied: [],
    toasts: [],
    commands: [],
    opened: [],
    files: new Map(),
    locked: new Set(),
    isStoreLost: false,
    surfaces: ['desktop'],
    busy: undefined,
    asked: [],
    refusal: undefined,
    limits: [],
    agents: [],
    answerTokens: 1,
    id: 'session-a',
    tokens: undefined,
    summary: '<handoff>\nThe login page is half done.\n</handoff>',
    summing: undefined,
    forked: [],
    cleared: 0,
    canClear: true,
    without: new Set(),
    taken: new Set(),
    selection: undefined,
    branch: 'main',
    reply: '',
    clock: mock.clock(on, { now: NOW }),
    kept: new Map(),
    write: (key, value) => {
      const version = (so.kept.get(key)?.version ?? 0) + 1
      so.kept.set(key, { value: structuredClone(value), version })
    },
    race: undefined,
  }
  for (const [key, value] of Object.entries(kept)) {
    // `prompts` is short for a library that holds just those.
    if (key === 'prompts') {
      so.write('library', { schema: 1, prompts: value, trash: [] })
    } else {
      so.write(key, value)
    }
  }
  on('store.get', (_, e) => {
    if (so.isStoreLost) {
      return { deny: 'the disk is gone' }
    }
    const held = so.kept.get(e.key)

    return e.isVersioned
      ? { value: held?.value, version: held?.version ?? 0 }
      : { value: held?.value }
  })
  on('store.set', (_, e) => {
    const { race } = so
    so.race = undefined
    race?.()
    const version = so.kept.get(e.key)?.version ?? 0
    if (e.ifVersion !== undefined && e.ifVersion !== version) {
      return { value: { isSet: false, version } }
    }
    so.write(e.key, e.value)

    return { value: { isSet: true, version: version + 1 } }
  })
  mock.env(on, { HOME })

  on('session.start', (_, e) => ({ cwd: e.cwd }))
  // What the usage page asks for at the start.
  on('session.id', () => ({ value: so.id }))
  on('session.usage', () => ({
    value: { startedAt: NOW, context: { tokens: so.tokens, window: 200_000, percent: so.tokens && so.tokens / 2000 }, rateLimits: so.limits, cost: { usd: 0 } },
  }))
  on('session.surfaces', () => ({ value: so.surfaces }))
  on('ui.panes', () => ({ value: [] }))
  // A command no plugin answered, as Claude Code's own run of it would.
  on('command.run', (_, e) => {
    if (e.command === 'clear') {
      if (!so.canClear) {
        throw new Error('not past a Stop')
      }
      so.cleared++
      so.id = `session-${so.cleared + 1}`
    }

    return { text: `ran ${e.command}` }
  })
  on('classic.SessionStart', () => ({}))
  on('model.fork', async (_, e) => {
    so.forked.push(e.prompt)
    await so.summing
    const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }

    return {
      value: typeof so.summary === 'string' ? { isAnswered: true as const, text: so.summary, usage } : so.summary,
    }
  })
  on('session.cwd', () => ({ value: ROOT }))
  on('session.root', () => ({ value: ROOT }))
  on('session.messages', () => ({
    value: [
      { role: 'user', text: 'hi', toolUses: [] },
      { role: 'assistant', text: so.reply, toolUses: [] },
    ],
  }))
  on('session.redact', (_, e) => ({ value: e.text.replace(/sk-\w+/g, '[redacted]') }))
  on('vcs.detect', (_, e) =>
    so.branch === null
      ? null
      : {
          vcs: 'git',
          root: e.path,
          mainRoot: e.path,
          revision: null,
          branch: so.branch,
          defaultBranch: 'main',
          remote: null,
        },
  )

  on('command.register', (_, e) => {
    if (so.taken.has(e.name) || so.commands.includes(e.name)) {
      return { deny: `/${e.name} is taken` }
    }
    so.commands.push(e.name)

    return { value: { command: e.name } }
  })

  on('ui.open', (_, e) => {
    if (so.without.has('pane')) {
      return { value: { isPlaced: false, reason: 'no-surface' } }
    }
    so.opened.push(e.id)

    return { value: { isPlaced: true } }
  })
  on('ui.toast', (_, e) => {
    so.toasts.push(e.text ?? '')

    return { value: undefined }
  })
  on('ui.log', () => ({ value: undefined }))
  on('ui.copy', (_, e) => {
    if (so.without.has('clipboard')) {
      return { value: { isCopied: false as const, reason: 'no-surface' as const } }
    }
    so.copied.push(e.text)

    return { value: { isCopied: true as const } }
  })
  on('ui.selection', () => ({
    value: so.selection === undefined ? undefined : { text: so.selection },
  }))

  on('prompt.read', async () => {
    await so.reading?.()

    return { value: { ...so.box } }
  })
  on('prompt.fill', (_, e) => {
    if (so.without.has('box')) {
      return { isFilled: false, refusal: 'no_composer' as const }
    }
    const { text, cursor } = so.box
    const at = e.mode === 'insert' ? cursor : text.length
    so.box.text =
      e.mode === 'replace' ? e.text : text.slice(0, at) + e.text + text.slice(at)
    so.box.cursor = e.cursor ?? (e.mode === 'replace' ? 0 : at) + e.text.length
    so.filled.push(e.text)

    return { isFilled: true }
  })
  on('prompt.submit', async (_, e) => {
    if (so.refusal !== undefined) {
      return { drop: so.refusal }
    }
    so.sent.push({ text: e.text })
    await so.busy

    return { text: e.text }
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('agent.list', () => ({ value: so.agents }))
  on('model.complete', (_, e) => {
    so.asked.push(String(e.prompt))

    return {
      value: {
        isAnswered: true as const,
        text: 'A better prompt for {{file}}',
        usage: {
          input_tokens: 1,
          output_tokens: so.answerTokens,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
        },
      },
    }
  })

  // Windows spells the same paths with a drive and its own slashes.
  const plain = (path: string) => path.replaceAll('\\', '/').replace(/^[A-Za-z]:/, '')
  const inside = (folder: string) =>
    [...so.files.keys()].filter(path => path.startsWith(`${folder}/`))
  on('fs.list', (_, e) => {
    const folder = plain(e.path ?? ROOT)
    const under = inside(folder)
    if (under.length === 0) {
      return { deny: `ENOENT: ${folder}` }
    }
    const names = new Set(
      under.map(path => path.slice(folder.length + 1).split('/')[0] ?? ''),
    )

    return {
      value: [...names].map(name => {
        const text = so.files.get(`${folder}/${name}`)

        return {
          name,
          kind: text === undefined ? ('dir' as const) : ('file' as const),
          size: text?.length ?? 0,
          mtimeMs: 0,
          isLink: false,
        }
      }),
    }
  })
  on('fs.stat', (_, e) => {
    const text = so.files.get(plain(e.path))
    if (text === undefined && inside(plain(e.path)).length === 0) {
      return { deny: `ENOENT: ${e.path}` }
    }

    return {
      value: {
        kind: text === undefined ? ('dir' as const) : ('file' as const),
        size: text?.length ?? 0,
        mtimeMs: 0,
        isLink: false,
      },
    }
  })
  on('fs.read', (_, e) => {
    const text = so.locked.has(plain(e.path)) ? undefined : so.files.get(plain(e.path))

    return text === undefined ? { deny: `ENOENT: ${e.path}` } : { value: text }
  })
  on('fs.write', (_, e) => {
    if (so.files.has(plain(e.path)) && e.ifVersion === 0) {
      return { value: { isSet: false, version: 1 } }
    }
    so.files.set(plain(e.path), e.text)

    return { value: { isSet: true, version: 1 } }
  })

  return so
}
