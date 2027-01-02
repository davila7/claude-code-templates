// A prompt that is sent again each time Claude finishes, until its runs are used up, the
// person stops it, or something says that going on would do no good.
import type { EngineInterface, TurnCompleteReason } from 'claude-code'

import type { Repeat } from '../../types'
import { reason } from './keep'
import { ENDLESS } from './library'
import { getRepeat, setRepeat } from './state'

/** Milliseconds between an answer and the next run, for what Claude Code still has to start. */
const REST = 1000
/** As long after a turn that the prompt was sent behind: it may be the next to start. */
const REST_BEHIND = 5000

type Wanted = Pick<Repeat, 'name' | 'text' | 'most'>

// The repeating prompt that was last put in the message box. It starts when it is sent.
let armed: Wanted | undefined
// Repeating prompts that wait to reach Claude. No run is added on top of one.
let waiting = 0
let isLooking = false
let ids = 0

/** Claude Code runs these only when the person sends them, so a mod can't repeat them. */
export const isCommand = (text: string): boolean => /^\s*[/!]/.test(text)

/** How often, in words. The person's own message is the first of them. */
export const howOften = (most: number): string =>
  most === ENDLESS ? 'until you stop it' : `${most} times in all`

/** The words of a prompt around the blanks that were left in it. */
const fixedWords = (text: string): string[] =>
  text
    .split(/\{\{[^{}\n]*\}\}/)
    .map(one => one.trim())
    .filter(one => /[\p{L}\p{N}]/u.test(one))

/**
 * Has a prompt that was put in the message box repeat once it is sent. False where
 * it is all blanks, so that nothing could tell it from any other message.
 */
export const arm = (one: Wanted): boolean => {
  armed = fixedWords(one.text).length > 0 ? one : undefined

  return armed !== undefined
}

/** Starts it, in the place of any other. Answers its id. */
export async function begin(
  $: EngineInterface,
  one: Wanted,
  behind?: string,
): Promise<number> {
  armed = undefined
  ids = Math.max(ids + 1, Date.now())
  const id = ids
  await setRepeat($, () => ({
    ...one,
    id,
    runs: 1,
    isResting: false,
    restsUntil: 0,
    ...(behind === undefined ? {} : { behind }),
  }))

  return id
}

/** Holds the next run back while a prompt is on its way. */
export async function whileSending<T>(send: () => Promise<T>): Promise<T> {
  waiting++
  try {
    return await send()
  } finally {
    waiting--
  }
}

export async function isRepeating($: EngineInterface, id: number): Promise<boolean> {
  return (await getRepeat($))?.id === id
}

/** Ends that one, and none that took its place. Says whether it was still there. */
export async function drop($: EngineInterface, id: number): Promise<boolean> {
  let isDropped = false
  await setRepeat($, now => {
    isDropped = now?.id === id

    return isDropped ? null : now
  })

  return isDropped
}

const EDGE = 24
const escaped = (text: string): string =>
  text.replace(/[\\^$.*+?()[\]{}|/-]/g, String.raw`\$&`).replace(/\s+/g, String.raw`\s+`)

/**
 * Whether a message is still that prompt: the person may have changed some of it. A
 * long one is known by how it begins or ends. The words of a short one, such as
 * `continue`, turn up in other messages too, so they have to begin a line and end
 * what is said there.
 */
const isStill = (sent: string, text: string): boolean => {
  const whole = text.trim()
  const words = fixedWords(whole)
  const long = words.filter(one => one.length >= EDGE)
  if (long.length > 0) {
    return long.some(
      one => sent.includes(one.slice(0, EDGE)) || sent.includes(one.slice(-EDGE)),
    )
  }
  const isFirst = whole.startsWith(words[0] ?? '')
  const isLast = whole.endsWith(words.at(-1) ?? '')
  let from = 0
  // One after the other, each where it comes up first: one pattern for all of them could
  // take very long on a long message.
  for (const [at, word] of words.entries()) {
    const before = at === 0 && isFirst ? String.raw`(?:^|\n)[ \t]*` : String.raw`(?:^|\s)`
    const after =
      at === words.length - 1 && isLast && !/[.!?:;]$/.test(word)
        ? String.raw`(?=[ \t]*(?:$|[\r\n.,;:!?]))`
        : String.raw`(?=$|[\s.,;:!?])`
    const found = new RegExp(before + escaped(word) + after).exec(sent.slice(from))
    if (found === null) {
      return false
    }
    from += found.index + found[0].length
  }

  return words.length > 0
}

