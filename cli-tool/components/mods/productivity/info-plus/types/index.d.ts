export type Tokens = { input: number; output: number; cacheRead: number; cacheWrite: number }

export type Lines = { added: number; removed: number }

/** Lines written, by language. */
export type Code = Record<string, Lines>

export type Limit = { kind: string; percentUsed: number; resetsAt?: string }

/** What the mod counts itself for one session; kept in the store so a resume carries on from it. */
export type SessionCounts = Tokens & {
  messages: number
  replies: number
  lastTurnTokens: number
  code?: Code
  model: string
  /** What the session had cost before the mod began to count its replies; unknown for one first counted by 0.2.5 or older. */
  costBefore?: number
}

export type Live = SessionCounts & {
  /** The session these figures are for; empty until the first sync. */
  sessionId: string
  contextTokens?: number
  /** The window the context is measured against: the one the person had set to compact at, or the model's. */
  contextWindow: number
  contextPercent?: number
  /** At how many tokens Claude Code compacts; null where that is off, absent where it does not say. */
  compactsAt?: number | null
  costUsd: number
  limits: Limit[]
  startedAt: number
  /** What the turns now running have used so far, by agent id, "main" for the conversation's own. */
  running?: Record<string, { turnId: string; used: Tokens }>
}

export type Lifetime = Tokens & {
  messages: number
  replies: number
  sessions: number
  costUsd: number
  code?: Code
  since: string
  /** Each session's own running cost, by session id; costUsd is their sum. */
  sessionCosts?: Record<string, number>
  /** When per-session cost counting began. */
  costSince?: string
  /** Whether what the mod saved under its old name is in here. */
  isMoved?: true
}

/** The usage-credit balance the person entered, and what has been paid from credits since. */
export type Credits = {
  balanceUsd: number
  setAt: string
  spentUsd: number
}

/** What the person has opened in the pane. */
export type View = {
  isDetailed: boolean
  /** Whether the field for the credit balance shows, and what was wrong with the last text in it. */
  isEditing: boolean
  /** Whether the widgets are being customized. The figures stand still meanwhile. */
  isCustomizing?: boolean
  /** Whether the countdowns to the second run where the pane is drawn; unknown until one says so. */
  countdown?: 'running' | 'failed'
  problem?: string
}

/** The project's code, whoever wrote it. */
export type Project = {
  lines: number
  files: number
  /** The one most of it is in. */
  language: string
}

/** All the figures the pane draws, as they were at one time. */
export type Shown = { live: Live; lifetime: Lifetime; credits: Credits | null; project?: Project | null; now: number }

/** How one widget is drawn. */
export type Look = { size?: 'small' | 'medium' | 'large'; shape?: 'bar' | 'ring' }

/** By widget: `context`, `cost`, `tokens`, `code`, or a limit's kind. */
export type Looks = Record<string, Look>

/** The mod's two pages. */
export type Page = 'usage' | 'prompts'

/** The page that is open in each place the mod shows in. */
export type Place = {
  /** Above the message box, in the desktop app; null while it is the one line. */
  line: Page | null
  pane: Page
}

/** One earlier text of a prompt, and when it was replaced. */
export type PromptVersion = { text: string; at: number }

/** A prompt in the person's own library. Times are milliseconds since 1970. */
export type SavedPrompt = {
  /** Lower-case letters, digits, `-` and `_`; unique in the library. */
  name: string
  text: string
  description: string
  tags: string[]
  isPinned: boolean
  createdAt: number
  updatedAt: number
  uses: number
  /** 0 when it has never been used. */
  lastUsedAt: number
  /**
   * How many times it is sent in all, again each time Claude finishes; -1 is until the
   * person stops it. Absent where it is sent once, as most are.
   */
  repeat?: number
  /** Earlier texts, newest first. */
  versions: PromptVersion[]
}

export type TrashedPrompt = { prompt: SavedPrompt; deletedAt: number }

/** What the mod keeps between sessions, under the store's `library` key. */
export type PromptLibrary = {
  schema: 1
  prompts: SavedPrompt[]
  trash: TrashedPrompt[]
}

