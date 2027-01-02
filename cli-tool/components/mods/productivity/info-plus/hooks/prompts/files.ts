// Prompts as files: Markdown with a few lines of settings on top, and one JSON
// file for a whole library. No `$` in here.
import type { PromptLibrary, SavedPrompt } from '../../types'

import { ENDLESS, readPrompt, readPrompts, slug } from './library'

const quote = (text: string): string => JSON.stringify(text)

/** One prompt as a Markdown file that this mod, or a person, can read back. */
export const toMarkdown = (one: SavedPrompt): string =>
  [
    '---',
    `name: ${one.name}`,
    ...(one.description === '' ? [] : [`description: ${quote(one.description)}`]),
    ...(one.tags.length === 0 ? [] : [`tags: [${one.tags.join(', ')}]`]),
    ...(one.repeat === undefined
      ? []
      : [`repeat: ${one.repeat === ENDLESS ? 'always' : one.repeat}`]),
    '---',
    '',
    one.text,
    '',
  ].join('\n')

const readScalar = (text: string): string => {
  const value = text.trim()
  if (/^".*"$/s.test(value)) {
    try {
      return String(JSON.parse(value))
    } catch {
      return value.slice(1, -1)
    }
  }

  return /^'.*'$/s.test(value) ? value.slice(1, -1).replaceAll("''", "'") : value
}

/**
 * The settings on top of a Markdown file and the text under them. It reads the
 * YAML such files use (`key: value`, `[a, b]`, `- a` lists, `|` and `>` text)
 * and leaves out the rest.
 */
export const splitFrontMatter = (
  content: string,
): { settings: Record<string, string>; body: string } => {
  const text = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const found = /^---[ \t]*\n(?:([\s\S]*?)\n)??---[ \t]*(?:\n|$)/.exec(text)
  if (found === null) {
    return { settings: {}, body: text.trim() }
  }
  const settings: Record<string, string> = {}
  let key = ''
  for (const line of (found[1] ?? '').split('\n')) {
    const [, name, value = ''] = /^([A-Za-z][\w-]*):(.*)$/.exec(line) ?? []
    if (name !== undefined) {
      key = name.toLowerCase()
      const isBlock = /^\s*[|>][+-]?\s*$/.test(value)
      const isQuoted = /^\s*["']/.test(value)
      settings[key] = isBlock
        ? ''
        : readScalar(isQuoted ? value : value.replace(/\s#.*$/, ''))
    } else if (key !== '' && /^\s+\S|^-\s/.test(line)) {
      const more = readScalar(line.replace(/^\s*(?:-\s+)?/, ''))
      const before = settings[key] ?? ''
      settings[key] =
        before === '' ? more : `${before}${/^\s*-\s/.test(line) ? ',' : ' '}${more}`
    }
  }

  return { settings, body: text.slice(found[0].length).trim() }
}

const baseName = (path: string): string =>
  (path.split(/[\\/]/).at(-1) ?? path).replace(/\.(md|markdown|txt)$/i, '')

/** The prompt a Markdown or text file holds, or undefined where it is empty. */
export const fromMarkdown = (
  path: string,
  content: string,
  now: number,
): SavedPrompt | undefined => {
  const { settings, body } = splitFrontMatter(content)
  const base = baseName(path)
  const name = slug(settings['name'] ?? '') || slug(base) || base

  return readPrompt(
    {
      name,
      text: body,
      description: settings['description'] ?? '',
      tags: (settings['tags'] ?? '').replace(/[[\]"']/g, ''),
      repeat: settings['repeat'],
    },
    now,
  )
}

/**
 * A Claude Code command file's text with its numbered arguments as blanks:
 * `$0` and `$ARGUMENTS[0]` are the first. `$ARGUMENTS` works as it is, and `\$1`
 * is a price there.
 */
export const fromCommand = (text: string): string =>
  text.replace(
    /\\\$(?=\d)|\$ARGUMENTS\[(\d)\]|(?<![$\w])\$(\d)(?!\d)/g,
    (_, long?: string, short?: string) => {
      const index = long ?? short

      return index === undefined ? '$' : `{{arg${Number(index) + 1}}}`
    },
  )

/** Whether a command file runs shell commands, which a saved prompt can't. */
export const runsShell = (text: string): boolean => /(^|\s)!`[^`]+`|^```!/m.test(text)

export const toBackup = (library: PromptLibrary, now: number): string =>
  `${JSON.stringify(
    {
      app: 'info-plus',
      schema: 1,
      exportedAt: new Date(now).toISOString(),
      prompts: library.prompts,
    },
    null,
    2,
  )}\n`

/** The prompts in a JSON backup, or in any list of names and texts. */
export const fromBackup = (content: string, now: number): SavedPrompt[] => {
  const data: unknown = JSON.parse(content.replace(/^\uFEFF/, ''))
  const list =
    typeof data === 'object' && data !== null && 'prompts' in data ? data.prompts : data

  return readPrompts(list, now)
}

const pad = (number: number): string => String(number).padStart(2, '0')

/** The person's own calendar day and clock, not the world's. */
export const localDate = (now: number): string => {
  const date = new Date(now)

  return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-')
}

export const localTime = (now: number): string => {
  const date = new Date(now)

  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** A path as typed: quotes off, `~` swapped for the home folder. */
export const readPath = (typed: string, home: string): string => {
  const path = typed.trim().replace(/^(["'])(.*)\1$/, '$2')

  return home !== '' && /^~(?=$|[\\/])/.test(path) ? home + path.slice(1) : path
}

/** A folder and a name in it, in the folder's own kind of slash. */
export const join = (folder: string, name: string): string => {
  const slash = folder.includes('\\') && !folder.includes('/') ? '\\' : '/'

  return /[\\/]$/.test(folder) ? folder + name : folder + slash + name
}

export const lastFolder = (path: string): string =>
  path
    .split(/[\\/]/)
    .filter(one => one !== '')
    .at(-1) ?? path
