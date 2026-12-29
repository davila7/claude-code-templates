// A prompt that is sent again each time Claude finishes: what starts it, what ends it, and
// that it never goes twice or behind the person's back.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { AgentInfo, SessionRateLimit, TurnCompleteReason } from 'claude-code'

import { IN_APP, NOW, ROOT, stage } from './stage'
import type { Stage } from './stage'
import type { PromptLibrary } from '../../types'

const LINE = {
  plugin: 'info-plus',
  component: 'AbovePrompt',
  requestId: 'above-prompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 40,
    bodyColumns: 90,
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const
const PROMPTS = [
  { name: 'fix', text: 'Fix the next failing test.', repeat: 3 },
  { name: 'forever', text: 'Find one more bug.', repeat: -1 },
  { name: 'file', text: 'Go on with @TODO.md and nothing else', repeat: 3 },
  { name: 'cmd', text: '/compact', repeat: 3 },
  { name: 'once', text: 'Tidy the code.' },
]
const SHORT = [
  { name: 'go', text: 'continue', repeat: -1 },
  { name: 'say', text: 'Say {{what}} please', repeat: 3 },
  { name: 'task', text: '{{task}}', repeat: 3 },
]

const run = async ($: Engine, command: string, args = '') => {
  const origin = { kind: 'composer' } as const
  const presentation = { isFullscreen: true, columns: 80 }

  return (await $.command.run({ command, args, origin, presentation })).text
}
const type = async ($: Engine, text: string, turnId?: string) =>
  $.prompt.submit({
    text,
    origin: { kind: 'composer' },
    wait: false,
    ...(turnId === undefined ? {} : { turnId }),
  })

let turns = 0
const begins = async ($: Engine, agentId?: string) =>
  $.turn.start({ text: 'x', turnId: `t${++turns}`, ...(agentId ? { agentId } : {}) })
const ends = async (
  $: Engine,
  reason: Exclude<TurnCompleteReason, 'refusal'> = 'answer',
  agentId?: string,
) =>
  $.turn.complete({
    answer: 'ok',
    durationMs: 10,
    isAborted: reason === 'aborted',
    turnId: `t${turns}`,
    reason,
    ...(agentId ? { agentId } : {}),
  })
/** Claude takes what was sent, and answers it. */
const answers = async ($: Engine) => {
  await begins($)
  await ends($)
}
/** Long enough for the next run to go. */
const rest = async (so: Stage) => so.clock.advance(7000)

const open = async ($: Engine, so: Stage) => {
  await $.session.start(IN_APP)

  return so
}
const send = async ($: Engine, so: Stage, name: string) => {
  await run($, 'p-send', name)
  await so.clock.advance(100)
}

test('it goes again after each answer, as many times as it says', async ($, on) => {
  const so = await open($, stage(on, { prompts: PROMPTS }))
  await send($, so, 'fix')
  expect(so.toasts.at(-1)).toMatch(/again each time Claude finishes, 3 times in all/)
  expect(so.sent.length).toBe(1)
  // Nothing goes while Claude is at work, however long that takes.
  await begins($)
  await so.clock.advance(600_000)
  expect(so.sent.length).toBe(1)
  await ends($)
  // A moment for what Claude Code still has to start, and off it goes.
  await so.clock.advance(900)
  expect(so.sent.length).toBe(1)
  await so.clock.advance(200)
  expect(so.sent.length).toBe(2)
  await so.clock.advance(60_000)
  expect(so.sent.length).toBe(2)
  await answers($)
  await rest(so)
  expect(so.sent.map(one => one.text)).toEqual(Array(3).fill('Fix the next failing test.'))
  await answers($)
  expect(so.toasts.at(-1)).toBe('"fix" ran 3 times and is done.')
  await rest(so)
  await answers($)
  await rest(so)
  expect(so.sent.length).toBe(3)
})

test('a prompt without it goes once', async ($, on) => {
  const so = await open($, stage(on, { prompts: PROMPTS }))
  await send($, so, 'once')
  await answers($)
  await rest(so)
  expect(so.sent.length).toBe(1)
})

test('from the message box it starts when the person sends it, with what they changed', async ($, on) => {
  const so = await open($, stage(on, { prompts: PROMPTS }))
  await run($, 'p', 'fix')
  expect(so.toasts.at(-1)).toMatch(/Once you send it, it goes again/)
  // Claude finishing something else starts nothing.
  await answers($)
  await rest(so)
  expect(so.sent).toEqual([])
  await type($, 'Fix the next failing test. Only in src.')
  await answers($)
  await rest(so)
  expect(so.sent.map(one => one.text)).toEqual(
    Array(2).fill('Fix the next failing test. Only in src.'),
  )
})

test('another message sent in its place starts nothing, then or later', async ($, on) => {
  const so = await open($, stage(on, { prompts: PROMPTS }))
  await run($, 'p', 'fix')
  await type($, 'Never mind, what is this?')
  await answers($)
  await rest(so)
  await type($, 'Fix the next failing test.')
  await answers($)
  await rest(so)
  expect(so.sent.length).toBe(2)
})

test('one that mentions a file repeats from the box, and a command never does', async ($, on) => {
  const so = await open($, stage(on, { prompts: PROMPTS }))
  await run($, 'p', 'file')
  await type($, 'Go on with @TODO.md and nothing else')
  await answers($)
  await rest(so)
  expect(so.sent.length).toBe(2)
  await run($, 'p-stop')
  await run($, 'p', 'cmd')
  expect(so.toasts.at(-1)).toMatch(/won't repeat/)
  await type($, '/compact')
  await answers($)
  await rest(so)
  expect(so.sent.length).toBe(3)
})

describe('it stops', () => {
  for (const [reason, why] of [
    ['aborted', /you interrupted Claude/],
    ['error', /ended in an error/],
  ] as const) {
    test(`when a turn ends as ${reason}`, async ($, on) => {
      const so = await open($, stage(on, { prompts: PROMPTS }))
      await send($, so, 'forever')
      await begins($)
      await ends($, reason)
      expect(so.toasts.at(-1)).toMatch(why)
      await rest(so)
      expect(so.sent.length).toBe(1)
    })
  }

  test('at /p-stop, while Claude works or before the next run', async ($, on) => {
    const so = await open($, stage(on, { prompts: PROMPTS }))
    expect(await run($, 'p-stop')).toBe('No prompt is repeating.')
    await send($, so, 'forever')
    await begins($)
    expect(await run($, 'p-stop')).toBe(
      '"forever" won\'t be sent again. Claude finishes what it is doing.',
    )
    await ends($)
    await rest(so)
    await send($, so, 'forever')
    await answers($)
    expect(await run($, 'p-stop')).toBe('"forever" won\'t be sent again.')
    await rest(so)
    expect(so.sent.length).toBe(2)
  })

  const limit = (percentUsed: number, resetsAt: number): SessionRateLimit => ({
    kind: 'five_hour',
    percentUsed,
    resetsAt: new Date(resetsAt).toISOString(),
  })
  test('short of a plan limit, but not of one that was reset', async ($, on) => {
    const so = await open($, stage(on, { prompts: PROMPTS }))
    so.limits = [limit(99, NOW - 1000)]
    await send($, so, 'forever')
    await answers($)
    await rest(so)
    expect(so.sent.length).toBe(2)
    so.limits = [limit(96.4, NOW + 3_600_000)]
    await answers($)
    await rest(so)
    expect(so.sent.length).toBe(2)
    expect(so.toasts.at(-1)).toBe(
      'Stopped repeating "forever": your session limit is 96% used.',
    )
  })

  test('when Claude Code turns a run down, and says why', async ($, on) => {
    const so = await open($, stage(on, { prompts: PROMPTS }))
    await send($, so, 'forever')
    so.refusal = 'a Stop stands'
    await answers($)
    await rest(so)
    expect(so.toasts.at(-1)).toBe('Stopped repeating "forever": a Stop stands')
    so.refusal = undefined
    await rest(so)
    expect(so.sent.length).toBe(1)
  })

  test('when the first one never went out', async ($, on) => {
    const so = await open($, stage(on, { prompts: PROMPTS }))
    so.refusal = 'not now'
    await send($, so, 'forever')
    so.refusal = undefined
    await answers($)
    await rest(so)
    expect(so.sent).toEqual([])
  })

  test('at a new start of the session, however it was left', async ($, on) => {
    const so = await open($, stage(on, { prompts: PROMPTS }))
    await send($, so, 'forever')
    await answers($)
    await $.session.start(IN_APP)
    expect(so.toasts.at(-1)).toMatch(/the session started anew/)
    await rest(so)
    expect(so.sent.length).toBe(1)
  })
})

test('what the person says in between is answered first', async ($, on) => {
  const so = await open($, stage(on, { prompts: PROMPTS }))
  await send($, so, 'forever')
  await answers($)
  await so.clock.advance(500)
  await type($, 'Also make it blue.')
  await begins($)
  await so.clock.advance(60_000)
  expect(so.sent.length).toBe(2)
  await ends($)
  await so.clock.advance(900)
  expect(so.sent.length).toBe(2)
  await so.clock.advance(200)
  expect(so.sent.at(-1)?.text).toBe('Find one more bug.')
  expect(so.sent.length).toBe(3)
})

test('it waits for the agents Claude left at work, and their turns are not its own', async ($, on) => {
  const so = await open($, stage(on, { prompts: PROMPTS }))
  await send($, so, 'forever')
  await begins($)
  await ends($, 'answer', 'a1')
  await rest(so)
  expect(so.sent.length).toBe(1)
  const agent = { id: 'a1', description: '', type: 'Explore', kind: 'local_agent' } as const
  so.agents = [{ ...agent, status: 'running' } as AgentInfo]
  await ends($)
  await rest(so)
  expect(so.sent.length).toBe(1)
  so.agents = [{ ...agent, status: 'completed' } as AgentInfo]
  await so.clock.advance(1000)
  expect(so.sent.length).toBe(2)
})

test('sent while Claude is busy, it waits, and what ends before it is not its own', async ($, on) => {
  const so = await open($, stage(on, { prompts: PROMPTS }))
  const ui = await $.ui.mount({ ...LINE, surface: 'desktop' })
  await ui.press({ key: 'open-prompts' })
  let free = () => {}
  so.busy = new Promise(resolve => {
    free = resolve
  })
  const sending = ui.press({ key: 'send:forever' })
  await so.clock.advance(100)
  await ends($, 'aborted')
  await so.clock.advance(60_000)
  expect(so.sent.length).toBe(1)
  so.busy = undefined
  free()
  await sending
  await so.clock.advance(100)
  await answers($)
  await rest(so)
  expect(so.sent.length).toBe(2)
  await ui.unmount()
})

for (const surface of ['desktop', 'terminal', 'vscode', 'mobile'] as const) {
  test(`a row above the message box tells how far it is, and stops it: ${surface}`, async ($, on) => {
    on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
      const { Box } = $.ui.resolve(e)

      return <Box key="none" />
    })
    const so = await open($, stage(on, { prompts: PROMPTS }))
    const ui = await $.ui.mount({ ...LINE, surface })
    expect(await ui.find({ key: 'repeat-stop' })).toBeUndefined()
    // In the desktop app it is told in the line itself, which stays one line high.
    const isLine = surface === 'desktop'
    type Node = { props?: { flexDirection?: string }; children?: unknown[] }
    const rows = async () => {
      const { props, children } = (await ui.drawn()) as unknown as Node

      return props?.flexDirection === 'column' ? children?.length : 1
    }
    const before = await rows()
    const told = (run: string, next = '') =>
      isLine ? run : `Repeating fix · ${run}${next}`
    await send($, so, 'fix')
    await begins($)
    expect(await ui.find({ text: told('run 1 of 3') })).toBeDefined()
    await ends($)
    expect(
      await ui.find({ text: told('run 1 of 3', ' · the next one goes soon') }),
    ).toBeDefined()
    await rest(so)
    expect(await ui.find({ text: told('run 2 of 3') })).toBeDefined()
    if (isLine) {
      expect(await rows()).toBe(before)
      expect(await ui.find({ key: 'open-prompts' })).toBeDefined()
    }
    await ui.press({ key: 'repeat-stop' })
    expect(await ui.find({ key: 'repeat-stop' })).toBeUndefined()
    expect(so.toasts.at(-1)).toMatch(/won't be sent again/)
    await answers($)
    await rest(so)
    expect(so.sent.length).toBe(2)
    await ui.unmount()
  })
}

test('the editor turns it on and off, and the list shows it', async ($, on) => {
  const so = await open($, stage(on, { prompts: PROMPTS }))
  const ui = await $.ui.mount({ ...LINE, surface: 'desktop' })
  const kept = (name: string) =>
    (so.kept.get('library')?.value as PromptLibrary).prompts.find(one => one.name === name)
  const field = async (name: string) =>
    (await ui.findAll({ type: 'Input' })).find(one => one.key?.startsWith(`${name}:`))!.key!
  // How often stands there as buttons, all of them at once: an app's menu can take seconds.
  const choices = async () =>
    (await ui.findAll({ type: 'Button' })).filter(one => one.key?.startsWith('repeat:'))
  const pick = async (label: string) =>
    ui.press({ key: (await choices()).find(one => one.props['label'] === label)!.key! })
  const picked = async () =>
    (await choices()).filter(one => one.props['plain'] !== true).map(one => one.props['label'])
  await ui.press({ key: 'open-prompts' })
  expect(await ui.find({ text: /↻ 3 times/ })).toBeDefined()
  expect(await ui.find({ text: /↻ always/ })).toBeDefined()

  await ui.press({ key: 'edit:once' })
  expect((await choices()).map(one => one.props['label'])).toEqual(
    ['off', '3', '5', '10', '25', '50', 'no limit'],
  )
  expect(await picked()).toEqual(['off'])
  await ui.input({ key: await field('text'), text: 'Tidy it well.', kind: 'change' })
  await pick('10')
  expect(await picked()).toEqual(['10'])
  expect(await ui.find({ text: /Every run counts toward your usage/ })).toBeDefined()
  await ui.press({ key: 'save' })
  expect(kept('once')).toMatchObject({ text: 'Tidy it well.', repeat: 10 })

  await ui.press({ key: 'edit:once' })
  expect(await picked()).toEqual(['10'])
  await pick('off')
  await ui.press({ key: 'save' })
  expect(kept('once')).not.toHaveProperty('repeat')

  // Saving a new text by command leaves the setting as it is.
  await run($, 'p-save', 'fix Fix it all.')
  expect(kept('fix')).toMatchObject({ text: 'Fix it all.', repeat: 3 })
  await ui.unmount()
})

/** The prompts that went by themselves, without what was typed. */
const again = (so: Stage, typed: number) => so.sent.length - typed

test('a short prompt repeats as itself, and not where its words turn up in another message', async ($, on) => {
  const so = await open($, stage(on, { prompts: SHORT }))
  let typed = 0
  const tries = async (prompt: string, text: string) => {
    const before = again(so, typed)
    await run($, 'p', prompt)
    await type($, text)
    typed++
    await answers($)
    await rest(so)
    const isRepeating = again(so, typed) > before
    await run($, 'p-stop')

    return isRepeating
  }
  for (const text of [
    'Do not list discontinued items. Explain the bug instead.',
    'Should I continue?',
    'continue with the docs instead',
    'Do continue',
  ]) {
    expect([text, await tries('go', text)]).toEqual([text, false])
    expect(so.toasts.at(-1)).toBe('"go" won\'t repeat: you sent something else.')
  }
  for (const text of [
    'continue',
    ' continue \n',
    'My note.\n\ncontinue',
    'continue, but only in src',
    'continue.',
  ]) {
    expect([text, await tries('go', text)]).toEqual([text, true])
  }
})

test('one whose blanks are filled in the message box repeats too', async ($, on) => {
  const so = await open($, stage(on, { prompts: SHORT }))
  const ui = await $.ui.mount({ ...LINE, surface: 'desktop' })
  const leave = async (name: string) => {
    await ui.press({ key: 'open-prompts' })
    await ui.press({ key: `use:${name}` })
    await ui.press({ key: 'as-is' })
  }
  await leave('say')
  await type($, 'Say hello please')
  await answers($)
  await rest(so)
  expect(so.sent.at(-1)?.text).toBe('Say hello please')
  expect(again(so, 1)).toBe(1)
  await run($, 'p-stop')

  // Its words in another order are not it, and a long message is read through quickly.
  await leave('say')
  const before = Date.now()
  await type($, `${'Say it\n'.repeat(50_000)}`)
  expect(Date.now() - before).toBeLessThan(2000)
  expect(so.toasts.at(-1)).toMatch(/you sent something else/)
  await answers($)

  // Nothing is promised of one that no message could be told by.
  await leave('task')
  expect(so.toasts.at(-1)).toMatch(/won't repeat this way/)
  await ui.unmount()
})

describe('sent behind another answer', () => {
  test('it starts anew when that one is interrupted', async ($, on) => {
    const so = await open($, stage(on, { prompts: PROMPTS }))
    await run($, 'p', 'fix')
    await begins($)
    await type($, 'Fix the next failing test.', `t${turns}`)
    await ends($, 'aborted')
    await so.clock.advance(1000)
    await begins($)
    await so.clock.advance(60_000)
    expect(so.sent.length).toBe(1)
    await ends($)
    await rest(so)
    expect(so.sent.length).toBe(2)
    // From here on an interruption is its own.
    await begins($)
    await ends($, 'aborted')
    expect(so.toasts.at(-1)).toMatch(/you interrupted Claude/)
  })

  test('it waits for a message where Claude Code takes nothing after a stop', async ($, on) => {
    on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
      const { Box } = $.ui.resolve(e)

      return <Box key="none" />
    })
    const so = await open($, stage(on, { prompts: PROMPTS }))
    const ui = await $.ui.mount({ ...LINE, surface: 'desktop' })
    const held = 'waits for your message'
    const interrupt = async () => {
      await run($, 'p', 'fix')
      await begins($)
      await type($, 'Fix the next failing test.', `t${turns}`)
      await ends($, 'aborted')
      so.refusal = 'the session was stopped and nobody has sent input since'
      await answers($)
      await rest(so)
      await rest(so)
      expect(await ui.find({ text: held })).toBeDefined()
      expect(so.toasts.at(-1)).toMatch(/^"fix" is in the prompt box/)
      so.refusal = undefined
    }
    await interrupt()
    expect(so.sent.length).toBe(1)
    await type($, 'Go on.')
    await begins($)
    expect(await ui.find({ text: 'run 1 of 3' })).toBeDefined()
    await ends($)
    await rest(so)
    expect(so.sent.length).toBe(3)
    expect(await ui.find({ text: 'run 2 of 3' })).toBeDefined()
    // A later refusal is no longer about that stop.
    so.refusal = 'a limit was reached'
    await answers($)
    await rest(so)
    expect(so.toasts.at(-1)).toBe('Stopped repeating "fix": a limit was reached')
    so.refusal = undefined

    await interrupt()
    expect(await run($, 'p-stop')).toBe('"fix" won\'t be sent again.')
    await ui.unmount()
  })

  test('it ends when nothing starts after that', async ($, on) => {
    const so = await open($, stage(on, { prompts: PROMPTS }))
    await run($, 'p', 'fix')
    await begins($)
    await type($, 'Fix the next failing test.', `t${turns}`)
    await ends($, 'aborted')
    await rest(so)
    expect(so.toasts.at(-1)).toBe('Stopped repeating "fix": you interrupted Claude.')
    expect(so.sent.length).toBe(1)
  })

  test('it goes on when that answer took it in', async ($, on) => {
    const so = await open($, stage(on, { prompts: PROMPTS }))
    await run($, 'p', 'fix')
    await begins($)
    await type($, 'Fix the next failing test.', `t${turns}`)
    await ends($)
    await rest(so)
    expect(so.sent.length).toBe(2)
  })
})