/**
 * Told of each message the person sends, before Claude Code takes it: a repeating
 * prompt they put in the box starts here, and shows at once, as the turn can take
 * seconds to start. `behind` is the turn that was under way, if one was. What it
 * answers is to be told whether the message went in.
 */
export async function hear(
  $: EngineInterface,
  sent: string,
  behind?: string,
): Promise<(isIn: boolean) => Promise<void>> {
  const one = armed
  armed = undefined
  const id =
    one !== undefined && isStill(sent, one.text)
      ? await begin($, { ...one, text: sent }, behind)
      : undefined

  return async isIn => {
    if (!isIn) {
      // It is in the box still, and can be sent again.
      armed ??= one
      if (id !== undefined) {
        await drop($, id)
      }
    } else if (one === undefined) {
      if ((await getRepeat($))?.isAfterStop) {
        await setRepeat($, now => now && { ...now, isAfterStop: false })
      }
    } else if (id === undefined) {
      $.ui.toast(`"${one.name}" won't repeat: you sent something else.`)
    }
  }
}

/** Forgets the repeating prompt that waits in the box, as it never got there. */
export const disarm = (): void => {
  armed = undefined
}

/** Ends whatever repeats, as the prompts are reset. Answers whether something did. */
export async function forget($: EngineInterface): Promise<boolean> {
  const now = await getRepeat($)
  armed = undefined

  return now !== null && (await drop($, now.id))
}

async function end($: EngineInterface, id: number, why: string): Promise<void> {
  if (await drop($, id)) {
    $.ui.toast(why)
  }
}

/** Any turn counts: what the person says in between is answered before the next run. */
export async function turnBegan($: EngineInterface): Promise<void> {
  const now = await getRepeat($)
  if (now !== null && (now.isResting || now.isHeld || now.behind !== undefined)) {
    await setRepeat($, one => {
      if (one === null) {
        return one
      }
      const { behind: _, doubt: __, ...rest } = one

      return { ...rest, isResting: false, isHeld: false }
    })
  }
}

const WHY: Record<Exclude<TurnCompleteReason, 'answer'>, string> = {
  aborted: 'you interrupted Claude',
  refusal: 'Claude declined to answer',
  error: 'the last run ended in an error',
}

/** Told of the end of each turn. Answers in how many milliseconds a run is due, if one is. */
export async function turnEnded(
  $: EngineInterface,
  why: TurnCompleteReason,
  turnId: string,
): Promise<number | undefined> {
  // While a prompt is on its way to Claude, what ends is something from before it.
  const now = waiting > 0 ? null : await getRepeat($)
  if (now === null) {
    return undefined
  }
  const isBehind = now.behind === turnId
  if (why !== 'answer' && !isBehind) {
    await end($, now.id, `Stopped repeating "${now.name}": ${WHY[why]}.`)
  } else if (!isBehind && now.most !== ENDLESS && now.runs >= now.most) {
    await end($, now.id, `"${now.name}" ran ${now.runs} times and is done.`)
  } else {
    const rest = isBehind ? REST_BEHIND : REST
    const restsUntil = (await $.clock.now()) + rest
    // Claude Code may have given the message to the turn it was sent behind, or start on
    // it next. If that turn was cut short and nothing starts, the message went with it.
    const doubt =
      why === 'answer' ? {} : { doubt: WHY[why], isAfterStop: why === 'aborted' }
    await setRepeat($, one =>
      one?.id === now.id ? { ...one, isResting: true, restsUntil, ...doubt } : one,
    )

    return rest
  }

  return undefined
}

