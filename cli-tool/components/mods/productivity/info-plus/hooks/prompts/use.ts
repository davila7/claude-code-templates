// Using a prompt: filling its blanks, then putting it in the box or sending it.
import type { EngineInterface } from 'claude-code'

import { countTurns, foldPrompts, focusOnKey, getPlace, openPage } from '../place'
import type { ProjectPrompt, PromptSource, PromptView, SavedPrompt } from '../../types'
import type { Part } from './blanks'
import {
  blanksOf,
  expand,
  fill,
  firstOf,
  isAuto,
  isRequired,
  share,
  usage,
  valueOf,
} from './blanks'
import { lastFolder, localDate, localTime } from './files'
import { change, reason } from './keep'
import { count, markUsed } from './library'
import {
  arm,
  begin,
  disarm,
  drop,
  howOften,
  isCommand,
  isRepeating,
  whileSending,
} from './repeat'
import {
  getAnswers,
  getFilter,
  getLibrary,
  getProject,
  getView,
  park,
  setAnswers,
  setView,
} from './state'

export type Target =
  { source: 'own'; prompt: SavedPrompt } | { source: 'project'; prompt: ProjectPrompt }

/** Milliseconds a command gets to end before the prompt it asked for is sent. */
const SEND_LATER = 50
/** After this long the person is told what a prompt they sent is waiting for. */
const SLOW = 1200
/** This long a press on a button waits for the app to answer about the message box. */
const QUICK = 700

/** What came of using a prompt; `isDone` is false where it went nowhere. */
export type Outcome = { isDone: boolean; text: string }

/** The person's prompts, then the project's whose names they don't use. */
export async function targets($: EngineInterface): Promise<Target[]> {
  const own = (await getLibrary($)).prompts
  const taken = new Set(own.map(one => one.name))
  const shared = (await getProject($)).filter(one => !taken.has(one.name))

  return [
    ...own.map((prompt): Target => ({ source: 'own', prompt })),
    ...shared.map((prompt): Target => ({ source: 'project', prompt })),
  ]
}

export async function targetNamed(
  $: EngineInterface,
  source: PromptSource,
  name: string,
): Promise<Target | undefined> {
  const all = await targets($)

  return all.find(one => one.source === source && one.prompt.name === name)
}

/** Opens the prompts page, or brings it forward; false where nothing can show it. */
export async function openPrompts($: EngineInterface): Promise<boolean> {
  const { isPlaced } = await openPage($, 'prompts')

  return isPlaced
}

/** Milliseconds in which a second Enter still belongs to the first. */
const DOUBLE_PRESS = 400
let movedAt = 0

/**
 * Whether an Enter came right after the keys were moved: the second of a double
 * press, meant for what was there before and not for the field they are on now.
 */
export async function isDoublePress($: EngineInterface): Promise<boolean> {
  return (await $.clock.now()) - movedAt < DOUBLE_PRESS
}

/**
 * Puts the keys on something the page draws, where the page has them: the
 * button that was pressed is often gone from what is drawn next.
 *
 * It does not wait for that. Claude Code moves them once the page is drawn, and an app
 * draws the page once the press is answered: waiting here would hold both up for a second.
 */
export async function focusOn($: EngineInterface, key: string): Promise<void> {
  movedAt = await $.clock.now()
  // Where it can't be done, the page still works by mouse and by Tab.
  void focusOnKey($, key).catch(() => undefined)
}

/**
 * What the app answers, or undefined where it takes its time. Claude Code waits
 * five seconds for it, which is long after a press on a button.
 */
async function soon<T>($: EngineInterface, asked: Promise<T>): Promise<T | undefined> {
  let isLate = (_: undefined): void => {}
  const late = new Promise<undefined>(resolve => {
    isLate = resolve
  })
  const timer = $.clock.after(QUICK, () => isLate(undefined))
  try {
    return await Promise.race([asked, late])
  } finally {
    timer.cancel()
  }
}

/** What one of the self-filling blanks holds now; undefined where nothing. */
async function autoValue($: EngineInterface, key: string): Promise<string | undefined> {
  try {
    if (key === 'date') return localDate(await $.clock.now())
    if (key === 'time') return localTime(await $.clock.now())
    if (key === 'path') return await $.session.cwd()
    if (key === 'folder') return lastFolder(await $.session.cwd())
    if (key === 'branch') {
      const copy = await $.vcs.detect({ path: await $.session.cwd() })

      return copy?.branch ?? undefined
    }
    if (key === 'selection') return (await $.ui.selection())?.text
    if (key === 'draft') return (await $.prompt.read()).text
    if (key === 'reply') {
      const rows = await $.session.messages({ last: 60 })

      return 'deny' in rows
        ? undefined
        : rows.findLast(one => one.role === 'assistant' && one.text.trim() !== '')?.text
    }
  } catch {
    // It can't be known here, so it is asked like any other blank.
  }

  return undefined
}

