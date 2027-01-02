// The prompts page where the desktop app has it: above the message box, in place of the line.
import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { IN_APP, HOME, NOW, ROOT, stage } from './stage'

const LINE = {
  plugin: 'info-plus',
  component: 'AbovePrompt',
  requestId: 'above-prompt',
  surface: 'desktop',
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

const one = (name: string, text: string, more: object = {}) => ({
  name,
  text,
  description: '',
  tags: [] as string[],
  isPinned: false,
  createdAt: NOW - 1000,
  updatedAt: NOW - 1000,
  lastUsedAt: 0,
  uses: 0,
  versions: [] as { text: string; at: number }[],
  ...more,
})
const PROMPTS = [
  one('clean-up', 'Tidy the code.', {
    tags: ['style'],
    isPinned: true,
    versions: [{ text: 'Tidy.', at: NOW - 5000 }],
  }),
  one('explain', 'Explain {{what}} in {{tone=plain}} words, {{size:short|long}}.'),
]

const begin = async ($: Engine) =>
  $.session.start(IN_APP)
const run = async ($: Engine, command: string, args = '') => {
  const origin = { kind: 'composer' } as const
  const presentation = { isFullscreen: true, columns: 80 }

  return (await $.command.run({ command, args, origin, presentation })).text
}

test('the line opens into the prompts, and folds up when one goes in the message box', async ($, on) => {
  const so = stage(on, { prompts: PROMPTS })
  await begin($)
  const ui = await $.ui.mount(LINE)
  expect(await ui.find({ key: 'use:clean-up' })).toBeUndefined()
  await ui.press({ key: 'open-prompts' })
  expect(await ui.find({ key: 'use:clean-up' })).toBeDefined()

  // The two pages are a press apart, and neither is a pane with a tab.
  await ui.press({ key: 'page-usage' })
  expect(await ui.find({ text: 'Usage credits' })).toBeDefined()
  await ui.press({ key: 'page-prompts' })
  expect(so.opened).toEqual([])

  await ui.press({ key: 'use:clean-up' })
  expect(so.box.text).toBe('Tidy the code.')
  expect(await ui.find({ key: 'use:clean-up' })).toBeUndefined()
  expect(await ui.find({ key: 'open-prompts' })).toBeDefined()

  await ui.press({ key: 'open-prompts' })
  await ui.press({ key: 'close' })
  expect(await ui.find({ key: 'open-prompts' })).toBeDefined()
  await ui.unmount()
})

test('/prompts and the blanks of a prompt show there too', async ($, on) => {
  const so = stage(on, { prompts: PROMPTS })
  await begin($)
  const ui = await $.ui.mount(LINE)
  expect(await run($, 'prompts', 'expl')).toBeUndefined()
  expect(await ui.find({ key: 'use:explain' })).toBeDefined()
  expect(await ui.find({ key: 'use:clean-up' })).toBeUndefined()

  await run($, 'info')
  expect(await ui.find({ text: 'Usage credits' })).toBeDefined()

  await run($, 'p-explain')
  const field = (await ui.findAll({ type: 'Input' }))[0]?.key ?? ''
  expect(field).toMatch(/^what:/)
  await ui.input({ key: field, text: 'the parser', kind: 'change' })
  await ui.press({ key: 'insert' })
  expect(so.box.text).toBe('Explain the parser in plain words, short.')
  expect(await ui.find({ key: 'open-prompts' })).toBeDefined()
  expect(so.opened).toEqual([])
  await ui.unmount()
})

test('a prompt that goes nowhere leaves the page open', async ($, on) => {
  const so = stage(on, { prompts: PROMPTS })
  so.without.add('box')
  so.without.add('clipboard')
  await begin($)
  const ui = await $.ui.mount(LINE)
  await ui.press({ key: 'open-prompts' })
  await ui.press({ key: 'use:clean-up' })
  expect(so.toasts.at(-1)).toMatch(/could not reach the prompt box/)
  expect(await ui.find({ key: 'use:clean-up' })).toBeDefined()
  await ui.unmount()
})

test('the side panel takes over the page that was open', async ($, on) => {
  const so = stage(on, { prompts: PROMPTS })
  await begin($)
  const ui = await $.ui.mount(LINE)
  await ui.press({ key: 'open-prompts' })
  await ui.press({ key: 'dock' })
  expect(so.opened).toEqual(['info'])
  expect(await ui.find({ key: 'open-prompts' })).toBeDefined()
  await ui.unmount()
})

test('a figure that moves draws no form anew', async ($, on) => {
  const so = stage(on, { prompts: PROMPTS })
  let drawn = 0
  on('ui.invalidate', () => {
    drawn++

    return { value: undefined }
  })
  await begin($)
  const ui = await $.ui.mount(LINE)
  await ui.press({ key: 'open-prompts' })
  await ui.press({ key: 'new' })
  const field = (await ui.findAll({ type: 'Input' }))[0]?.key ?? ''
  await ui.input({ key: field, text: 'half a na', kind: 'change' })
  const before = drawn
  await so.clock.advance(5000)
  expect(drawn).toBe(before)
  expect((await ui.findAll({ type: 'Input' }))[0]?.key).toBe(field)
  await ui.unmount()
})

test('nothing on the page is nested deeper than the desktop app draws', async ($, on) => {
  type Node = string | { type: string; children?: Node[] }
  const depth = (node: Node): number =>
    typeof node === 'string' ? 0 : 1 + Math.max(0, ...(node.children ?? []).map(depth))
  const trash = [{ prompt: one('gone', 'x'), deletedAt: NOW - 1000 }]
  const so = stage(on, {
    library: { schema: 1, prompts: PROMPTS, trash },
    prefs: { hasBar: true },
  })
  so.files.set(`${ROOT}/.claude/prompts/ship.md`, 'Ship {{it}}')
  await begin($)
  for (const bodyColumns of [45, 90, 200]) {
    const ui = await $.ui.mount({ ...LINE, props: { ...LINE.props, bodyColumns } })
    const check = async () =>
      expect(depth((await ui.drawn()) as Node)).toBeLessThanOrEqual(6)
    await check()
    await ui.press({ key: 'open-prompts' })
    await check()
    // Each view, and the way back from it.
    for (const [key, back] of [
      ['new', 'cancel'],
      ['transfer', 'back'],
      ['settings', 'back'],
      ['trash', 'back'],
      ['shared:ship', 'cancel'],
      ['edit:clean-up', 'history'],
    ] as const) {
      await ui.press({ key })
      await check()
      await ui.press({ key: back })
      await check()
    }
    await ui.press({ key: 'back' })
    await ui.press({ key: 'cancel' })
    await ui.press({ key: 'close' })
    await ui.unmount()
  }
})

test('what Prompt Keeper saved comes along once, and is left where it was', async ($, on) => {
  const so = stage(on, { prompts: [one('clean-up', 'Mine.')] })
  const file = `${HOME}/.claude/plugins/store/prompt-keeper_prompt-keeper-0a1b2c3d4e5f.json`
  const theirs = JSON.stringify({
    library: {
      schema: 1,
      prompts: PROMPTS,
      trash: [{ prompt: one('gone', 'x'), deletedAt: NOW - 1000 }],
    },
    prefs: { sort: 'most', hasBar: true },
  })
  so.files.set(file, theirs)
  so.files.set(file.replace('_prompt-keeper-', '_inline-'), theirs.replaceAll('explain', 'other'))
  await begin($)
  const kept = () =>
    so.kept.get('library')?.value as { prompts: { name: string }[]; trash: unknown[] }
  expect(kept().prompts.map(own => own.name)).toEqual(['clean-up', 'clean-up-2', 'explain'])
  expect(kept().trash.length).toBe(1)
  expect(so.kept.get('prefs')?.value).toMatchObject({ sort: 'most', hasBar: true })
  expect(so.commands).toContain('p-explain')
  expect(so.files.get(file)).toBe(theirs)

  await run($, 'p-del', 'explain')
  await begin($)
  expect(kept().prompts.map(own => own.name)).toEqual(['clean-up', 'clean-up-2'])
})

test('a prompt put in a message counts as one message of the person', async ($, on) => {
  const so = stage(on, { prompts: PROMPTS })
  await begin($)
  await $.prompt.submit({ text: 'First: ;;clean-up', wait: false, origin: { kind: 'composer' } })
  expect(so.sent.at(-1)?.text).toBe('First: Tidy the code.')
  await $.prompt.submit({ text: ';;explain', wait: false, origin: { kind: 'composer' } })
  expect((so.kept.get('lifetime')?.value as { messages: number }).messages).toBe(1)
})

test('buttons never stand right above or below something else', async ($, on) => {
  // An app draws a button 28 pixels tall and a line of text 20, so rows that hold buttons
  // need more between them than lines of text do.
  type Node = string | { type: string; props?: Record<string, unknown>; children?: Node[] }
  const holds = (node: Node): boolean =>
    typeof node !== 'string' &&
    (['Button', 'Input', 'Select'].includes(node.type) || (node.children ?? []).some(holds))
  const tight: string[] = []
  const look = (node: Node, path: string): void => {
    if (typeof node === 'string' || node.type === 'Button') return
    const { flexDirection, flexWrap, rowGap, gap, key } = node.props ?? {}
    const children = (node.children ?? []).filter(each => typeof each !== 'string')
    const at = `${path}/${String(key ?? node.type)}`
    const isStacked = flexDirection === 'column' || flexWrap === 'wrap'
    if (isStacked && children.length > 1 && children.some(holds) && Number(rowGap ?? gap ?? 0) < 0.5) tight.push(at)
    for (const child of children) look(child, at)
  }
  const so = stage(on, {
    library: { schema: 1, prompts: PROMPTS, trash: [{ prompt: one('gone', 'x'), deletedAt: NOW - 1000 }] },
    prefs: { hasBar: true },
  })
  so.files.set(`${ROOT}/.claude/prompts/ship.md`, 'Ship {{it}}')
  await begin($)
  for (const bodyColumns of [45, 90, 200]) {
    const ui = await $.ui.mount({ ...LINE, props: { ...LINE.props, bodyColumns } })
    const check = async (view: string) => look((await ui.drawn()) as Node, `${bodyColumns} ${view}`)
    await check('line')
    await ui.press({ key: 'open-prompts' })
    await check('list')
    for (const key of ['new', 'transfer', 'settings', 'trash', 'shared:ship', 'use:explain', 'edit:clean-up']) {
      await ui.press({ key })
      await check(key)
      await ui.press({ key: 'page-prompts' })
    }
    await ui.press({ key: 'close' })
    await ui.unmount()
  }
  expect(tight).toEqual([])
})

test('a press on a tag shows its prompts, and with many tags they are in a menu', async ($, on) => {
  const tagged = Array.from({ length: 9 }, (_, at) => one(`p${at}`, 'x', { tags: [`t${at}`] }))
  const so = stage(on, { prompts: tagged.slice(0, 3) })
  await begin($)
  const ui = await $.ui.mount({ ...LINE, props: { ...LINE.props, bodyColumns: 90 } })
  const names = async () =>
    (await ui.findAll({ type: 'Button' })).flatMap(each => (each.key?.startsWith('use:') ? [each.key.slice(4)] : []))
  await ui.press({ key: 'open-prompts' })
  await ui.press({ key: 'tag:t1' })
  expect(await names()).toEqual(['p1'])
  expect(await ui.find({ text: '1 of 3' })).toBeDefined()
  await ui.press({ key: 'tag:' })
  expect(await names()).toEqual(['p0', 'p1', 'p2'])

  so.kept.set('library', { value: { schema: 1, prompts: tagged, trash: [] }, version: 99 })
  await begin($)
  expect(await ui.find({ key: 'tag:t1' })).toBeUndefined()
  await ui.select({ key: 'tag', value: 't8' })
  expect(await names()).toEqual(['p8'])
  await ui.press({ key: 'clear' })
  expect((await names()).length).toBe(6)
  await ui.unmount()
})

test('a row tells what the list is in the order of', async ($, on) => {
  const DAY = 86_400_000
  stage(on, {
    prompts: [
      one('often', 'x', { uses: 4, lastUsedAt: NOW - 2 * DAY, createdAt: NOW - 9 * DAY }),
      one('never', 'x', { createdAt: NOW - 3 * DAY }),
    ],
  })
  await begin($)
  const ui = await $.ui.mount(LINE)
  await ui.press({ key: 'open-prompts' })
  expect(await ui.find({ text: '2 · 4 uses' })).toBeDefined()
  await ui.select({ key: 'sort', value: 'recent' })
  expect(await ui.find({ text: '2 days ago' })).toBeDefined()
  expect(await ui.find({ text: 'not used yet' })).toBeDefined()
  await ui.select({ key: 'sort', value: 'newest' })
  expect(await ui.find({ text: '9 days ago' })).toBeDefined()
  await ui.unmount()
})

test('the Prompts tab leads back to the list, and keeps what was typed', async ($, on) => {
  stage(on, { prompts: PROMPTS })
  await begin($)
  const ui = await $.ui.mount(LINE)
  await ui.press({ key: 'open-prompts' })
  await ui.press({ key: 'edit:clean-up' })
  const text = (await ui.findAll({ type: 'Input' })).find(each => each.key?.startsWith('text:'))?.key ?? ''
  await ui.input({ key: text, text: 'Half a thought', kind: 'change' })
  await ui.press({ key: 'page-prompts' })
  expect(await ui.find({ text: 'Not saved: clean-up' })).toBeDefined()
  await ui.press({ key: 'resume' })
  expect((await ui.findAll({ type: 'Input' })).some(each => each.props['value'] === 'Half a thought')).toBe(true)
  await ui.unmount()
})

test('starter prompts can be added one at a time', async ($, on) => {
  const so = stage(on)
  await begin($)
  const ui = await $.ui.mount(LINE)
  await ui.press({ key: 'open-prompts' })
  await ui.press({ key: 'starter:fix-bug' })
  expect((so.kept.get('library')?.value as { prompts: { name: string }[] }).prompts.map(own => own.name)).toEqual(['fix-bug'])
  expect(await ui.find({ key: 'use:fix-bug' })).toBeDefined()
  await ui.unmount()
})

test('what was typed is there again after the page was closed, turned or covered', async ($, on) => {
  const so = stage(on, { prompts: PROMPTS })
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => $.ui.resolve(e).Box({ key: 'none' }))
  await begin($)
  let ui = await $.ui.mount(LINE)
  const field = async (start: string) =>
    (await ui.findAll({ type: 'Input' })).find(each => each.key?.startsWith(`${start}:`))
  const type = async (start: string, text: string) =>
    ui.input({ key: (await field(start))?.key ?? '', text, kind: 'change' })
  const value = async (start: string) => (await field(start))?.props['value']
  const away = [
    ['close', 'open-prompts'],
    ['page-usage', 'page-prompts'],
    ['dock', 'open-prompts'],
  ] as const

  await ui.press({ key: 'open-prompts' })
  for (const [leave, back] of away) {
    await ui.press({ key: 'edit:clean-up' })
    await type('text', `Left by ${leave}`)
    await ui.press({ key: leave })
    await ui.press({ key: back })
    expect(await value('text')).toBe(`Left by ${leave}`)
    await ui.press({ key: 'cancel' })

    await ui.press({ key: 'use:explain' })
    await type('what', `tides, ${leave}`)
    await ui.press({ key: leave })
    await ui.press({ key: back })
    expect(await value('what')).toBe(`tides, ${leave}`)
    await ui.press({ key: 'cancel' })

    // The list is still down to what the box says.
    await type('search', 'tidy')
    await ui.press({ key: leave })
    await ui.press({ key: back })
    expect(await value('search')).toBe('tidy')
    expect(await ui.find({ key: 'use:explain' })).toBeUndefined()
    await ui.press({ key: 'edit:clean-up' })
    await ui.press({ key: 'cancel' })
    expect(await value('search')).toBe('tidy')
    await ui.press({ key: 'clear' })
    expect(await value('search')).toBe('')
  }

  // A survey takes the page's place for a while.
  await ui.press({ key: 'edit:clean-up' })
  await type('text', 'Asked in between')
  const asked = await $.ui.mount({
    ...LINE,
    requestId: 'covered',
    props: { ...LINE.props, hasSurvey: true },
  })
  await so.clock.advance(100)
  await asked.unmount()
  await ui.unmount()
  ui = await $.ui.mount(LINE)
  expect(await value('text')).toBe('Asked in between')
  await ui.unmount()
})

