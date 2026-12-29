// A new chat that carries on from this one: when it is worth it, how it gets there, and that
// a chat is never cleared without a whole summary of it.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { MANY_MESSAGES } from '../hooks/handoff'
import { IN_APP, stage } from './prompts/stage'
import type { Stage } from './prompts/stage'

const LINE = {
  plugin: 'info-plus',
  component: 'AbovePrompt',
  requestId: 'above-prompt',
  surface: 'desktop',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 40, bodyColumns: 120, scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const
const PANE = {
  plugin: 'info-plus',
  component: 'Pane',
  requestId: 'info',
  surface: 'terminal',
  props: { title: 'Info+', isFocused: false, bodyColumns: 36, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const

const open = async ($: Engine, so: Stage) => {
  so.tokens = 50_000
  await $.session.start(IN_APP)

  return so
}
const says = async ($: Engine, times: number, kind: 'composer' | 'task-notification' = 'composer') => {
  for (let n = 0; n < times; n++) await $.prompt.submit({ text: `message ${n}`, origin: { kind }, wait: false })
}
const run = async ($: Engine, command: string, args = '') =>
  (await $.command.run({ command, args, origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 80 } })).text
/** The person's own /clear, as Claude Code tells of it. */
const clears = async ($: Engine, so: Stage) => {
  so.id = 'session-own'
  await $.classic.SessionStart({ source: 'clear' })
}
let turns = 0
const begins = async ($: Engine) => $.turn.start({ text: 'x', turnId: `h${++turns}` })
const ends = async ($: Engine) => $.turn.complete({ answer: 'ok', durationMs: 10, isAborted: false, turnId: `h${turns}`, reason: 'answer' })
/** A summary that is not in until it is let go. */
const slowly = (so: Stage) => {
  let free = () => {}
  so.summing = new Promise(done => {
    free = done
  })

  return () => free()
}

test('the button turns green once the person has sent 25 messages', async ($, on) => {
  const so = await open($, stage(on))
  const ui = await $.ui.mount(LINE)
  const green = async () => (await ui.findAll({ type: 'Text' })).filter(one => one.props.color === 'success').map(one => one.text)
  await says($, MANY_MESSAGES - 1)
  // What others send is no message of the person's.
  await says($, 5, 'task-notification')
  await so.clock.advance(1000)
  await ui.redraw()
  expect(MANY_MESSAGES).toBe(25)
  expect(await ui.find({ key: 'handoff' })).toBeDefined()
  expect(await green()).toEqual([])

  await says($, 1)
  await so.clock.advance(1000)
  await ui.redraw()
  expect(await green()).toEqual(['●', 'New chat'])

  // The page says why.
  const page = await $.ui.mount(PANE)
  expect(await page.find({ text: '25 messages: a new chat uses less' })).toBeDefined()
  expect(await page.find({ key: 'handoff' })).toBeDefined()
  await page.unmount()
  await ui.unmount()
})

test('there is no button before the first answer, as there is nothing to carry over', async ($, on) => {
  stage(on)
  await $.session.start(IN_APP)
  const ui = await $.ui.mount(LINE)
  expect(await ui.find({ key: 'open-usage' })).toBeDefined()
  expect(await ui.find({ key: 'handoff' })).toBeUndefined()
  await ui.unmount()
})

test('one press sums the chat up, clears it and sends the summary', async ($, on) => {
  const so = await open($, stage(on))
  const free = slowly(so)
  const ui = await $.ui.mount(LINE)
  await ui.press({ key: 'handoff' })
  expect(await ui.find({ text: 'Summarizing…' })).toBeDefined()
  expect(await ui.find({ key: 'handoff' })).toBeUndefined()
  await so.clock.advance(100)
  expect(so.forked.length).toBe(1)
  expect(so.cleared).toBe(0)

  free()
  await so.clock.advance(100)
  expect(so.cleared).toBe(1)
  expect(so.sent.length).toBe(1)
  expect(so.sent[0]!.text).toContain('<handoff>\nThe login page is half done.\n</handoff>')
  expect(so.sent[0]!.text).toMatch(/then wait for my answer/)
  expect(so.toasts).toEqual([])
  await ui.redraw()
  expect(await ui.find({ text: 'Summarizing…' })).toBeUndefined()
  // Its own first turn is not taken for the old chat going on.
  await begins($)
  await ends($)
  expect(so.toasts).toEqual([])
  await ui.unmount()
})

test('/handoff does the same', async ($, on) => {
  const so = await open($, stage(on))
  expect(so.commands).toContain('handoff')
  expect(await run($, 'handoff')).toMatch(/^Claude is summing this chat up/)
  await so.clock.advance(100)
  expect([so.cleared, so.sent.length]).toEqual([1, 1])
})

test("a /handoff of the person's own stays theirs", async ($, on) => {
  const so = stage(on)
  so.taken.add('handoff')
  await open($, so)
  expect(await run($, 'handoff')).toBe('ran handoff')
  await so.clock.advance(100)
  expect([so.forked.length, so.cleared]).toEqual([0, 0])
  // The button works all the same.
  const ui = await $.ui.mount(LINE)
  await ui.press({ key: 'handoff' })
  await so.clock.advance(100)
  expect(so.cleared).toBe(1)
  await ui.unmount()
})

describe('the chat stays as it is', () => {
  const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
  const poor: [string, Stage['summary'], RegExp][] = [
    ['Claude has not answered here yet', { isAnswered: false, reason: 'nothing-to-fork' }, /Send it one message first/],
    ['Claude can not be reached', { isAnswered: false, reason: 'api-error', status: 529, error: 'overloaded', usage } as Stage['summary'], /could not be reached/],
    ['the answer is empty', { isAnswered: false, reason: 'empty-reply', usage }, /gave no summary/],
    ['the summary has no end', '<handoff>\nThe login page is', /gave no summary/],
    ['the summary is blank', '<handoff>\n\n</handoff>', /gave no summary/],
    ['Claude says something else', 'I would rather not.', /gave no summary/],
  ]
  for (const [when, summary, why] of poor) {
    test(`where ${when}`, async ($, on) => {
      const so = await open($, stage(on))
      so.summary = summary
      const ui = await $.ui.mount(LINE)
      await ui.press({ key: 'handoff' })
      await so.clock.advance(100)
      expect([so.cleared, so.sent.length]).toEqual([0, 0])
      expect(so.toasts.length).toBe(1)
      expect(so.toasts[0]).toMatch(why)
      // It can be tried again.
      await ui.redraw()
      expect(await ui.find({ key: 'handoff' })).toBeDefined()
      await ui.unmount()
    })
  }

  test('where the person cancels', async ($, on) => {
    const so = await open($, stage(on))
    const free = slowly(so)
    const ui = await $.ui.mount(LINE)
    await ui.press({ key: 'handoff' })
    await so.clock.advance(100)
    await ui.press({ key: 'handoff-cancel' })
    expect(await ui.find({ key: 'handoff' })).toBeDefined()
    free()
    await so.clock.advance(100)
    expect([so.cleared, so.sent.length, so.toasts.length]).toEqual([0, 0, 0])
    await ui.unmount()
  })

  test('where it goes on while the summary is written', async ($, on) => {
    const so = await open($, stage(on))
    const free = slowly(so)
    await run($, 'handoff')
    await so.clock.advance(100)
    await begins($)
    expect(so.toasts).toEqual(['The new chat was called off, because this one went on.'])
    free()
    await so.clock.advance(100)
    await ends($)
    expect([so.cleared, so.sent.length]).toEqual([0, 0])
  })

  test('where the person clears it first', async ($, on) => {
    const so = await open($, stage(on))
    const free = slowly(so)
    await run($, 'handoff')
    await so.clock.advance(100)
    await clears($, so)
    free()
    await so.clock.advance(100)
    expect([so.cleared, so.sent.length]).toEqual([0, 0])
  })

  test('while Claude or an agent works, or a prompt repeats', async ($, on) => {
    const so = await open($, stage(on, { prompts: [{ name: 'go-on', text: 'Go on.', repeat: 3, description: '', tags: [], isPinned: false, createdAt: 0, updatedAt: 0, lastUsedAt: 0, uses: 0, versions: [] }] }))
    await begins($)
    expect(await run($, 'handoff')).toMatch(/^Claude is still working/)
    await ends($)
    so.agents = [{ id: 'a1', status: 'running' } as Stage['agents'][number]]
    expect(await run($, 'handoff')).toMatch(/^An agent is still at work/)
    so.agents = []
    await run($, 'p-send', 'go-on')
    await so.clock.advance(100)
    expect(await run($, 'handoff')).toMatch(/^"go-on" is still repeating/)
    expect([so.forked.length, so.cleared]).toEqual([0, 0])
  })

  test('until the first of two presses is done', async ($, on) => {
    const so = await open($, stage(on))
    const free = slowly(so)
    await run($, 'handoff')
    expect(await run($, 'handoff')).toMatch(/already/)
    await so.clock.advance(100)
    free()
    await so.clock.advance(100)
    expect([so.forked.length, so.cleared, so.sent.length]).toEqual([1, 1, 1])
  })
})

describe('where Claude Code lets no mod clear the chat', () => {
  test("the summary waits for the person's own /clear", async ($, on) => {
    const so = await open($, stage(on))
    so.canClear = false
    await run($, 'handoff')
    await so.clock.advance(100)
    expect(so.sent).toEqual([])
    expect(so.toasts.at(-1)).toMatch(/Send \/clear, and the summary goes into the new one/)
    await clears($, so)
    await so.clock.advance(100)
    expect(so.sent.length).toBe(1)
    expect(so.sent[0]!.text).toContain('The login page is half done.')
    // Once is enough.
    await clears($, so)
    await so.clock.advance(100)
    expect(so.sent.length).toBe(1)
  })

  test('it is forgotten when the chat goes on instead', async ($, on) => {
    const so = await open($, stage(on))
    so.canClear = false
    await run($, 'handoff')
    await so.clock.advance(100)
    await begins($)
    await ends($)
    await clears($, so)
    await so.clock.advance(100)
    expect(so.sent).toEqual([])
  })
})

test('a summary that can not be sent is put in the message box, or on the clipboard', async ($, on) => {
  const so = await open($, stage(on))
  so.refusal = 'only the person can'
  await run($, 'handoff')
  await so.clock.advance(100)
  expect(so.cleared).toBe(1)
  expect(so.box.text).toContain('The login page is half done.')
  expect(so.toasts.at(-1)).toMatch(/is in the prompt box\. Send it as your first message\.$/)

  so.without.add('box')
  await run($, 'handoff')
  await so.clock.advance(100)
  expect(so.copied.at(-1)).toContain('The login page is half done.')
  expect(so.toasts.at(-1)).toMatch(/on the clipboard/)
})

test('the button is there at every width but the smallest, green or not', async ($, on) => {
  const so = await open($, stage(on))
  await says($, MANY_MESSAGES)
  await so.clock.advance(1000)
  for (const bodyColumns of [160, 110, 90, 70, 58, 45, 38]) {
    const ui = await $.ui.mount({ ...LINE, props: { ...LINE.props, bodyColumns } })
    expect((await ui.findAll({ type: 'Button' })).map(one => one.key)).toEqual(['handoff', 'open-usage', 'open-prompts'])
    await ui.unmount()
  }
  const ui = await $.ui.mount({ ...LINE, props: { ...LINE.props, bodyColumns: 24 } })
  expect((await ui.findAll({ type: 'Button' })).map(one => one.key)).toEqual(['open-usage', 'open-prompts'])
  await ui.unmount()
})