/** A prompt read from the project's `.claude/prompts` folder. Never written. */
export type ProjectPrompt = {
  name: string
  text: string
  description: string
  tags: string[]
  file: string
}

export type PromptSort = 'name' | 'recent' | 'most' | 'newest'

export type PromptPrefs = {
  sort: PromptSort
  /** Which prompts get a `/p-<name>` command of their own. */
  commands: 'all' | 'pinned' | 'off'
  /** Whether pinned prompts show as buttons above the prompt box. */
  hasBar: boolean
  /** Whether `;;name` in a message is swapped for the prompt. */
  hasInline: boolean
}

/** A blank in a prompt: `{{label}}`, `{{label=fallback}}`, `{{label:a|b}}`. */
export type PromptBlank = {
  key: string
  label: string
  hint: string
  options: string[]
  fallback?: string
}

export type PromptDraft = {
  name: string
  description: string
  tags: string
  text: string
  /** The `repeat` picked in the editor; empty or absent for none. */
  repeat?: string
}

/** The prompt that is being sent again each time Claude finishes. */
export type Repeat = {
  /** Tells this one from another of the same name, before it or after. */
  id: number
  name: string
  /** The message as it was first sent. */
  text: string
  /** How many times it has been sent. */
  runs: number
  /** How many times it is to be sent; -1 for until the person stops it. */
  most: number
  /** Whether Claude is done and the next run waits for its time. */
  isResting: boolean
  restsUntil: number
  /** The turn that was under way when the first one was sent: its end is not a run's. */
  behind?: string
  /** Why it ends when it is due, unless Claude starts on something before that. */
  doubt?: string
  /** The person interrupted the answer before it, and has sent nothing since. */
  isAfterStop?: boolean
  /** Claude Code takes the next one only after a message of the person's own. */
  isHeld?: boolean
}

/** A summary of this chat that Claude is writing, for a new chat to carry on from. */
export type Handoff = { id: number }

/** An edit that something else took the place of before it was saved. */
export type ParkedDraft = {
  id: number
  name: string | null
  was: PromptDraft | null
  draft: PromptDraft
}

export type PromptSource = 'own' | 'project'

/** What the pane shows. `form` numbers each form, so its fields start fresh. */
export type PromptView =
  | { at: 'list' }
  | {
      at: 'edit'
      form: number
      /** The prompt being changed; null for a new one. */
      name: string | null
      /** The prompt as it was saved when the editor opened; null for a new one. */
      was: PromptDraft | null
      initial: PromptDraft
      error: string
      /** Set once the person was told the text looks like it holds a key. */
      isRisky: boolean
      isBusy: boolean
      suggestion: string
    }
  | {
      at: 'fill'
      form: number
      name: string
      source: PromptSource
      how: 'insert' | 'send'
      blanks: PromptBlank[]
      initial: Record<string, string>
      /** Values that filled themselves, and words typed after the command. */
      known: Record<string, string>
      extra: string
      error: string
    }
  | { at: 'history'; name: string; was: PromptDraft | null }
  | { at: 'trash'; isSure: boolean }
  | { at: 'transfer'; form: number; note: string }
  | { at: 'settings'; isSure?: boolean }

export type PromptFilter = {
  query: string
  /** What the search box is drawn with; `query` follows the typing. */
  initial: string
  tag: string
  page: number
  /** Changes when the search box should start empty again. */
  form: number
}

declare module 'claude-code' {
  interface PluginState {
    'info-plus': {
      live: Live
      lifetime: Lifetime
      credits: Credits | null
      project: Project | null
      view: View
      looks: Looks
      shown: Shown | null
      place: Place
      promptLibrary: Shaped<PromptLibrary>
      promptProject: Shaped<ProjectPrompt[]>
      promptPrefs: Shaped<PromptPrefs>
      promptView: Shaped<PromptView>
      promptFilter: Shaped<PromptFilter>
      promptDraft: Shaped<PromptDraft>
      promptParked: Shaped<ParkedDraft[]>
      promptAnswers: Shaped<Record<string, string>>
      lastSent: string
      promptRepeat: Shaped<Repeat | null>
      handoff: Handoff | null
    }
  }
}
