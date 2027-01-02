// Reading and writing what lasts: the library, the settings, the files.
import type { CommandSpec, EngineInterface } from 'claude-code'

import { savedAs } from '../saved'
import type { ProjectPrompt, PromptLibrary, PromptPrefs, SavedPrompt } from '../../types'
import {
  fromBackup,
  fromCommand,
  fromMarkdown,
  join,
  localDate,
  readPath,
  runsShell,
  toBackup,
  toMarkdown,
} from './files'
import {
  MAX_TEXT,
  count,
  freeName,
  merge,
  openLibrary,
  readPrefs,
  sorted,
  summary,
  takeOver,
} from './library'
import { getLibrary, getPrefs, setLibrary, setPrefs, setProject } from './state'

const LIBRARY = 'library'
const PREFS = 'prefs'
const DAMAGED = 'library-damaged'
const MOVED = 'isLibraryMoved'

const TRIES = 8
const MAX_PROJECT_FILES = 200
const MAX_IMPORT_FILES = 2000
const MAX_FILE_SIZE = 200_000
const MAX_COMMANDS = 100
/** Folders in a folder that hold no prompts of the person's. */
const NOT_PROMPTS = /^(?:\.|node_modules$)/

export const reason = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/** Loads the library into this session. */
export async function load($: EngineInterface): Promise<PromptLibrary> {
  const now = await $.clock.now()
  const kept = await $.store.get(LIBRARY)
  const { library } = openLibrary(kept, now)
  await setLibrary($, () => library)

  return library
}

/**
 * Changes the library, in the store first and then on screen. Another session
 * may write at the same moment, so each try starts from what the store holds
 * now and only lands if nobody wrote in between.
 */
export async function change(
  $: EngineInterface,
  edit: (from: PromptLibrary, now: number) => PromptLibrary,
): Promise<PromptLibrary> {
  const now = await $.clock.now()
  for (let tried = 0; tried < TRIES; tried++) {
    const held = await $.store.get(LIBRARY, { isVersioned: true })
    const opened = openLibrary(held.value, now)
    if (opened.isNewer) {
      throw new Error(
        'a newer version of this mod saved the library; update the mod first',
      )
    }
    const next = edit(opened.library, now)
    if (next === opened.library) {
      await setLibrary($, () => next)

      return next
    }
    if (opened.isDamaged) {
      await $.store.set(DAMAGED, held.value)
    }
    const { isSet } = await $.store.set(LIBRARY, next, { ifVersion: held.version })
    if (isSet) {
      await setLibrary($, () => next)

      return next
    }
  }
  throw new Error('other sessions kept writing to the library; try again')
}

/**
 * Prompt Keeper was a mod of its own before it became a part of this one. What it
 * saved is taken over once, next to what is here, and its own copy stays as it is.
 */
export async function bringPrompts($: EngineInterface): Promise<void> {
  if ((await $.store.get(MOVED)) === true) {
    return
  }
  const kept = await savedAs($, [/^prompt-keeper_(?!inline-)[\w-]+\.json$/])
  if (kept.length === 0) {
    return
  }
  for (const saved of kept) {
    const { library } = openLibrary(saved[LIBRARY], await $.clock.now())
    await change($, from => takeOver(from, library))
    if (saved[PREFS] !== undefined && (await $.store.get(PREFS)) === undefined) {
      await $.store.set(PREFS, readPrefs(saved[PREFS]))
    }
  }
  await $.store.set(MOVED, true)
}

export async function loadPrefs($: EngineInterface): Promise<PromptPrefs> {
  const kept = readPrefs(await $.store.get(PREFS))
  await setPrefs($, () => kept)

  return kept
}

export async function savePrefs(
  $: EngineInterface,
  more: Partial<PromptPrefs>,
): Promise<PromptPrefs> {
  const next = { ...readPrefs(await $.store.get(PREFS)), ...more }
  await $.store.set(PREFS, next)
  await setPrefs($, () => next)

  return next
}

type Folder = { files: { path: string; content: string }[]; skipped: number }

