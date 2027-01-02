// The rules of the library: names, search, saving, the trash. No `$` in here,
// and nothing is changed in place: each function answers a new library.
import type {
  PromptLibrary,
  PromptPrefs,
  PromptSort,
  PromptVersion,
  SavedPrompt,
  TrashedPrompt,
} from '../../types'

export const MAX_NAME = 50
export const MAX_TEXT = 50_000
const MAX_DESCRIPTION = 200
const MAX_TAGS = 12
const MAX_VERSIONS = 10
/** All the earlier texts of one prompt together, in characters. */
const MAX_VERSION_TEXT = 100_000
/** So many that only a runaway import gets there: what is in the trash stays its 30 days. */
const MAX_TRASH = 1000
export const TRASH_DAYS = 30
const DAY = 86_400_000

/** The `repeat` of a prompt that is sent again until the person stops it. */
export const ENDLESS = -1
const MAX_RUNS = 100

export const EMPTY: PromptLibrary = { schema: 1, prompts: [], trash: [] }

export const DEFAULT_PREFS: PromptPrefs = {
  sort: 'name',
  commands: 'all',
  hasBar: false,
  hasInline: true,
}

export const slug = (name: string): string =>
  name
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .slice(0, MAX_NAME)
    .replace(/^-+|-+$/g, '')