/** Has the next prompt wait for Claude, until the answer is called. */
const hold = (so: Stage) => {
  let free = () => {}
  so.busy = new Promise(resolve => {
    free = resolve
  })

  return () => {
    so.busy = undefined
    free()
  }
}

test('stopped while its first run waits for Claude, nothing more is promised', async ($, on) => {
  const so = await open($, stage(on, { prompts: PROMPTS }))
  const ui = await $.ui.mount({ ...LINE, surface: 'desktop' })
  await ui.press({ key: 'open-prompts' })
  const free = hold(so)
  const sending = ui.press({ key: 'send:fix' })
  for (let tries = 0; tries < 100 && so.sent.length === 0; tries++) {
    await ui.redraw()
  }
  expect(await run($, 'p-stop')).toBe(
    '"fix" goes one last time, as it was on its way already.',
  )
  free()
  await sending
  for (let tries = 0; tries < 100 && so.toasts.length === 0; tries++) {
    await ui.redraw()
  }
  expect(so.toasts).toEqual(['Sent "fix".'])
  await answers($)
  await rest(so)
  expect(so.sent.length).toBe(1)
  await ui.unmount()
})

test('a later run that waits is not taken for the answer before it', async ($, on) => {
  const so = await open($, stage(on, { prompts: PROMPTS }))
  await send($, so, 'fix')
  await answers($)
  const free = hold(so)
  await rest(so)
  expect(so.sent.length).toBe(2)
  // The person got a message in first, and interrupts the answer to that one.
  await begins($)
  await ends($, 'aborted')
  expect(so.toasts.join()).not.toMatch(/Stopped/)
  expect(await run($, 'p-stop')).toMatch(/goes one last time/)
  free()
  await answers($)
  await rest(so)
  expect(so.sent.length).toBe(2)
})