test('each unsaved edit is kept, and comes back or goes by itself', async ($, on) => {
  const five = ['a', 'b', 'c', 'd', 'e'].map(name => one(name, `Text of ${name}.`))
  stage(on, { prompts: five })
  await begin($)
  const ui = await $.ui.mount(LINE)
  await ui.press({ key: 'open-prompts' })
  const text = async () =>
    (await ui.findAll({ type: 'Input' })).find(each => each.key?.startsWith('text:'))
  for (const { name } of five) {
    await ui.press({ key: `edit:${name}` })
    await ui.input({ key: (await text())?.key ?? '', text: `More of ${name}`, kind: 'change' })
    await ui.press({ key: 'page-prompts' })
  }
  expect(await ui.find({ text: 'Not saved: e' })).toBeDefined()
  expect(await ui.find({ text: 'Not saved: c' })).toBeDefined()
  expect(await ui.find({ text: 'Not saved: b' })).toBeUndefined()
  expect(await ui.find({ text: 'And 2 more that are not saved.' })).toBeDefined()
  await ui.press({ key: 'resume-2' })
  expect((await text())?.props['value']).toBe('More of d')
  await ui.press({ key: 'save' })
  await ui.press({ key: 'discard' })
  expect(await ui.find({ text: 'Not saved: e' })).toBeUndefined()
  for (const name of ['c', 'b', 'a']) {
    await ui.press({ key: 'resume' })
    expect((await text())?.props['value']).toBe(`More of ${name}`)
    await ui.press({ key: 'save' })
  }
  expect(await ui.find({ key: 'resume' })).toBeUndefined()
  await ui.unmount()
})