async function autoValues(
  $: EngineInterface,
  keys: readonly string[],
): Promise<Record<string, string>> {
  const values: Record<string, string> = {}
  for (const key of keys) {
    const value = (await autoValue($, key))?.trim()
    if (value !== undefined && value !== '') {
      values[key] = value
    }
  }

  return values
}

/** The self-filling blanks of a prompt, filled. */
export async function fillAuto(
  $: EngineInterface,
  parts: readonly Part[],
): Promise<Record<string, string>> {
  return autoValues(
    $,
    blanksOf(parts)
      .map(one => one.key)
      .filter(isAuto),
  )
}

async function partsOf(
  $: EngineInterface,
  target: Target,
): Promise<{ parts: Part[]; missing: string[] }> {
  // A prompt can hold others of its own kind alone: a project's text never ends
  // up in a prompt that may be sent unseen, and none of the person's in a project's.
  const others: readonly { name: string; text: string }[] =
    target.source === 'project' ? await getProject($) : (await getLibrary($)).prompts

  return expand(target.prompt.text, name => others.find(one => one.name === name)?.text)
}

/**
 * Whether Claude Code has to see this typed: it runs a `/command` and reads an
 * `@file` only in what the person sends from the prompt box.
 */
const needsBox = (text: string): boolean => /^\s*[/!]|(^|\s)@\S/.test(text)

export async function putInBox(
  $: EngineInterface,
  name: string,
  text: string,
  cursor: number | undefined,
  draft: string | undefined,
): Promise<Outcome> {
  const told = await soon($, $.prompt.read())
  const box = told ?? { text: '', cursor: 0 }
  // What `{{draft}}` took in makes way, unless the box has changed since.
  const isOverDraft = draft !== undefined && box.text.trim() === draft
  const before = isOverDraft ? '' : box.text.slice(0, box.cursor)
  const after = isOverDraft ? '' : box.text.slice(box.cursor)
  const gap = before === '' || /\s$/.test(before) ? '' : '\n\n'
  const gapAfter = after === '' || /^\s/.test(after) ? '' : '\n\n'
  // With the box unknown, so is where in it the cursor would go.
  const stop = told && (cursor ?? (gapAfter === '' ? undefined : text.length))
  const filling = $.prompt.fill({
    text: gap + text + gapAfter,
    mode: isOverDraft ? 'replace' : 'insert',
    ...(stop === undefined ? {} : { cursor: before.length + gap.length + stop }),
  })
  const isThere = { isDone: true, text: `"${name}" is in the prompt box.` }
  const filled = await soon($, filling)
  if (filled?.isFilled) {
    return isThere
  }
  if (filled !== undefined) {
    return copyInstead($, name, text)
  }
  // The app has it, and is slow to say so. Should it not, the person is told then.
  void filling
    .then(async ({ isFilled }) => {
      if (!isFilled) {
        $.ui.toast((await copyInstead($, name, text)).text)
      }
    })
    .catch(() => {})

  return isThere
}

async function copyInstead($: EngineInterface, name: string, text: string): Promise<Outcome> {
  const { isCopied } = await $.ui.copy({ text })

  return isCopied
    ? { isDone: true, text: `The prompt box is busy, so "${name}" is on the clipboard.` }
    : {
        isDone: false,
        text: `"${name}" could not reach the prompt box. It reads:\n\n${text}`,
      }
}

let isInteractive = true

/** Told at the start of a session whether it has a terminal of its own. */
export const setInteractive = (now: boolean): void => {
  isInteractive = now
}

/**
 * Whether there is a conversation to send to. The desktop app and the phone run
 * Claude Code without a terminal, as `claude -p` does, but draw the session; a
 * `claude -p` run ends with its command, and is drawn nowhere.
 */
async function canSend($: EngineInterface): Promise<boolean> {
  return isInteractive || (await $.session.surfaces()).length > 0
}

const notSent = (name: string, why: string): string => `"${name}" was not sent: ${why}`

/** `isSent` where Claude has it, or is about to: only then does it repeat by itself. */
type Sent = Outcome & { isSent: boolean }

/**
 * What Claude Code won't take from a mod, as after the person pressed Stop, it takes
 * from the person: the prompt goes in the message box, unless something is there.
 */
async function handOver(
  $: EngineInterface,
  name: string,
  text: string,
  most: number,
  why: string,
): Promise<Sent> {
  if ((await soon($, $.prompt.read()))?.text.trim() === '') {
    const note = most === 0 ? '' : armed(name, text, most)
    if ((await $.prompt.fill({ text, mode: 'insert' })).isFilled) {
      return {
        isSent: false,
        isDone: true,
        text: `"${name}" is in the message box. Press Enter to send it: Claude Code takes it only from you right now (${why}).${note}`,
      }
    }
    disarm()
  }

  return { isSent: false, isDone: false, text: notSent(name, why) }
}