test('what is changed about a prompt goes for the one that repeats', async ($, on) => {
  const so = await open($, stage(on, { prompts: PROMPTS }))
  const ui = await $.ui.mount({ ...LINE, surface: 'desktop' })
  const pick = async (label: string, name?: string) => {
    const choice = (await ui.findAll({ type: 'Button' })).find(
      one => one.key?.startsWith('repeat:') && one.props['label'] === label,
    )
    await ui.press({ key: choice!.key! })
    if (name !== undefined) {
      const field = (await ui.findAll({ type: 'Input' })).find(one => one.key?.startsWith('name:'))
      await ui.input({ key: field!.key!, text: name, kind: 'change' })
    }
    await ui.press({ key: 'save' })
  }
  await ui.press({ key: 'open-prompts' })

  // Off.
  await send($, so, 'forever')
  await ui.press({ key: 'open-prompts' }).catch(() => undefined)
  await ui.press({ key: 'edit:forever' })
  await pick('off')
  expect(so.toasts.at(-1)).toBe('Saved "forever". It stopped repeating.')
  await answers($)
  await rest(so)
  expect(so.sent.length).toBe(1)

  // Another name and another number: it goes on under those.
  await send($, so, 'fix')
  await ui.press({ key: 'open-prompts' }).catch(() => undefined)
  await ui.press({ key: 'edit:fix' })
  await pick('5', 'mend')
  expect(await ui.find({ text: 'Repeating mend · run 1 of 5' })).toBeDefined()

  // Deleted, by button and by command.
  await ui.press({ key: 'edit:mend' })
  await ui.press({ key: 'delete' })
  expect(so.toasts.at(-1)).toMatch(/It stopped repeating/)
  await answers($)
  await rest(so)
  expect(so.sent.length).toBe(2)
  await run($, 'p', 'file')
  await type($, 'Go on with @TODO.md and nothing else')
  expect(await run($, 'p-del', 'file')).toMatch(/It stopped repeating/)
  await answers($)
  await rest(so)
  expect(so.sent.length).toBe(3)
  await ui.unmount()
})