/**
 * The Markdown files of a folder, and of the folders in it, as path and text.
 * `skipped` counts the ones that are too large, too many or not readable.
 */
async function readFolder(
  $: EngineInterface,
  folder: string,
  depth: number,
  most: number,
): Promise<Folder> {
  const files: Folder['files'] = []
  let skipped = 0
  const waiting = [{ folder, depth }]
  for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) {
    let entries: Awaited<ReturnType<typeof $.fs.list>>
    try {
      entries = await $.fs.list(next.folder)
    } catch (error) {
      if (next.folder === folder) {
        throw error
      }
      continue
    }
    for (const entry of entries) {
      const path = join(next.folder, entry.name)
      if (entry.kind === 'dir' && next.depth > 0 && !NOT_PROMPTS.test(entry.name)) {
        waiting.push({ folder: path, depth: next.depth - 1 })
      }
      if (entry.kind !== 'file' || !/\.(md|markdown)$/i.test(entry.name)) {
        continue
      }
      if (entry.size > MAX_FILE_SIZE || files.length >= most) {
        skipped++
        continue
      }
      try {
        files.push({ path, content: await $.fs.read(path) })
      } catch {
        skipped++
      }
    }
  }

  return { files, skipped }
}

/** Reads the project's `.claude/prompts`. Most projects have none. */
export async function loadProject($: EngineInterface): Promise<ProjectPrompt[]> {
  const found: ProjectPrompt[] = []
  try {
    const now = await $.clock.now()
    const folder = join(join(await $.session.root(), '.claude'), 'prompts')
    const { files } = await readFolder($, folder, 1, MAX_PROJECT_FILES)
    for (const { path, content } of files) {
      const one = fromMarkdown(path, content, now)
      if (one !== undefined && one.text.length <= MAX_TEXT) {
        const { text, description, tags } = one
        const name = freeName(found, one.name)
        found.push({ name, text, description, tags, file: path })
      }
    }
  } catch {
    // No such folder, or none this session may read.
  }
  found.sort((a, b) => a.name.localeCompare(b.name))
  await setProject($, () => found)

  return found
}

type Registered = { description: string; dispose: () => unknown }

// The commands this copy of the module holds: its own, and one per prompt.
const own = new Set<string>()
const registered = new Map<string, Registered>()
type Wanted = { prompts: SavedPrompt[]; which: PromptPrefs['commands'] }
let wanted: Wanted | undefined
let isSyncing = false

/** Whether a command is this mod's, and not another plugin's of a like name. */
export const isOwnCommand = (command: string): boolean =>
  own.has(command) || registered.has(command)

/** Adds the mod's own commands. One whose name is taken is left out. */
export async function addCommands(
  $: EngineInterface,
  specs: readonly CommandSpec[],
): Promise<void> {
  for (const spec of specs) {
    try {
      await $.command.register(spec)
      own.add(spec.name)
    } catch (error) {
      $.ui.log(`/${spec.name} is not available: ${reason(error)}`, { to: 'debug' })
    }
  }
}

/** Names taken by the mod's own commands, which no prompt can have as `/p-…`. */
export const RESERVED: readonly string[] = [
  'send',
  'stop',
  'save',
  'del',
  'export',
  'import',
]

async function syncOnce(
  $: EngineInterface,
  prompts: readonly SavedPrompt[],
  which: PromptPrefs['commands'],
): Promise<void> {
  const list = which === 'off' ? [] : sorted(prompts, 'most')
  const chosen = new Map(
    list
      .filter(one => (which === 'all' || one.isPinned) && !RESERVED.includes(one.name))
      .slice(0, MAX_COMMANDS)
      .map(one => [`p-${one.name}`, summary(one).slice(0, 120)]),
  )
  for (const [name, held] of registered) {
    if (chosen.get(name) !== held.description) {
      registered.delete(name)
      await held.dispose()
    }
  }
  for (const [name, description] of chosen) {
    if (registered.has(name)) {
      continue
    }
    try {
      const { dispose } = await $.command.register({
        name,
        description,
        argumentHint: '[text]',
        immediate: true,
      })
      registered.set(name, { description, dispose })
    } catch {
      // Another plugin or a command file has that name. `/p <name>` still works.
    }
  }
}