/**
 * Tells it that its prompt was changed: another name, another number of runs, or 0
 * for one that is deleted or set to go once. Answers whether that ended it.
 */
export async function follow(
  $: EngineInterface,
  from: string,
  to: { name: string; most: number },
): Promise<boolean> {
  if (armed?.name === from) {
    armed = to.most === 0 ? undefined : { ...armed, ...to }
  }
  let isEnded = false
  if ((await getRepeat($))?.name === from) {
    await setRepeat($, now => {
      if (now?.name !== from) {
        return now
      }
      isEnded = to.most === 0

      return isEnded ? null : { ...now, ...to }
    })
  }

  return isEnded
}

/** An agent that Claude left at work wakes it once more, so Claude is not done yet. */
export async function hasAgents($: EngineInterface): Promise<boolean> {
  try {
    return (await $.agent.list()).some(
      one => one.teammateId === undefined && ['pending', 'running', 'waiting'].includes(one.status),
    )
  } catch {
    return false
  }
}

/**
 * Sends the next run once it is due. `nearLimit` names a limit that is all but used
 * up, which ends it: the runs would go on to spend credits, with nobody watching.
 */
export async function sendDue(
  $: EngineInterface,
  nearLimit: () => Promise<string | undefined>,
): Promise<void> {
  if (isLooking || waiting > 0) {
    return
  }
  isLooking = true
  try {
    const now = await getRepeat($)
    if (now === null || !now.isResting || (await $.clock.now()) < now.restsUntil) {
      return
    }
    if (now.doubt !== undefined) {
      await end($, now.id, `Stopped repeating "${now.name}": ${now.doubt}.`)

      return
    }
    if (await hasAgents($)) {
      return
    }
    const limit = await nearLimit()
    if (limit !== undefined) {
      await end($, now.id, `Stopped repeating "${now.name}": ${limit}.`)

      return
    }
    // Stopped, or Claude at work again, since it was looked at: then nothing goes.
    const claim = { isMine: false }
    await setRepeat($, one => {
      claim.isMine =
        one?.id === now.id && one.isResting && one.restsUntil === now.restsUntil

      return claim.isMine && one ? { ...one, runs: one.runs + 1, isResting: false } : one
    })
    if (!claim.isMine) {
      return
    }
    try {
      const sent = await whileSending(() =>
        $.prompt.submit({ text: now.text, asUser: true }),
      )
      if (sent.drop !== undefined && now.isAfterStop) {
        // After Esc, Claude Code takes nothing from a mod until the person sends something.
        await setRepeat($, one =>
          one?.id === now.id ? { ...one, runs: now.runs, isHeld: true } : one,
        )
      } else if (sent.drop !== undefined) {
        await end($, now.id, `Stopped repeating "${now.name}": ${sent.drop}`)
      }
    } catch (error) {
      await end($, now.id, `Stopped repeating "${now.name}": ${reason(error)}`)
    }
  } finally {
    isLooking = false
  }
}

/** Stops it for the person, and says so. What Claude is doing now goes on to its end. */
export async function stopRepeat($: EngineInterface): Promise<string> {
  const now = await getRepeat($)
  armed = undefined
  if (now === null) {
    return 'No prompt is repeating.'
  }
  await setRepeat($, () => null)
  if (waiting > 0) {
    // It was handed to Claude Code already, which takes nothing back.
    return `"${now.name}" goes one last time, as it was on its way already.`
  }

  return `"${now.name}" won't be sent again.${now.isResting || now.isHeld ? '' : ' Claude finishes what it is doing.'}`
}

/** At the start of a session nothing repeats: one that did may have been left long ago. */
export async function startClean($: EngineInterface): Promise<void> {
  const now = await getRepeat($)
  if (now !== null) {
    await end($, now.id, `Stopped repeating "${now.name}": the session started anew.`)
  }
}