export const readTags = (typed: string): string[] =>
  [...new Set(typed.split(/[\s,]+/).map(one => slug(one.replace(/^#+/, ''))))]
    .filter(one => one !== '')
    .slice(0, MAX_TAGS)

export const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

export const preview = (text: string, width: number): string => {
  const letters = [...oneLine(text)]

  return letters.length > width
    ? `${letters.slice(0, Math.max(1, width - 1)).join('')}…`
    : letters.join('')
}

/** What a list shows under a prompt's name. */
export const summary = (one: { description: string; text: string }): string =>
  one.description || preview(one.text, 200)

const isRecord = (one: unknown): one is Record<string, unknown> =>
  typeof one === 'object' && one !== null && !Array.isArray(one)

const str = (one: unknown): string => (typeof one === 'string' ? one : '')
const num = (one: unknown): number =>
  typeof one === 'number' && Number.isFinite(one) && one > 0 ? one : 0

/** How often a prompt is sent, from a setting of any origin; 0 where it is sent once. */
export const readRepeat = (one: unknown): number => {
  const times = one === 'always' ? ENDLESS : Number(one)
  if (times === ENDLESS) {
    return ENDLESS
  }

  return times >= 2 ? Math.min(MAX_RUNS, Math.floor(times)) : 0
}

const withRepeat = (one: SavedPrompt, times: number): SavedPrompt => {
  const { repeat: _, ...once } = one

  return times === 0 ? once : { ...once, repeat: times }
}

const trimVersions = (versions: readonly PromptVersion[]): PromptVersion[] => {
  let room = MAX_VERSION_TEXT

  return versions.slice(0, MAX_VERSIONS).filter(one => {
    room -= one.text.length

    return room >= 0
  })
}

/** A prompt from data of any age or origin, or undefined where it is none. */
export const readPrompt = (one: unknown, now: number): SavedPrompt | undefined => {
  if (!isRecord(one)) {
    return undefined
  }
  const given = str(one['name']) || str(one['title'])
  const text = str(one['text']) || str(one['prompt']) || str(one['content'])
  if (text.trim() === '') {
    return undefined
  }
  // A name with no letter from a to z, such as `обзор`, is told in the description.
  const name = slug(given)
  const description = str(one['description']) || (name === '' ? given : '')
  const tags = Array.isArray(one['tags'])
    ? one['tags'].filter(tag => typeof tag === 'string').join(',')
    : str(one['tags'])
  const versions = Array.isArray(one['versions']) ? one['versions'] : []
  const prompt: SavedPrompt = {
    name: name || 'prompt',
    text,
    description: oneLine(description).slice(0, MAX_DESCRIPTION),
    tags: readTags(tags),
    isPinned: one['isPinned'] === true,
    createdAt: num(one['createdAt']) || now,
    updatedAt: num(one['updatedAt']) || now,
    uses: Math.floor(num(one['uses'])),
    lastUsedAt: num(one['lastUsedAt']),
    versions: trimVersions(
      versions.flatMap(old =>
        isRecord(old) && str(old['text']) !== ''
          ? [{ text: str(old['text']), at: num(old['at']) || now }]
          : [],
      ),
    ),
  }

  return withRepeat(prompt, readRepeat(one['repeat']))
}

/** Every prompt a list holds; two that share a name get one each. */
export const readPrompts = (list: unknown, now: number): SavedPrompt[] => {
  const prompts: SavedPrompt[] = []
  for (const one of Array.isArray(list) ? list : []) {
    const prompt = readPrompt(one, now)
    if (prompt !== undefined) {
      prompts.push({ ...prompt, name: freeName(prompts, prompt.name) })
    }
  }

  return prompts
}

export type Opened = {
  library: PromptLibrary
  /** Set where the stored value was made by a later version of the mod. */
  isNewer: boolean
  /** Set where something in the stored value could not be read. */
  isDamaged: boolean
}

/**
 * The library from what the store holds, whatever that is: a prompt that can't be
 * read is left out, and the rest stays.
 */
export const openLibrary = (kept: unknown, now: number): Opened => {
  if (kept === undefined || kept === null) {
    return { library: EMPTY, isNewer: false, isDamaged: false }
  }
  const from = isRecord(kept) ? kept : {}
  if (num(from['schema']) > 1) {
    const prompts = readPrompts(from['prompts'], now)

    return { library: { ...EMPTY, prompts }, isNewer: true, isDamaged: false }
  }
  const prompts = readPrompts(from['prompts'], now)
  const kepts = Array.isArray(from['trash']) ? from['trash'] : []
  const trash = kepts.flatMap((one): TrashedPrompt[] => {
    const prompt = isRecord(one) ? readPrompt(one['prompt'], now) : undefined

    return prompt === undefined || !isRecord(one)
      ? []
      : [{ prompt, deletedAt: num(one['deletedAt']) || now }]
  })
  const isDamaged =
    !Array.isArray(from['prompts']) ||
    from['prompts'].length !== prompts.length ||
    kepts.length !== trash.length

  return {
    library: { schema: 1, prompts, trash: tidyTrash(trash, now) },
    isNewer: false,
    isDamaged,
  }
}

export const readPrefs = (kept: unknown): PromptPrefs => {
  const from = isRecord(kept) ? kept : {}
  const sorts: readonly unknown[] = ['name', 'recent', 'most', 'newest']
  const commands: readonly unknown[] = ['all', 'pinned', 'off']

  return {
    sort: sorts.includes(from['sort'])
      ? (from['sort'] as PromptSort)
      : DEFAULT_PREFS.sort,
    commands: commands.includes(from['commands'])
      ? (from['commands'] as PromptPrefs['commands'])
      : DEFAULT_PREFS.commands,
    hasBar: from['hasBar'] === true,
    hasInline: from['hasInline'] !== false,
  }
}

type Named = { name: string }

/** The prompt of that name, else the only one whose name starts that way. */
export const find = <P extends Named>(
  list: readonly P[],
  typed: string,
): P | undefined => {
  const name = slug(typed)
  const exact = list.find(one => one.name === name)
  if (exact !== undefined || name === '') {
    return exact
  }
  const starts = list.filter(one => one.name.startsWith(name))

  return starts.length === 1 ? starts[0] : undefined
}

/**
 * The prompt a command line names, and what was typed after it. The name may
 * be typed with spaces (`deep review`), so the longest one that fits wins. A
 * word that adds nothing to a name, such as `привет`, is never part of it.
 */
export const match = <P extends Named>(
  list: readonly P[],
  typed: string,
): { prompt: P; rest: string } | undefined => {
  const line = typed.trim()
  const words = [...line.matchAll(/\S+/g)].slice(0, 8)
  const names: { name: string; end: number }[] = []
  for (const word of words) {
    const end = word.index + word[0].length
    const name = slug(line.slice(0, end))
    if (name === (names.at(-1)?.name ?? '')) {
      break
    }
    names.push({ name, end })
  }
  for (const { name, end } of names.toReversed()) {
    const prompt = list.find(one => one.name === name)
    if (prompt !== undefined) {
      return { prompt, rest: line.slice(end).trim() }
    }
  }
  const first = words[0]?.[0] ?? ''
  const prompt = find(list, first)

  return prompt && { prompt, rest: line.slice(first.length).trim() }
}

const byName = (a: Named, b: Named): number => a.name.localeCompare(b.name)

/** Pinned prompts first, then in the order asked for, names settling a tie. */
export const sorted = (list: readonly SavedPrompt[], sort: PromptSort): SavedPrompt[] => {
  const orders: Record<PromptSort, (a: SavedPrompt, b: SavedPrompt) => number> = {
    name: byName,
    recent: (a, b) => b.lastUsedAt - a.lastUsedAt,
    most: (a, b) => b.uses - a.uses,
    newest: (a, b) => b.createdAt - a.createdAt,
  }

  return [...list].sort(
    (a, b) =>
      Number(b.isPinned) - Number(a.isPinned) || orders[sort](a, b) || byName(a, b),
  )
}

type Findable = Named & { text: string; description: string; tags: string[] }

const rank = (one: Findable, term: string): number => {
  if (term.startsWith('#')) {
    return one.tags.some(tag => tag.startsWith(term.slice(1))) ? 5 : 0
  }
  if (one.name === term) return 9
  if (one.name.startsWith(term)) return 7
  if (one.name.includes(term)) return 6
  if (one.tags.some(tag => tag.includes(term))) return 4
  if (one.description.toLowerCase().includes(term)) return 3

  return one.text.toLowerCase().includes(term) ? 1 : 0
}

/** The prompts that hold every word typed, best first; `#word` asks for a tag. */
export const search = <P extends Findable>(
  list: readonly P[],
  query: string,
  tag = '',
): P[] => {
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .filter(one => one !== '' && one !== '#')

  return list
    .filter(one => tag === '' || one.tags.includes(tag))
    .map(one => ({ one, ranks: terms.map(term => rank(one, term)) }))
    .filter(({ ranks }) => ranks.every(score => score > 0))
    .map(({ one, ranks }) => ({ one, score: ranks.reduce((sum, more) => sum + more, 0) }))
    .sort((a, b) => b.score - a.score)
    .map(({ one }) => one)
}

export const tagsOf = (list: readonly { tags: string[] }[]): string[] =>
  [...new Set(list.flatMap(one => one.tags))].sort((a, b) => a.localeCompare(b))

export type NewPrompt = {
  name: string
  text: string
  description?: string
  tags?: string[]
  isPinned?: boolean
  repeat?: number
}

/** What stops a prompt from being saved, in words for the person; '' if nothing. */
export const problemWith = (name: string, text: string): string => {
  if (slug(name) === '') {
    return 'Give it a name with letters from a to z, or digits.'
  }
  if (text.trim() === '') {
    return 'Write the prompt first.'
  }

  return text.length > MAX_TEXT
    ? `That is ${text.length} characters; a prompt can have up to ${MAX_TEXT}.`
    : ''
}

const replace = (
  library: PromptLibrary,
  name: string,
  edit: (one: SavedPrompt) => SavedPrompt,
): PromptLibrary =>
  library.prompts.some(one => one.name === name)
    ? {
        ...library,
        prompts: library.prompts.map(one => (one.name === name ? edit(one) : one)),
      }
    : library

/** Writes a new text over a prompt's, keeping the one before as a version. */
const withText = (one: SavedPrompt, text: string, now: number): SavedPrompt =>
  one.text === text
    ? one
    : {
        ...one,
        text,
        updatedAt: now,
        versions: trimVersions([
          { text: one.text, at: now },
          ...one.versions.filter(old => old.text !== text),
        ]),
      }

/**
 * Saves a prompt under its name, new or over the one there. `from` names the
 * prompt being edited, so that a changed name renames it.
 */
export const save = (
  library: PromptLibrary,
  given: NewPrompt,
  now: number,
  from?: string,
): PromptLibrary => {
  const wanted = slug(given.name)
  const text = given.text.trim()
  const has = (name: string): boolean => library.prompts.some(one => one.name === name)
  // One that is gone by now is saved as if it were new.
  const target = from !== undefined && has(from) ? from : wanted
  // Another session may have taken the new name just now.
  const name =
    target !== wanted && has(wanted) ? freeName(library.prompts, wanted) : wanted
  const old = library.prompts.find(one => one.name === target)
  if (old === undefined) {
    const prompt: SavedPrompt = {
      name,
      text,
      description: oneLine(given.description ?? '').slice(0, MAX_DESCRIPTION),
      tags: readTags((given.tags ?? []).join(',')),
      isPinned: given.isPinned ?? false,
      createdAt: now,
      updatedAt: now,
      uses: 0,
      lastUsedAt: 0,
      versions: [],
    }

    return {
      ...library,
      prompts: [...library.prompts, withRepeat(prompt, given.repeat ?? 0)],
    }
  }

  return replace(library, target, one => ({
    ...withRepeat(withText(one, text, now), given.repeat ?? one.repeat ?? 0),
    name,
    description:
      given.description === undefined
        ? one.description
        : oneLine(given.description).slice(0, MAX_DESCRIPTION),
    tags: given.tags === undefined ? one.tags : readTags(given.tags.join(',')),
    isPinned: given.isPinned ?? one.isPinned,
  }))
}

export const pin = (
  library: PromptLibrary,
  name: string,
  isPinned: boolean,
): PromptLibrary => replace(library, name, one => ({ ...one, isPinned }))

export const markUsed = (
  library: PromptLibrary,
  name: string,
  now: number,
): PromptLibrary =>
  replace(library, name, one => ({ ...one, uses: one.uses + 1, lastUsedAt: now }))

/** Puts an earlier text back; the one it replaces becomes a version itself. */
export const goBack = (
  library: PromptLibrary,
  name: string,
  text: string,
  now: number,
): PromptLibrary => replace(library, name, one => withText(one, text, now))

/** The name, or the name with the first free number after it. */
export const freeName = (list: readonly Named[], wanted: string): string => {
  const taken = new Set(list.map(one => one.name))
  if (!taken.has(wanted)) {
    return wanted
  }
  for (let number = 2; ; number++) {
    const end = `-${number}`
    const name = `${wanted.slice(0, MAX_NAME - end.length)}${end}`
    if (!taken.has(name)) {
      return name
    }
  }
}

const tidyTrash = (trash: readonly TrashedPrompt[], now: number): TrashedPrompt[] =>
  trash.filter(one => now - one.deletedAt < TRASH_DAYS * DAY).slice(0, MAX_TRASH)

export const remove = (
  library: PromptLibrary,
  name: string,
  now: number,
): PromptLibrary => {
  const prompt = library.prompts.find(one => one.name === name)

  return prompt === undefined
    ? library
    : {
        ...library,
        prompts: library.prompts.filter(one => one.name !== name),
        trash: tidyTrash([{ prompt, deletedAt: now }, ...library.trash], now),
      }
}

const isSame = (a: TrashedPrompt, name: string, deletedAt: number): boolean =>
  a.prompt.name === name && a.deletedAt === deletedAt

/** Takes a prompt out of the trash, under a free name if its own is taken. */
export const restore = (
  library: PromptLibrary,
  name: string,
  deletedAt: number,
): PromptLibrary => {
  const found = library.trash.find(one => isSame(one, name, deletedAt))

  return found === undefined
    ? library
    : {
        ...library,
        prompts: [
          ...library.prompts,
          { ...found.prompt, name: freeName(library.prompts, found.prompt.name) },
        ],
        trash: library.trash.filter(one => one !== found),
      }
}

/** Drops these from the trash for good, and none that got there since. */
/** Brings back all that is in the trash, the oldest first. */
export const restoreAll = (library: PromptLibrary): PromptLibrary =>
  [...library.trash]
    .reverse()
    .reduce((so, one) => restore(so, one.prompt.name, one.deletedAt), library)

/**
 * Starts the library over with `some` prompts. The ones that were there go to the
 * trash, all of them, but for those that come back the same.
 */
export const reset = (
  library: PromptLibrary,
  some: readonly NewPrompt[],
  now: number,
): PromptLibrary => {
  const old = library.prompts.filter(
    own => !some.some(one => one.name === own.name && one.text.trim() === own.text),
  )
  const trash = [...old.map(prompt => ({ prompt, deletedAt: now })), ...library.trash]

  const empty: PromptLibrary = {
    ...library,
    prompts: [],
    trash: trash.slice(0, Math.max(MAX_TRASH, old.length)),
  }

  return some.reduce((so, one) => save(so, one, now), empty)
}

export const emptyTrash = (
  library: PromptLibrary,
  listed: readonly TrashedPrompt[],
): PromptLibrary => ({
  ...library,
  trash: library.trash.filter(
    one => !listed.some(gone => isSame(one, gone.prompt.name, gone.deletedAt)),
  ),
})

export type Merged = {
  library: PromptLibrary
  added: string[]
  /** Already there with the same text. */
  same: string[]
  /** Saved under another name, since theirs was taken: `[wanted, given]`. */
  renamed: [string, string][]
}

/** Adds prompts from elsewhere. It never changes one that is already there. */
export const merge = (
  library: PromptLibrary,
  incoming: readonly SavedPrompt[],
): Merged => {
  const prompts = [...library.prompts]
  const merged: Omit<Merged, 'library'> = { added: [], same: [], renamed: [] }
  for (const one of incoming) {
    const text = one.text.trim()
    const isCopy = (other: SavedPrompt): boolean =>
      other.text === text &&
      (other.name === one.name || other.name.replace(/-\d+$/, '') === one.name)
    if (prompts.some(isCopy)) {
      merged.same.push(one.name)
      continue
    }
    const name = freeName(prompts, one.name)
    prompts.push({ ...one, name, text })
    if (name === one.name) {
      merged.added.push(name)
    } else {
      merged.renamed.push([one.name, name])
    }
  }
  const isChanged = prompts.length !== library.prompts.length

  return { ...merged, library: isChanged ? { ...library, prompts } : library }
}

/** A whole library from elsewhere next to this one; doing it again changes nothing. */
export const takeOver = (library: PromptLibrary, other: PromptLibrary): PromptLibrary => {
  const merged = merge(library, other.prompts).library
  const trash = other.trash.filter(
    one => !library.trash.some(gone => isSame(gone, one.prompt.name, one.deletedAt)),
  )

  return trash.length === 0
    ? merged
    : { ...merged, trash: [...merged.trash, ...trash].slice(0, MAX_TRASH) }
}

/** `3 prompts`, `1 prompt`. */
export const count = (number: number, word: string): string =>
  `${number} ${word}${number === 1 ? '' : 's'}`

/** How long ago, in the coarsest words that help. */
export const ago = (then: number, now: number): string => {
  const minutes = Math.floor((now - then) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  if (minutes < 1440) return `${count(Math.floor(minutes / 60), 'hour')} ago`

  return `${count(Math.floor(minutes / 1440), 'day')} ago`
}