/** Matches the `/p-<name>` commands to the library. Calls in a row run once. */
export async function syncCommands($: EngineInterface): Promise<void> {
  const { prompts } = await getLibrary($)
  const { commands } = await getPrefs($)
  wanted = { prompts, which: commands }
  if (isSyncing) {
    return
  }
  isSyncing = true
  try {
    while (wanted !== undefined) {
      const next: Wanted = wanted
      wanted = undefined
      await syncOnce($, next.prompts, next.which)
    }
  } finally {
    isSyncing = false
  }
}

/** Everything this session shows, read again from where it is kept. */
export async function refresh($: EngineInterface): Promise<void> {
  await load($)
  await loadPrefs($)
  await syncCommands($)
}

/** Windows sets the first; a shell there may set the second in its own style. */
export async function homeFolder($: EngineInterface): Promise<string> {
  return (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? ''
}

type Found = { prompts: SavedPrompt[]; skipped: number; withShell: number }

async function readFiles(
  $: EngineInterface,
  path: string,
  isCommands: boolean,
  now: number,
): Promise<Found> {
  const { kind, size } = await $.fs.stat(path)
  if (kind === 'file' && /\.json$/i.test(path)) {
    return { prompts: fromBackup(await $.fs.read(path), now), skipped: 0, withShell: 0 }
  }
  if (kind === 'file' && size > MAX_FILE_SIZE) {
    return { prompts: [], skipped: 1, withShell: 0 }
  }
  const { files, skipped }: Folder =
    kind === 'dir'
      ? await readFolder($, path, 3, MAX_IMPORT_FILES)
      : { files: [{ path, content: await $.fs.read(path) }], skipped: 0 }
  const prompts = files.flatMap(file => {
    const one = fromMarkdown(file.path, file.content, now)

    return one === undefined
      ? []
      : [isCommands ? { ...one, text: fromCommand(one.text) } : one]
  })

  return {
    prompts,
    skipped,
    withShell: prompts.filter(one => runsShell(one.text)).length,
  }
}

const list = (names: readonly string[]): string =>
  names.length > 8
    ? `${names.slice(0, 8).join(', ')} and ${names.length - 8} more`
    : names.join(', ')

/**
 * Brings prompts in from a backup (its path, or its text pasted in), a Markdown
 * file or a folder of them, or, for the word `commands`, from Claude Code's own
 * command folders. Answers what happened, in words. Nothing already saved is
 * changed.
 */
export async function bringIn($: EngineInterface, typed: string): Promise<string> {
  const now = await $.clock.now()
  const home = await homeFolder($)
  const isCommands = typed.trim().toLowerCase() === 'commands'
  const found: Found = { prompts: [], skipped: 0, withShell: 0 }
  if (isCommands) {
    const root = await $.session.root()
    for (const folder of new Set([home, root])) {
      try {
        const more = await readFiles(
          $,
          join(join(folder, '.claude'), 'commands'),
          true,
          now,
        )
        found.prompts.push(...more.prompts)
        found.skipped += more.skipped
        found.withShell += more.withShell
      } catch {
        // No commands folder there.
      }
    }
    if (found.prompts.length + found.skipped === 0) {
      return 'No command files found in .claude/commands, here or in your home folder.'
    }
  } else if (/^\s*[[{]/.test(typed)) {
    try {
      found.prompts.push(...fromBackup(typed, now))
    } catch (error) {
      return `That is not a backup this mod can read: ${reason(error)}`
    }
  } else {
    const path = readPath(typed, home)
    try {
      const more = await readFiles($, path, false, now)
      found.prompts.push(...more.prompts)
      found.skipped += more.skipped
      found.withShell += more.withShell
    } catch (error) {
      return `Could not read ${path}: ${reason(error)}`
    }
  }

  const fits = found.prompts.filter(one => one.text.length <= MAX_TEXT)
  const tooLong = found.prompts.length - fits.length
  let merged: ReturnType<typeof merge> | undefined
  await change($, from => {
    merged = merge(from, fits)

    return merged.library
  })
  await syncCommands($)
  const { added = [], same = [], renamed = [] } = merged ?? {}
  const lines = [
    added.length > 0 ? `Added ${count(added.length, 'prompt')}: ${list(added)}.` : '',
    renamed.length > 0
      ? `Names already in use, so saved as: ${list(renamed.map(([, name]) => name))}.`
      : '',
    same.length > 0 ? `${count(same.length, 'prompt')} you already had.` : '',
    tooLong > 0
      ? `${count(tooLong, 'prompt')} too long to save (over ${MAX_TEXT} characters).`
      : '',
    found.skipped > 0
      ? `${count(found.skipped, 'file')} left out: too large, not readable, or past the first ${MAX_IMPORT_FILES}.`
      : '',
    found.withShell > 0
      ? `${count(found.withShell, 'prompt')} with !\`command\` lines: those only run in real commands, so edit them out.`
      : '',
  ].filter(line => line !== '')

  return lines.length > 0 ? lines.join('\n') : 'No prompts found there.'
}

/** Writes a file only where none is there yet; says whether it did. */
async function writeNew(
  $: EngineInterface,
  path: string,
  text: string,
): Promise<boolean> {
  const { isSet } = await $.fs.write(path, text, { ifVersion: 0 })

  return isSet
}

async function exportFolder(
  $: EngineInterface,
  folder: string,
  prompts: readonly SavedPrompt[],
): Promise<string> {
  const written: string[] = []
  const kept: string[] = []
  for (const one of prompts) {
    const isNew = await writeNew($, join(folder, `${one.name}.md`), toMarkdown(one))
    ;(isNew ? written : kept).push(one.name)
  }
  const done = `Wrote ${count(written.length, 'Markdown file')} to ${folder}.`

  return kept.length === 0
    ? done
    : `${done}\nLeft alone, as files with those names are already there: ${list(kept)}.`
}

async function isFolder($: EngineInterface, path: string): Promise<boolean> {
  try {
    return (await $.fs.stat(path)).kind === 'dir'
  } catch {
    return false
  }
}

/**
 * Writes the library out: one JSON backup, or, for a folder, one Markdown file
 * per prompt. It never writes over a file. Answers what happened, in words.
 */
export async function takeOut($: EngineInterface, typed: string): Promise<string> {
  const from = await load($)
  if (from.prompts.length === 0) {
    return 'There are no prompts to export yet.'
  }
  const now = await $.clock.now()
  const home = await homeFolder($)
  const path = readPath(typed, home)
  try {
    // `joe.smith` looks like a file, but may be a folder that is there.
    if (path !== '' && (!/\.\w{1,8}$/.test(path) || (await isFolder($, path)))) {
      return await exportFolder(
        $,
        path.replace(/(?<=.)[\\/]+$/, ''),
        sorted(from.prompts, 'name'),
      )
    }
    if (path !== '' && !/\.json$/i.test(path)) {
      return 'Give a folder for Markdown files, or a file name that ends in .json for a backup. A new folder with a dot in its name needs a / at its end.'
    }
    const backup = toBackup(from, now)
    if (path !== '') {
      return (await writeNew($, path, backup))
        ? `Saved ${count(from.prompts.length, 'prompt')} to ${path}.`
        : `${path} is already there. Give another name.`
    }
    const folder = home === '' ? await $.session.cwd() : home
    for (let number = 1; number <= 50; number++) {
      const end = number === 1 ? '' : `-${number}`
      const file = join(folder, `info-plus-prompts-${localDate(now)}${end}.json`)
      if (await writeNew($, file, backup)) {
        return `Saved ${count(from.prompts.length, 'prompt')} to ${file}.`
      }
    }

    return `There are already 50 backups from today in ${folder}. Give a file name.`
  } catch (error) {
    return `Could not write the export: ${reason(error)}`
  }
}
