// A new chat that carries on from this one. Claude sends the whole conversation again at every
// step it takes, so a long chat makes even a short message a large one. Here Claude sums the
// chat up, the chat is cleared, and the summary goes in as the first message of the next.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, ModelForkResult } from 'claude-code'

import type { Handoff } from '../types'
import { reason } from './prompts/keep'
import { hasAgents } from './prompts/repeat'
import { getRepeat } from './prompts/state'
import { putInBox } from './prompts/use'

/** From this many of the person's messages on, a new chat is the better place to go on. */
export const MANY_MESSAGES = 25
export const isLongChat = (messages: number): boolean => messages >= MANY_MESSAGES

const handoff = atom({ plugin: 'info-plus', key: 'handoff' } as const, null as Handoff | null)

/** The summary that is being written, while one is. */
export async function getHandoff($: EngineInterface): Promise<Handoff | null> {
  return read($, handoff)
}

// Naming no effort keeps the chat in Claude's cache, where most of it is read from; asking for
// haste in words costs nothing.
const ASK = `Write a handoff for a new chat that will carry on this work. It sees nothing of this conversation, only what you write here, so put in all it needs and leave out the rest.

Cover these, where there is something to say:
- Goal: what I want in the end, and why.
- Where things stand: what is done, what is half done, and what was tested and how that went.
- Decisions: what we settled on and why, and what was tried and dropped.
- My instructions: what I asked for or ruled out that still holds, in my own words where they matter.
- Where to look: the folder, branch, files, commands and links that matter, by their exact names. Say which changes are not committed or not pushed yet.
- Next: the next step, and anything you were waiting for me to answer.

Be exact and brief: 600 words at most. Never write out a password or a key; say where it is kept. You have no tools here, so answer straight away from what you know. Write it all between <handoff> and </handoff>.`

const opening = (summary: string): string => `This carries on from an earlier chat. This is where it stood:

<handoff>
${summary}
</handoff>

Tell me in a sentence or two where things stand and what comes next, then wait for my answer. Don't start on anything yet.`

/** What the summary is called where it could not be sent. */
const NAME = 'Summary of the last chat'
/** Milliseconds a press or a command gets to end before the work it asked for begins. */
const LATER = 50

const WHY: Record<Exclude<ModelForkResult, { isAnswered: true }>['reason'], string> = {
  'nothing-to-fork': 'Claude has not answered here since the chat was opened. Send it one message first, then press New chat again.',
  'api-error': 'Claude could not be reached, so this chat stays as it is. Try again in a moment.',
  'empty-reply': 'Claude gave no summary, so this chat stays as it is. Try again.',
  aborted: 'The summary was cut short, so this chat stays as it is.',
}

let ids = 0
let writing: AbortController | undefined
/** The turn of the conversation that is under way. */
let turn: string | undefined
/** Whether the summary is in and the chat is being swapped: what begins now is the new one's. */
let isMoving = false
// A summary whose chat only the person can clear. It goes in once they do.
let kept: string | undefined

async function drop($: EngineInterface, id: number): Promise<boolean> {
  let isDropped = false
  await update($, handoff, now => {
    isDropped = now?.id === id

    return isDropped ? null : now
  })

  return isDropped
}

/**
 * Has Claude sum the chat up, and moves on to a new one with that. Answers at once: why it
 * can't be done now, or undefined where it has begun.
 */
export async function startHandoff($: EngineInterface): Promise<string | undefined> {
  if (turn !== undefined) {
    return 'Claude is still working. Start the new chat once it is done.'
  }
  const repeat = await getRepeat($)
  if (repeat !== null) {
    return `"${repeat.name}" is still repeating. Stop it first, then start the new chat.`
  }
  if (await hasAgents($)) {
    return 'An agent is still at work for this chat. Start the new one once it is done.'
  }
  ids = Math.max(ids + 1, Date.now())
  const id = ids
  // The first of two presses has it.
  if ((await update($, handoff, now => now ?? { id }))?.id !== id) {
    return 'Claude is writing the summary already.'
  }
  kept = undefined
  writing = new AbortController()
  const { signal } = writing
  // An app draws the page anew only once the press is answered, so that is not held up.
  $.clock.after(LATER, () => void move($, id, signal))

  return undefined
}

async function move($: EngineInterface, id: number, signal: AbortSignal): Promise<void> {
  const stay = async (why: string): Promise<void> => {
    if (await drop($, id)) {
      $.ui.toast(why)
    }
  }
  try {
    const from = await $.session.id()
    const answer = await $.model.fork({ prompt: ASK }, { signal })
    if (!answer.isAnswered) {
      return await stay(WHY[answer.reason] ?? WHY['empty-reply'])
    }
    // Without its end it is not whole, and the chat is about to go.
    const summary = /<handoff>([\s\S]*)<\/handoff>/.exec(answer.text)?.[1]?.trim() ?? ''
    if (summary === '') {
      return await stay(WHY['empty-reply'])
    }
    // Called off, gone on or cleared by the person while it was written.
    if ((await getHandoff($))?.id !== id || (await $.session.id()) !== from) {
      return
    }
    const text = opening(summary)
    isMoving = true
    try {
      await $.command.run({ command: 'clear' })
    } catch {
      // As after Stop, when Claude Code takes nothing from a mod.
    }
    if ((await $.session.id()) === from) {
      kept = text
      return await stay('The summary is ready, but only you can clear this chat right now. Send /clear, and the summary goes into the new one.')
    }
    await drop($, id)
    await hand($, text)
  } catch (error) {
    await stay(`The new chat could not be started: ${reason(error)}`)
  } finally {
    isMoving = false
  }
}

/** Opens the new chat with the summary, or leaves it where the person can send it. */
async function hand($: EngineInterface, text: string): Promise<void> {
  try {
    if ((await $.prompt.submit({ text, asUser: true })).drop === undefined) {
      return
    }
  } catch {
    // The person can send it still.
  }
  const { isDone, text: said } = await putInBox($, NAME, text, undefined, undefined)
  $.ui.toast(isDone ? `${said} Send it as your first message.` : said)
}

/** Calls the new chat off, for the person. */
export async function cancelHandoff($: EngineInterface): Promise<void> {
  // Before the request is cut, so that nothing is said of it.
  await update($, handoff, () => null)
  writing?.abort()
}

/** The chat goes on, so a summary of how it was would leave the newest out. */
async function goOn($: EngineInterface): Promise<void> {
  if (isMoving) {
    return
  }
  kept = undefined
  const now = await getHandoff($)
  if (now !== null && (await drop($, now.id))) {
    writing?.abort()
    $.ui.toast('The new chat was called off, because this one went on.')
  }
}

export async function chatBegan($: EngineInterface, turnId: string): Promise<void> {
  turn = turnId
  await goOn($)
}

export async function chatEnded($: EngineInterface, turnId: string): Promise<void> {
  if (turn === turnId) {
    turn = undefined
  }
  await goOn($)
}

/** Told of each new conversation in this process; `isCleared` for one the person began anew. */
export function chatChanged($: EngineInterface, isCleared: boolean): void {
  turn = undefined
  const text = kept
  kept = undefined
  if (isCleared && text !== undefined) {
    // Once /clear is over, which waits for this.
    $.clock.after(LATER, () => void hand($, text))
  }
}