test('a prompt that waited for Claude leaves the page the person went on with', async ($, on) => {
  const so = stage(on, { prompts: PROMPTS })
  await begin($)
  const ui = await $.ui.mount(LINE)
  const sends = async (meanwhile: () => Promise<unknown>) => {
    let free = () => {}
    so.busy = new Promise(done => {
      free = done
    })
    const before = so.sent.length
    const sending = ui.press({ key: 'send:clean-up' })
    for (let tries = 0; tries < 100 && so.sent.length === before; tries++) {
      await ui.redraw()
    }
    await meanwhile()
    free()
    await sending
  }
  await ui.press({ key: 'open-prompts' })
  await sends(async () => ui.press({ key: 'edit:explain' }))
  expect(await ui.find({ key: 'save' })).toBeDefined()
  await ui.press({ key: 'cancel' })
  // Left as it was, it folds up as ever.
  await sends(async () => undefined)
  expect(await ui.find({ key: 'open-prompts' })).toBeDefined()
  await ui.unmount()
})

test('the line tells what fits, and is never wider than its place', async ($, on) => {
  const so = stage(on, { prompts: [one('go-on', 'Go on.', { repeat: 3 })] })
  so.limits = [
    { kind: 'five_hour', percentUsed: 34, resetsAt: new Date(NOW + 3 * 3_600_000).toISOString() },
    { kind: 'seven_day', percentUsed: 62, resetsAt: new Date(NOW + 60 * 3_600_000).toISOString() },
  ]
  await begin($)
  const texts = async (bodyColumns: number) => {
    const ui = await $.ui.mount({ ...LINE, props: { ...LINE.props, bodyColumns } })
    const all = (await ui.findAll({ type: 'Text' })).map(each => each.text)
    const buttons = (await ui.findAll({ type: 'Button' })).map(each => each.key)
    await ui.unmount()
    expect(buttons.slice(-2)).toEqual(['open-usage', 'open-prompts'])

    return all
  }
  expect((await texts(110)).join()).toMatch(/^Context .*,Session 34% · 3h 0m,Week 62%,\$0\.00/)
  expect(await texts(50)).toEqual(expect.arrayContaining(['Session 34%', 'Week 62%']))
  expect((await texts(50)).join()).not.toMatch(/Context|\$/)
  await run($, 'p-send', 'go-on')
  await so.clock.advance(100)
  expect((await texts(130)).join()).toMatch(/↻,go-on,run 1 of 3,.*Session 34%.*Week 62%/)
  // The fuller limit is the one that stays.
  const few = (await texts(58)).join()
  expect(few).toMatch(/go-on,run 1 of 3/)
  expect(few).not.toMatch(/Session/)
})

