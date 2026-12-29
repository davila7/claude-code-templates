// The commands that save and use prompts, and the `;;name` in a message.
import type { CommandRunResult, CommandSpec, EngineInterface } from 'claude-code'

import { blanksOf, expand, fill, isRequired, valueOf } from './blanks'
import { looksSecret, openEditor } from './edit'
import { bringIn, change, load, loadProject, refresh, syncCommands, takeOut } from './keep'
import {
  TRASH_DAYS,
  find,
  match,
  preview,
  problemWith,
  readTags,
  remove,
  save,
  slug,
  sorted,
  summary,
} from './library'
import {
  NO_DRAFT,
  NO_FILTER,
  getFilter,
  getLastSent,
  getLibrary,
  getPrefs,
  park,
  setFilter,
  setView,
} from './state'
import { follow, stopRepeat } from './repeat'
import type { Target } from './use'
import { fillAuto, focusOn, openPrompts, start, targetNamed, targets } from './use'

/** The commands of the prompts page. */
export const COMMANDS: readonly CommandSpec[] = [
  {
    name: 'prompts',
    description: 'Open your prompt library',
    argumentHint: '[search]',
    immediate: true,
  },
  {
    name: 'p',
    description: 'Put a saved prompt in the prompt box (no name: list them)',
    argumentHint: '[name] [text]',
    immediate: true,
  },
  {
    name: 'p-send',
    description: 'Send a saved prompt right away',
    argumentHint: '<name> [text]',
  },
  {
    name: 'p-stop',
    description: 'Stop the prompt that is repeating',
    immediate: true,
  },
  {
    name: 'p-save',
    description: 'Save a prompt, or your last message, under a name',
    argumentHint: '<name> [#tag] [prompt]',
    immediate: true,
  },
  {
    name: 'p-del',
    description: 'Delete a saved prompt (it stays in the trash for a while)',
    argumentHint: '<name>',
    immediate: true,
  },
  {
    name: 'p-export',
    description: 'Save your prompts to a backup file or a folder',
    argumentHint: '[file.json or folder]',
  },
  {
    name: 'p-import',
    description: 'Add prompts from a backup, Markdown files or your commands',
    argumentHint: '<path or "commands">',
  },
]
const INLINE = /(^|\s);;([a-z0-9][a-z0-9_-]*)(?=$|[\s.,;:!?)])/g

/** An answer for the person alone: no request carries it to the model. */
export const say = (text: string): CommandRunResult => ({ text, isTextDisplayOnly: true })

async function listing($: EngineInterface): Promise<string> {
  const all = await targets($)
  if (all.length === 0) {
    return 'No prompts yet. Save one with /p-save <name> <prompt>, or open /prompts.'
  }
  const own = sorted((await getLibrary($)).prompts, (await getPrefs($)).sort)
  const shared = all.filter(one => one.source === 'project').map(one => one.prompt)

  return [
    ...own.map(
      one => `${one.isPinned ? '★ ' : ''}${one.name}: ${preview(summary(one), 70)}`,
    ),
    ...(shared.length > 0 ? ['', 'From this project:'] : []),
    ...shared.map(one => `${one.name}: ${preview(summary(one), 70)}`),
  ].join('\n')
}

async function useOne(
  $: EngineInterface,
  target: Target,
  typed: string,
  how: 'insert' | 'send',
): Promise<CommandRunResult> {
  const { text, isDone } = await start($, target, { how, typed })
  if (isDone) {
    $.ui.toast(text)

    return {}
  }

  return say(text)
}

/** `/p-<name>`: the prompt is known, so all that was typed is for its blanks. */
async function runOne(
  $: EngineInterface,
  name: string,
  typed: string,
): Promise<CommandRunResult> {
  const target = await targetNamed($, 'own', name)

  return target === undefined
    ? say(`"${name}" is not in the library any more.`)
    : useOne($, target, typed, 'insert')
}

async function runUse(
  $: EngineInterface,
  typed: string,
  how: 'insert' | 'send',
): Promise<CommandRunResult> {
  if (typed.trim() === '') {
    return say(await listing($))
  }
  const all = await targets($)
  const found = match(
    all.map(one => ({ name: one.prompt.name, target: one })),
    typed,
  )
  if (found === undefined) {
    return say(`No single prompt matches "${typed.trim()}".\n\n${await listing($)}`)
  }

  return useOne($, found.prompt.target, found.rest, how)
}