test('/p-stop works where the library can not be read', async ($, on) => {
  const so = await open($, stage(on, { prompts: PROMPTS }))
  await send($, so, 'forever')
  await answers($)
  so.isStoreLost = true
  expect(await run($, 'p-stop')).toBe('"forever" won\'t be sent again.')
  so.isStoreLost = false
  await rest(so)
  expect(so.sent.length).toBe(1)
})

test('while it repeats, no page is nested deeper than the desktop app draws', async ($, on) => {
  type Node = string | { type: string; children?: Node[] }
  const depth = (node: Node): number =>
    typeof node === 'string' ? 0 : 1 + Math.max(0, ...(node.children ?? []).map(depth))
  const some = PROMPTS.map(one => ({ ...one, tags: ['a'], isPinned: true }))
  const so = await open(
    $,
    stage(on, { prompts: some, prefs: { hasBar: true }, isDetailed: true }),
  )
  await send($, so, 'forever')
  for (const bodyColumns of [45, 90, 200]) {
    const props = { ...LINE.props, bodyColumns }
    const ui = await $.ui.mount({ ...LINE, surface: 'desktop', props })
    const check = async () => {
      expect(depth((await ui.drawn()) as Node)).toBeLessThanOrEqual(6)
      expect(await ui.find({ key: 'repeat-stop' })).toBeDefined()
    }
    await check()
    await ui.press({ key: 'open-usage' })
    await check()
    await ui.press({ key: 'page-prompts' })
    await check()
    for (const [key, back] of [
      ['new', 'cancel'],
      ['transfer', 'back'],
      ['settings', 'back'],
    ] as const) {
      await ui.press({ key })
      await check()
      await ui.press({ key: back })
    }
    await ui.press({ key: 'close' })
    await ui.unmount()
  }
})