test('the prompts can be reset to the ones to start with, and brought back', async ($, on) => {
  const so = stage(on, {
    prompts: [...PROMPTS, one('again', 'Go on.', { repeat: 3 })],
  })
  await begin($)
  const ui = await $.ui.mount(LINE)
  const names = () =>
    (so.kept.get('library')?.value as { prompts: { name: string }[] }).prompts.map(each => each.name)
  await run($, 'p-send', 'again')
  await so.clock.advance(100)
  await ui.press({ key: 'open-prompts' })
  await ui.press({ key: 'settings' })
  await ui.press({ key: 'reset' })
  expect(await ui.find({ text: /^3 prompts will go to the trash for 30 days/ })).toBeDefined()
  await ui.press({ key: 'reset-not' })
  expect(names()).toEqual(['clean-up', 'explain', 'again'])

  await ui.press({ key: 'reset' })
  await ui.press({ key: 'reset-sure' })
  expect(names().length).toBe(6)
  expect(names()).not.toContain('clean-up')
  expect(so.toasts.at(-1)).toMatch(/back to the 6 to start with.*30 days\. Nothing repeats any more\.$/)
  expect(await ui.find({ key: 'repeat-stop' })).toBeUndefined()

  await ui.press({ key: 'trash' })
  await ui.press({ key: 'restore-all' })
  expect(names()).toEqual(expect.arrayContaining(['clean-up', 'again', 'plan-first']))
  expect(await ui.find({ key: 'trash' })).toBeUndefined()
  await ui.unmount()
})