async function runSave($: EngineInterface, typed: string): Promise<CommandRunResult> {
  const [, first = '', rest = ''] = /^\s*(\S*)\s*([\s\S]*)$/.exec(typed) ?? []
  const name = slug(first)
  const [, tagged = '', written = ''] =
    /^((?:#[\w-]+(?:\s+|$))*)([\s\S]*)$/.exec(rest) ?? []
  const text = written.trim() === '' ? await getLastSent($) : written
  if (name === '') {
    return say(
      'Usage: /p-save <name> [#tag] <prompt>\nWith no prompt, it saves the last message you sent.',
    )
  }
  const problem = problemWith(name, text)
  if (problem !== '') {
    return say(
      written.trim() === ''
        ? `Nothing to save yet: write the prompt after the name, as in /p-save ${name} Review this file.`
        : problem,
    )
  }
  const isNew = !(await getLibrary($)).prompts.some(one => one.name === name)
  const tags = readTags(tagged)
  await change($, (from, now) =>
    save(from, { name, text, ...(tags.length > 0 ? { tags } : {}) }, now),
  )
  await syncCommands($)
  const warning = (await looksSecret($, text))
    ? '\nIt looks like it holds a key or a password. Prompts are kept as plain text, so take it out if it does.'
    : ''

  return say(
    isNew
      ? `Saved "${name}". Use it with /p ${name}.${warning}`
      : `Saved "${name}" over the text it had. The old one is in its history in /prompts.${warning}`,
  )
}

async function runDelete($: EngineInterface, typed: string): Promise<CommandRunResult> {
  const name = slug(typed)
  const { prompts } = await getLibrary($)
  if (name === '' || !prompts.some(one => one.name === name)) {
    const close = find(prompts, name)
    const hint = close === undefined ? '' : ` Did you mean "${close.name}"?`

    return say(
      name === '' ? 'Usage: /p-del <name>' : `No prompt is called "${name}".${hint}`,
    )
  }
  await change($, (from, now) => remove(from, name, now))
  const isEnded = await follow($, name, { name, most: 0 })
  await syncCommands($)

  return say(
    `Deleted "${name}". It stays in the trash in /prompts for ${TRASH_DAYS} days.${isEnded ? ' It stopped repeating.' : ''}`,
  )
}

export async function runCommand(
  $: EngineInterface,
  command: string,
  args: string,
): Promise<CommandRunResult> {
  if (command === 'p-stop') {
    // Before anything is read: it has to work where the library can't be.
    return say(await stopRepeat($))
  }
  await refresh($)
  if (['prompts', 'p', 'p-send'].includes(command)) {
    await loadProject($)
  }
  switch (command) {
    case 'prompts': {
      const query = args.trim()
      await park($)
      await setView($, () => ({ at: 'list' }))
      const form = (await getFilter($)).form + 1
      await setFilter($, () => ({ ...NO_FILTER, query, initial: query, form }))
      if (!(await openPrompts($))) {
        return say(await listing($))
      }
      await focusOn($, `search:${form}`)

      return {}
    }
    case 'p':
      return runUse($, args, 'insert')
    case 'p-send':
      return runUse($, args, 'send')
    case 'p-save':
      return runSave($, args)
    case 'p-del':
      return runDelete($, args)
    case 'p-export':
      return say(await takeOut($, args))
    case 'p-import':
      return say(
        args.trim() === ''
          ? 'Usage: /p-import <backup.json, file.md or folder>\nOr /p-import commands, for your Claude Code command files.'
          : await bringIn($, args),
      )
    default:
      return runOne($, command.slice(2), args)
  }
}

/**
 * A message with each `;;name` swapped for that prompt. `stop` says why it can't
 * go: a prompt in it has blanks that nothing here can fill, or lacks a piece.
 */
export async function swapInline(
  $: EngineInterface,
  text: string,
): Promise<{ text: string; stop?: string }> {
  // Read again, for a prompt that another session saved.
  const { prompts } = await load($)
  let swapped = ''
  let from = 0
  for (const found of text.matchAll(INLINE)) {
    const [whole, before = '', name = ''] = found
    const one = prompts.find(own => own.name === name)
    if (one === undefined) {
      continue
    }
    const { parts, missing } = expand(
      one.text,
      other => prompts.find(own => own.name === other)?.text,
    )
    const values = await fillAuto($, parts)
    const open = blanksOf(parts).filter(
      blank => isRequired(blank) && valueOf(values, blank.key) === undefined,
    )
    if (open.length > 0) {
      const labels = open.map(blank => blank.label).join(', ')

      return {
        text,
        stop: `the saved prompt ";;${name}" still needs: ${labels}. Fill it in with /p ${name}`,
      }
    }
    if (missing.length > 0) {
      return {
        text,
        stop: `the saved prompt ";;${name}" asks for ${missing.join(', ')}, which could not be put in`,
      }
    }
    swapped += text.slice(from, found.index) + before + fill(parts, values).text
    from = found.index + whole.length
  }

  return { text: swapped + text.slice(from) }
}

/** Starts a new prompt from a text, such as the one a menu was opened on. */
export async function openWith($: EngineInterface, text: string): Promise<void> {
  await park($)
  await openEditor($, null, { ...NO_DRAFT, text: text.trim() })
  await openPrompts($)
}
