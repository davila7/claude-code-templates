// What the buttons of the prompts page do to the library.
import type { EngineInterface } from 'claude-code'

import type { PromptDraft, PromptLibrary, PromptView, SavedPrompt } from '../../types'
import { change, load, reason, syncCommands } from './keep'
import { freeName, goBack, problemWith, readRepeat, readTags, save, slug } from './library'
import { follow } from './repeat'
import {
  NO_DRAFT,
  getDraft,
  getFilter,
  getLastSent,
  getLibrary,
  getParked,
  getProject,
  getView,
  isSameDraft,
  setDraft,
  setParked,
  setView,
} from './state'
import { focusOn, formNumber } from './use'

const IMPROVE_MODEL = 'sonnet'
const IMPROVE_TOKENS = 16_000

const IMPROVE = `You improve prompts that a person saves and reuses with a coding assistant.
Rewrite the prompt you are given so that it is clearer, more specific and easier to act on.
Keep its intent, its language and its rough length. Do not carry the prompt out.
Keep every {{blank}} exactly as written, and add one only where the prompt plainly needs a value that changes each time.
Answer with the rewritten prompt alone: no introduction, no quotes, no code fence.`

/** Runs a change and tells the person when it fails; false where it did. */
export async function attempt(
  $: EngineInterface,
  edit: (from: PromptLibrary, now: number) => PromptLibrary,
): Promise<boolean> {
  try {
    await change($, edit)
    await syncCommands($)

    return true
  } catch (error) {
    $.ui.toast(`Not saved: ${reason(error)}`)

    return false
  }
}

/** What has the keys first in a view. */
async function firstOf($: EngineInterface, view: PromptView): Promise<string> {
  switch (view.at) {
    case 'list': {
      const isEmpty =
        (await getLibrary($)).prompts.length + (await getProject($)).length === 0

      return isEmpty ? 'new' : `search:${(await getFilter($)).form}`
    }
    case 'edit':
      return `${view.name === null ? 'name' : 'text'}:${view.form}`
    case 'transfer':
      return `in:${view.form}`
    default:
      return 'back'
  }
}

/** Turns the prompts page to another of its views. */
export async function show($: EngineInterface, next: PromptView): Promise<void> {
  await setView($, () => next)
  await focusOn($, await firstOf($, next))
}

export const draftOf = (one: SavedPrompt): PromptDraft => ({
  name: one.name,
  description: one.description,
  tags: one.tags.join(', '),
  text: one.text,
  repeat: String(one.repeat ?? ''),
})

/**
 * Opens the editor on a prompt, or, with no name, on a new one. `was` is the
 * prompt as saved, to tell whether another session changes it meanwhile.
 */
export async function openEditor(
  $: EngineInterface,
  name: string | null,
  initial: PromptDraft,
  was: PromptDraft | null = null,
): Promise<void> {
  await setDraft($, () => initial)
  await show($, {
    at: 'edit',
    form: formNumber(),
    name,
    was,
    initial,
    error: '',
    isRisky: false,
    isBusy: false,
    suggestion: '',
  })
}

/** Opens the editor on a saved prompt as it is now, in any session. */
export async function editSaved($: EngineInterface, name: string): Promise<void> {
  const one = (await load($)).prompts.find(own => own.name === name)
  if (one === undefined) {
    $.ui.toast(`"${name}" is not in the library any more.`)
  } else {
    await openEditor($, name, draftOf(one), draftOf(one))
  }
}

/** Goes on with an edit that was put aside. */
export async function resume($: EngineInterface, id: number): Promise<void> {
  const held = (await getParked($)).find(one => one.id === id)
  if (held !== undefined) {
    await setParked($, all => all.filter(one => one.id !== id))
    await openEditor($, held.name, held.draft, held.was)
  }
}

/** Puts an earlier text back, in the library and in the editor behind it. */
export async function bringBack(
  $: EngineInterface,
  name: string,
  text: string,
): Promise<void> {
  if (!(await attempt($, (from, now) => goBack(from, name, text, now)))) {
    return
  }
  const one = (await getLibrary($)).prompts.find(own => own.name === name)
  await setDraft($, typed => ({ ...typed, text }))
  await setView($, now =>
    now.at === 'history' && one !== undefined ? { ...now, was: draftOf(one) } : now,
  )
  $.ui.toast(`"${name}" is back to that version.`)
}

/** Starts a new prompt from what stands in the prompt box, if anything does. */
export async function openNew($: EngineInterface): Promise<void> {
  let text = ''
  try {
    text = (await $.prompt.read()).text.trim()
  } catch {
    // No box to read: the form starts empty.
  }
  await openEditor($, null, { ...NO_DRAFT, text })
}

async function setError(
  $: EngineInterface,
  error: string,
  isRisky = false,
): Promise<void> {
  await setView($, now => (now.at === 'edit' ? { ...now, error, isRisky } : now))
  const now = await getView($)
  if (isRisky && now.at === 'edit') {
    await focusOn($, `text:${now.form}`)
  }
}

/** Whether a text holds what looks like a key, a token or a password. */
export async function looksSecret($: EngineInterface, text: string): Promise<boolean> {
  try {
    return (await $.session.redact(text)) !== text
  } catch {
    return false
  }
}

