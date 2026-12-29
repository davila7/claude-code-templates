// The blanks in a prompt: reading them, and filling them in. No `$` in here.
import type { PromptBlank } from '../../types'

/** Blanks that fill themselves. Where one has nothing to give, it is asked. */
export const AUTO_KEYS = [
  'date',
  'time',
  'folder',
  'path',
  'branch',
  'selection',
  'draft',
  'reply',
  'args',
] as const

export type AutoKey = (typeof AUTO_KEYS)[number]

export type Part =
  | { kind: 'text'; text: string }
  | { kind: 'blank'; blank: PromptBlank; raw: string }
  | { kind: 'include'; name: string; raw: string }
  | { kind: 'cursor' }

/** The longest text that prompts put inside each other may add up to. */
const MAX_EXPANDED = 200_000
const MAX_DEPTH = 5

const TOKEN = /\\\\(?=\{\{)|\\\{\{|\{\{([^{}\n]{1,400})\}\}|\$ARGUMENTS\b/g
const LABEL = String.raw`\p{L}[\p{L}\p{N} _-]{0,39}`
const BLANK = new RegExp(String.raw`^\s*(${LABEL}?)\s*(?:([=:])([\s\S]*))?$`, 'u')

export const isAuto = (key: string): key is AutoKey =>
  (AUTO_KEYS as readonly string[]).includes(key)

/** `File path`, `file_path` and `file-path` are one blank. */
export const blankKey = (label: string): string =>
  label
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '-')

const readBlank = (inside: string): PromptBlank | undefined => {
  const [, label = '', mark, after = ''] = BLANK.exec(inside) ?? []
  if (label.trim() === '') {
    return undefined
  }
  const base = { key: blankKey(label), label: label.trim(), hint: '', options: [] }
  if (mark === '=') {
    return { ...base, fallback: after.trim() }
  }
  if (mark === ':') {
    const options = [...new Set(after.split('|').map(one => one.trim()))].filter(
      one => one !== '',
    )

    return options.length > 1
      ? { ...base, options, fallback: options[0] }
      : { ...base, hint: options[0] ?? '' }
  }

  return base
}

export const parse = (text: string): Part[] => {
  const parts: Part[] = []
  let from = 0
  const addText = (more: string) => {
    const last = parts.at(-1)
    if (more === '') {
      return
    }
    if (last?.kind === 'text') {
      last.text += more
    } else {
      parts.push({ kind: 'text', text: more })
    }
  }

  for (const found of text.matchAll(TOKEN)) {
    const raw = found[0]
    const at = found.index
    addText(text.slice(from, at))
    from = at + raw.length

    if (raw === '\\{{') {
      addText('{{')
      continue
    }
    if (raw === '\\\\') {
      // `C:\\{{name}}`: a backslash of the text's own, then a blank.
      addText('\\')
      continue
    }
    if (raw === '$ARGUMENTS') {
      const blank = { key: 'args', label: 'args', hint: '', options: [] }
      parts.push({ kind: 'blank', blank, raw })
      continue
    }
    // `${{ x }}` is a GitHub Actions expression and `{{{x}}}` a raw Handlebars
    // one: both are part of the prompt's own text.
    const before = text[at - 1]
    if (before === '$' || before === '{' || text[from] === '}') {
      addText(raw)
      continue
    }
    const inside = found[1] ?? ''
    const include = /^\s*prompt\s*:\s*([\w-]+)\s*$/i.exec(inside)
    if (include?.[1] !== undefined) {
      parts.push({ kind: 'include', name: include[1].toLowerCase(), raw })
      continue
    }
    if (/^\s*cursor\s*$/i.test(inside)) {
      parts.push({ kind: 'cursor' })
      continue
    }
    const blank = readBlank(inside)
    if (blank === undefined) {
      addText(raw)
    } else {
      parts.push({ kind: 'blank', blank, raw })
    }
  }
  addText(text.slice(from))

  return parts
}

/**
 * The parts of a prompt with every `{{prompt:other}}` swapped for that prompt.
 * One that is missing, holds itself or would make the text too long stays as
 * written, and its name is in `missing`.
 */
export const expand = (
  text: string,
  lookup: (name: string) => string | undefined,
): { parts: Part[]; missing: string[] } => {
  const missing = new Set<string>()
  let length = text.length

  const walk = (from: string, inside: readonly string[]): Part[] =>
    parse(from).flatMap((part): Part[] => {
      if (part.kind !== 'include') {
        return [part]
      }
      const found = inside.includes(part.name) ? undefined : lookup(part.name)
      if (
        found === undefined ||
        inside.length >= MAX_DEPTH ||
        length + found.length > MAX_EXPANDED
      ) {
        missing.add(part.name)

        return [{ kind: 'text', text: part.raw }]
      }
      length += found.length

      return walk(found, [...inside, part.name])
    })

  const parts = walk(text, [])

  return { parts, missing: [...missing] }
}

/** Each blank once, in the order it first shows; a later default still counts. */
export const blanksOf = (parts: readonly Part[]): PromptBlank[] => {
  const blanks = new Map<string, PromptBlank>()
  for (const part of parts) {
    if (part.kind !== 'blank') {
      continue
    }
    const { blank } = part
    const known = blanks.get(blank.key)
    if (known === undefined) {
      blanks.set(blank.key, blank)
      continue
    }
    const fallback = known.fallback ?? blank.fallback
    const options = known.options.length > 0 ? known.options : blank.options
    // `{{size=huge}}` next to `{{size:small|large}}`: its default can be picked too.
    const isOffered = options.length === 0 || !fallback || options.includes(fallback)
    blanks.set(blank.key, {
      ...known,
      hint: known.hint || blank.hint,
      options: isOffered ? options : [fallback, ...options],
      ...(fallback === undefined ? {} : { fallback }),
    })
  }

  return [...blanks.values()]
}

/** What a blank's field starts with: nothing, or the choice that counts unless changed. */
export const firstOf = (blank: PromptBlank): string =>
  blank.options.length === 0 ? '' : blank.fallback || (blank.options[0] ?? '')

/** Whether a prompt can't go anywhere until the person has filled this in. */
export const isRequired = (blank: PromptBlank): boolean =>
  blank.fallback === undefined && blank.key !== 'args'

/** What a blank holds. One may be called `constructor`, so only own keys count. */
export const valueOf = (
  values: Readonly<Record<string, string>>,
  key: string,
): string | undefined => (Object.hasOwn(values, key) ? values[key] : undefined)

export type Filled = {
  text: string
  /** Where `{{cursor}}` stood, counted in `text`. */
  cursor?: number
  /** Labels of the blanks nothing filled; they stay in `text` as written. */
  left: string[]
}

export const fill = (
  parts: readonly Part[],
  values: Readonly<Record<string, string>>,
): Filled => {
  const blanks = new Map(blanksOf(parts).map(one => [one.key, one]))
  const left = new Set<string>()
  let text = ''
  let cursor: number | undefined
  for (const part of parts) {
    if (part.kind === 'text') {
      text += part.text
    } else if (part.kind === 'cursor') {
      cursor ??= text.length
    } else if (part.kind === 'include') {
      text += part.raw
    } else {
      const { key } = part.blank
      const value = valueOf(values, key) ?? blanks.get(key)?.fallback
      if (value === undefined && key !== 'args') {
        left.add(part.blank.label)
        text += part.raw
      } else {
        text += value ?? ''
      }
    }
  }

  return { text, left: [...left], ...(cursor === undefined ? {} : { cursor }) }
}

// `key=value`, or a quoted run, which is one value with no pairs in it.
const PAIR =
  /(^|\s)(?:(\p{L}[\p{L}\p{N}_-]*)=("[^"]*"|'[^']*'|\S+)|(?:"[^"]*"|'[^']*')(?=\s|$))/gu

const unquote = (word: string): string =>
  /^"[^"]*"$|^'[^']*'$/.test(word) ? word.slice(1, -1) : word

/** Takes the first word, or the first quoted run, off a text. */
const takeWord = (text: string): [word: string, rest: string] => {
  const [whole = '', quoted, single, bare] =
    /^\s*(?:"([^"]*)"|'([^']*)'|(\S+))/.exec(text) ?? []

  return [quoted ?? single ?? bare ?? '', text.slice(whole.length).trim()]
}

/**
 * Shares what was typed after a command out over the prompt's blanks:
 * `key=value` goes to its blank, and the rest to `{{args}}`, else to the blanks
 * that need something, else to the ones with a default, in order, the last one
 * taking all that remains. What no blank takes comes back as `extra`.
 */
export const share = (
  typed: string,
  blanks: readonly PromptBlank[],
  known: Readonly<Record<string, string>> = {},
): { values: Record<string, string>; extra: string } => {
  const values: Record<string, string> = { ...known }
  const byKey = new Map(blanks.map(one => [one.key, one]))
  let rest = typed
    .replace(PAIR, (whole, space: string, name?: string, value = '') => {
      const key = blankKey(name ?? '')
      if (name === undefined || !byKey.has(key)) {
        return whole
      }
      values[key] = unquote(value)

      return space
    })
    .trim()

  if (byKey.has('args')) {
    values['args'] ??= rest

    return { values, extra: '' }
  }
  if (rest === '') {
    return { values, extra: '' }
  }
  const open = blanks.filter(one => valueOf(values, one.key) === undefined)
  const needed = open.filter(isRequired)
  const targets =
    needed.length > 0
      ? needed
      : open.filter(one => one.options.length === 0 && !isAuto(one.key))
  for (const [index, target] of targets.entries()) {
    if (rest === '') {
      break
    }
    if (index === targets.length - 1) {
      values[target.key] = unquote(rest)
      rest = ''
    } else {
      const [word, after] = takeWord(rest)
      values[target.key] = word
      rest = after
    }
  }

  return { values, extra: rest }
}

/** How a prompt is called, with the blanks it takes. */
export const usage = (name: string, blanks: readonly PromptBlank[]): string => {
  const words = blanks
    .filter(one => !isAuto(one.key) || one.key === 'args')
    .map(one =>
      one.key === 'args'
        ? '[text]'
        : isRequired(one)
          ? `<${one.key}>`
          : `[${one.key}=${one.fallback ?? ''}]`,
    )

  return ['/p', name, ...words].join(' ')
}