async function sendText(
  $: EngineInterface,
  name: string,
  text: string,
  most: number,
  repeat?: number,
): Promise<Sent> {
  if (!(await canSend($))) {
    return {
      isSent: false,
      isDone: false,
      text: `${notSent(name, 'this run has no conversation')}. It reads:\n\n${text}`,
    }
  }
  const slow = $.clock.after(SLOW, () => {
    $.ui.toast(`"${name}" goes as soon as Claude is done.`)
  })
  try {
    const consent = `Sent the saved prompt "${name}"`
    const sent = await $.prompt.submit({ text, asUser: true, consent })

    return sent.drop === undefined
      ? { isSent: true, isDone: true, text: `Sent "${name}".` }
      : await handOver($, name, text, most, sent.drop)
  } catch {
    // A command may not wait for a turn while its own hook runs, so the prompt
    // goes out as soon as the command is over.
    $.clock.after(SEND_LATER, async () => {
      const send = async () => $.prompt.submit({ text, asUser: true })
      let why: string | undefined
      try {
        why = (await (repeat === undefined ? send() : whileSending(send))).drop
      } catch (error) {
        why = reason(error)
      }
      if (why !== undefined) {
        if (repeat !== undefined) {
          await drop($, repeat)
        }
        $.ui.toast((await handOver($, name, text, most, why)).text)
      }
    })

    return { isSent: true, isDone: true, text: `Sending "${name}"…` }
  } finally {
    slow.cancel()
  }
}

/** Has a prompt in the box repeat from when the person sends it, and says so. */
const armed = (name: string, text: string, most: number): string => {
  if (isCommand(text)) {
    return " It won't repeat: only you can send a command."
  }
  if (!arm({ name, text, most })) {
    return " It won't repeat this way: fill in its blanks first."
  }

  return ` Once you send it, it goes again each time Claude finishes, ${howOften(most)}.`
}

/** Answers later whether the prompts page still stands as it does now. */
async function watchPage($: EngineInterface): Promise<() => Promise<boolean>> {
  const look = async () =>
    JSON.stringify([countTurns(), await getView($), await getFilter($)])
  const before = await look()

  return async () => (await look()) === before
}

async function deliver(
  $: EngineInterface,
  target: Target,
  how: 'insert' | 'send',
  text: string,
  cursor: number | undefined,
  draft: string | undefined,
): Promise<Outcome> {
  const { name } = target.prompt
  const isOwn = target.source === 'own'
  // A project's prompt never goes to Claude by itself, so it never goes again either.
  const most = isOwn ? (target.prompt.repeat ?? 0) : 0
  const isAsLeft = await watchPage($)
  let outcome: Outcome
  if (how === 'insert' || !isOwn || needsBox(text)) {
    // Before it is there: the person may be quicker with Enter than the app with its answer.
    const note = most === 0 ? '' : armed(name, text, most)
    outcome = await putInBox($, name, text, cursor, draft)
    if (outcome.isDone && how === 'send' && isOwn) {
      outcome.text += ' Press Enter to send it: files and commands only work from there.'
    }
    if (outcome.isDone) {
      outcome.text += note
    } else if (most !== 0) {
      disarm()
    }
  } else if (most === 0) {
    outcome = await sendText($, name, text, most)
  } else {
    const id = await begin($, { name, text, most })
    const sent = await whileSending(() => sendText($, name, text, most, id))
    outcome = { isDone: sent.isDone, text: sent.text }
    if (!sent.isSent) {
      await drop($, id)
    } else if (await isRepeating($, id)) {
      // It may have been stopped while it waited for Claude.
      outcome.text += ` It goes again each time Claude finishes, ${howOften(most)}.`
    }
  }
  // It may have waited for Claude, and the person gone on to something else on the page.
  if (outcome.isDone && (await isAsLeft())) {
    await foldPrompts($)
  }
  if (outcome.isDone && target.source === 'own') {
    try {
      await change($, (from, now) => markUsed(from, name, now))
    } catch {
      // The prompt is where it should be; only its count is behind.
    }
  }

  return outcome
}

export type Given = {
  how: 'insert' | 'send'
  /** Words typed after the command. */
  typed?: string
  /** Values already known, such as the text a menu was opened on. */
  values?: Record<string, string>
  /** Show the form for blanks that have a default too, as a press does. */
  isAsking?: boolean
}

/**
 * Uses a prompt. Where it has blanks nothing fills, the page asks for them;
 * where the page can't be shown, the answer says how to give them.
 */