test('it shows from the press of Enter, before Claude has the message', async ($, on) => {
  const so = await open($, stage(on, { prompts: PROMPTS }))
  const ui = await $.ui.mount({ ...LINE, surface: 'desktop' })
  await run($, 'p', 'fix')
  const free = hold(so)
  const sending = type($, 'Fix the next failing test.')
  for (let tries = 0; tries < 100 && so.sent.length === 0; tries++) {
    await ui.redraw()
  }
  await ui.redraw()
  expect(await ui.find({ text: 'run 1 of 3' })).toBeDefined()
  free()
  await sending
  await answers($)
  await rest(so)
  expect(so.sent.length).toBe(2)
  await run($, 'p-stop')

  // Turned down, it is in the box still, and repeats once it does go.
  await run($, 'p', 'fix')
  so.refusal = 'not now'
  await type($, 'Fix the next failing test.')
  await ui.redraw()
  expect(await ui.find({ key: 'repeat-stop' })).toBeUndefined()
  so.refusal = undefined
  await type($, 'Fix the next failing test.')
  await ui.redraw()
  expect(await ui.find({ text: 'run 1 of 3' })).toBeDefined()
  await ui.unmount()
})

test('what Claude Code takes only from the person goes in the message box', async ($, on) => {
  const so = await open($, stage(on, { prompts: PROMPTS }))
  const ui = await $.ui.mount({ ...LINE, surface: 'desktop' })
  const press = async (name: string) => {
    await ui.press({ key: 'open-prompts' }).catch(() => undefined)
    await ui.press({ key: `send:${name}` })
    for (let tries = 0; tries < 20; tries++) {
      await ui.redraw()
    }
  }
  so.refusal = 'the session was stopped and nobody has sent input since'
  await press('fix')
  expect(so.box.text).toBe('Fix the next failing test.')
  expect(so.toasts.at(-1)).toMatch(/Press Enter to send it: .*only from you right now \(the session was stopped.*3 times in all\.$/)
  expect(await ui.find({ key: 'repeat-stop' })).toBeUndefined()
  so.refusal = undefined
  await type($, so.box.text)
  await answers($)
  await rest(so)
  expect(so.sent.length).toBe(2)
  await run($, 'p-stop')

  // A draft is never written into.
  so.box = { text: 'my own words', cursor: 12 }
  so.refusal = 'not now'
  await press('once')
  expect(so.box.text).toBe('my own words')
  expect(so.toasts.at(-1)).toBe('"once" was not sent: not now')
  await ui.unmount()
})

test('a prompt that waits for Claude says so', async ($, on) => {
  const so = await open($, stage(on, { prompts: PROMPTS }))
  const ui = await $.ui.mount({ ...LINE, surface: 'desktop' })
  await ui.press({ key: 'open-prompts' })
  const free = hold(so)
  const sending = ui.press({ key: 'send:once' })
  for (let tries = 0; tries < 100 && so.sent.length === 0; tries++) {
    await ui.redraw()
  }
  expect(so.toasts).toEqual([])
  await so.clock.advance(1500)
  expect(so.toasts).toEqual(['"once" goes as soon as Claude is done.'])
  free()
  await sending
  await ui.unmount()
})

test('an app that does not say what is in the box keeps no one waiting', async ($, on) => {
  const kept = stage(on, { prompts: PROMPTS })
  let isMute = false
  const so = await open($, kept)
  const never = new Promise<void>(() => undefined)
  so.reading = async () => {
    if (isMute) await never
  }
  const ui = await $.ui.mount({ ...LINE, surface: 'desktop' })
  await ui.press({ key: 'open-prompts' })
  isMute = true
  let isDone = false
  const pressing = ui.press({ key: 'use:fix' }).then(() => (isDone = true))
  // Claude Code looks at the box again once it has put something in it.
  const start = so.clock.now()
  while (!isDone) {
    await ui.redraw()
    await so.clock.advance(100)
  }
  await pressing
  expect(so.clock.now() - start).toBeLessThan(3000)
  expect(so.box.text).toBe('Fix the next failing test.')
  await type($, so.box.text)
  await ui.redraw()
  expect(await ui.find({ text: 'run 1 of 3' })).toBeDefined()
  await ui.unmount()
})