let isSaving = false

/**
 * Saves the open editor's fields, or says in the form what is in the way. A second
 * press while it does is the same press: under a new name it would save another prompt.
 */
export async function saveEditor($: EngineInterface, isSure: boolean): Promise<void> {
  if (isSaving) {
    return
  }
  isSaving = true
  try {
    await saveFields($, isSure)
  } finally {
    isSaving = false
  }
}

async function saveFields($: EngineInterface, isSure: boolean): Promise<void> {
  const form = await getView($)
  if (form.at !== 'edit') {
    return
  }
  const typed = await getDraft($)
  const problem = problemWith(typed.name, typed.text)
  if (problem !== '') {
    await setError($, problem)

    return
  }
  const name = slug(typed.name)
  const { prompts } = await load($)
  if (name !== form.name && prompts.some(one => one.name === name)) {
    await setError($, `You already have a prompt called "${name}". Pick another name.`)

    return
  }
  const stored = prompts.find(one => one.name === form.name)
  if (
    form.was !== null &&
    stored !== undefined &&
    !isSameDraft(draftOf(stored), form.was)
  ) {
    const error = `Another session changed "${stored.name}" after you opened it. Save again to put yours over it; the other text stays in its history.`
    await setView($, now =>
      now.at === 'edit' ? { ...now, was: draftOf(stored), error } : now,
    )

    return
  }
  if (!isSure && (await looksSecret($, typed.text))) {
    await setError(
      $,
      'This looks like it holds a key or a password. Prompts are kept as plain text on this computer.',
      true,
    )

    return
  }
  const repeat = readRepeat(typed.repeat)
  const isSaved = await attempt($, (from, now) =>
    save(
      from,
      {
        name,
        text: typed.text,
        description: typed.description,
        tags: readTags(typed.tags),
        repeat,
      },
      now,
      form.name ?? undefined,
    ),
  )
  if (isSaved) {
    const isEnded =
      form.name !== null && (await follow($, form.name, { name, most: repeat }))
    await show($, { at: 'list' })
    $.ui.toast(
      isEnded
        ? `Saved "${name}". It stopped repeating.`
        : `Saved "${name}". Use it with /p ${name}`,
    )
  }
}

export async function useLastSent($: EngineInterface): Promise<void> {
  const text = await getLastSent($)
  const typed = await getDraft($)
  const form = await getView($)
  if (text !== '' && form.at === 'edit') {
    await openEditor($, form.name, { ...typed, text }, form.was)
  }
}

/** A copy of a prompt, opened in the editor under a name of its own. */
export async function openCopy(
  $: EngineInterface,
  one: { name: string; text: string; description: string; tags: string[] },
): Promise<void> {
  const { prompts } = await getLibrary($)
  await openEditor($, null, {
    name: freeName(prompts, one.name),
    description: one.description,
    tags: one.tags.join(', '),
    text: one.text,
  })
}

/** The open editor's fields as they stand, as a new prompt with a free name. */
export async function duplicate($: EngineInterface, name: string): Promise<void> {
  const { prompts } = await getLibrary($)
  const typed = await getDraft($)
  await openEditor($, null, { ...typed, name: freeName(prompts, name) })
}

/** Asks Claude for a better wording. The person decides whether to take it. */
export async function improve($: EngineInterface): Promise<void> {
  const { text } = await getDraft($)
  const form = await getView($)
  if (form.at !== 'edit' || form.isBusy) {
    return
  }
  if (text.trim() === '') {
    await setError($, 'Write the prompt first.')

    return
  }
  const settle = async (more: { suggestion: string; error: string }): Promise<void> => {
    await setView($, now =>
      now.at === 'edit' && now.form === form.form
        ? { ...now, ...more, isBusy: false }
        : now,
    )
  }
  await setView($, now =>
    now.at === 'edit' ? { ...now, isBusy: true, error: '', suggestion: '' } : now,
  )
  try {
    const answer = await $.model.complete({
      model: IMPROVE_MODEL,
      system: IMPROVE,
      prompt: `<prompt>\n${text}\n</prompt>`,
      maxTokens: IMPROVE_TOKENS,
    })
    if (answer.isAnswered && answer.usage.output_tokens >= IMPROVE_TOKENS) {
      await settle({
        suggestion: '',
        error: 'This prompt is too long to improve at once.',
      })

      return
    }
    const better = answer.isAnswered
      ? answer.text.trim().replace(/^<prompt>\s*|\s*<\/prompt>$/g, '')
      : ''
    await settle(
      better === ''
        ? { suggestion: '', error: 'Claude gave no answer. Try again in a moment.' }
        : { suggestion: better, error: '' },
    )
  } catch (error) {
    await settle({ suggestion: '', error: `Could not ask Claude: ${reason(error)}` })
  }
}

export async function takeSuggestion($: EngineInterface): Promise<void> {
  const form = await getView($)
  const typed = await getDraft($)
  if (form.at === 'edit' && form.suggestion !== '') {
    await openEditor($, form.name, { ...typed, text: form.suggestion }, form.was)
  }
}