export async function start(
  $: EngineInterface,
  target: Target,
  given: Given,
): Promise<Outcome> {
  const { name } = target.prompt
  const { parts, missing } = await partsOf($, target)
  const blanks = blanksOf(parts)
  const known = {
    ...(await autoValues(
      $,
      blanks
        .map(one => one.key)
        .filter(key => isAuto(key) && given.values?.[key] === undefined),
    )),
    ...given.values,
  }
  const typed = given.typed ?? ''
  // A prompt that lacks a piece is for the person to see first.
  const how = missing.length > 0 ? 'insert' : given.how
  const { values, extra } = share(typed, blanks, known)
  const open = blanks.filter(one => valueOf(values, one.key) === undefined)
  const isAsking = open.some(isRequired) || (given.isAsking === true && open.length > 0)
  const note =
    missing.length > 0
      ? ` It asks for ${missing.join(', ')}, which could not be put in.`
      : ''

  if (!isAsking) {
    const { text, cursor } = fill(parts, values)
    const whole = extra === '' ? text : `${text}\n\n${extra}`
    const outcome = await deliver($, target, how, whole, cursor, valueOf(values, 'draft'))

    return { ...outcome, text: outcome.text + note }
  }

  // A field starts empty and names its default; a choice starts on it.
  const initial = Object.fromEntries(open.map(one => [one.key, firstOf(one)]))
  await setAnswers($, () => initial)
  const form = {
    at: 'fill' as const,
    form: formNumber(),
    name,
    source: target.source,
    how: target.source === 'project' ? 'insert' : how,
    blanks: open,
    initial,
    known: values,
    extra,
    error: missing.length > 0 ? note.trim() : '',
  } satisfies PromptView
  await park($)
  await setView($, () => form)
  if (await openPrompts($)) {
    await focusOn($, `${open[0]?.key ?? ''}:${form.form}`)

    return {
      isDone: true,
      text: `"${name}" has ${count(open.length, 'blank')} to fill in.`,
    }
  }
  await setView($, () => ({ at: 'list' }))
  const labels = open.filter(isRequired).map(one => one.label)

  return {
    isDone: false,
    text: `"${name}" needs: ${labels.join(', ')}.\nUse it as: ${usage(name, blanks)}`,
  }
}

let forms = 0

/** A number no other form of this conversation has, also after a reload. */
export const formNumber = (): number => {
  forms = Math.max(forms + 1, Date.now())

  return forms
}

/** Uses the prompt whose form is open, with what was typed into it. */
export async function finish(
  $: EngineInterface,
  how: 'insert' | 'send',
  isAsIs: boolean,
): Promise<void> {
  const form = await getView($)
  if (form.at !== 'fill') {
    return
  }
  const target = await targetNamed($, form.source, form.name)
  if (target === undefined) {
    await setView($, () => ({ at: 'list' }))
    $.ui.toast(`"${form.name}" is not in the library any more.`)

    return
  }
  const given = await getAnswers($)
  const empty = form.blanks.filter(
    one => isRequired(one) && (given[one.key] ?? '').trim() === '',
  )
  if (!isAsIs && empty.length > 0) {
    const error = `Still empty: ${empty.map(one => one.label).join(', ')}`
    await setView($, now => (now.at === 'fill' ? { ...now, error } : now))

    return
  }
  // The form closes before the prompt goes: a second press finds none, and a
  // prompt that waits for Claude closes nothing the person has opened since.
  const claim = { isMine: false }
  await setView($, now => {
    claim.isMine = now.at === 'fill' && now.form === form.form

    return claim.isMine ? { at: 'list' } : now
  })
  if (!claim.isMine) {
    return
  }
  // The line above the message box folds up once the prompt is gone from it.
  if ((await getPlace($)).line !== 'prompts') {
    await focusOn($, `search:${(await getFilter($)).form}`)
  }
  const reopen = async (): Promise<void> => {
    await setView($, now =>
      now.at === 'list'
        ? { ...form, form: formNumber(), initial: given, error: '' }
        : now,
    )
  }
  const { parts, missing } = await partsOf($, target)
  const values = { ...form.known }
  for (const [key, value] of Object.entries(given)) {
    if (value.trim() !== '') {
      values[key] = value.trim()
    }
  }
  const { text, cursor } = fill(parts, values)
  const whole = form.extra === '' ? text : `${text}\n\n${form.extra}`
  try {
    const draft = valueOf(form.known, 'draft')
    const way = missing.length > 0 ? 'insert' : how
    const outcome = await deliver($, target, way, whole, cursor, draft)
    if (!outcome.isDone) {
      await reopen()
    }
    $.ui.toast(outcome.text)
  } catch (error) {
    await reopen()
    $.ui.toast(`That did not work: ${reason(error)}`)
  }
}
