import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { IN_APP, NOW, ROOT, stage } from './stage'

const SURFACES = ['terminal', 'desktop', 'vscode', 'mobile'] as const
const PANE = {
  plugin: 'info-plus',
  component: 'Pane',
  requestId: 'info',
  props: {
    title: 'Info+',
    isFocused: true,
    bodyColumns: 60,
    placement: 'dock',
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
  usedAt: 0,
  uses: 0,
  versions: [] as { text: string; at: number }[],
  ...more,
})
const LIBRARY = {
  schema: 1,
  prompts: [
    one('clean-up', 'Tidy the code.', { tags: ['style'], uses: 3, usedAt: NOW - 500 }),
    one('explain', 'Explain {{what}} in {{tone=plain}} words, {{size:short|long}}.'),
    one('look', 'What is wrong here?\n{{selection}}', { isPinned: true }),
  ],
  trash: [] as { prompt: { name: string }; deletedAt: number }[],
}

type Surface = (typeof SURFACES)[number]
/** The pane starts on the usage page. */
const turnToPrompts = async ($: Engine) =>
  $.command.run({
    command: 'prompts',
    args: '',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: true, columns: 80 },
  })
const open = async (
  $: Engine,
  on: On,
  surface: Surface,
  kept: Record<string, unknown> = { library: LIBRARY },
) => {
  const so = stage(on, kept)
  await $.session.start(IN_APP)
  await turnToPrompts($)
  const ui = await $.ui.mount({ ...PANE, surface })
  /** The whole key of a field: its form's number is part of it. */
  const field = async (name: string): Promise<string> => {
    const all = [
      ...(await ui.findAll({ type: 'Input' })),
      ...(await ui.findAll({ type: 'Select' })),
    ]
    const key = all.find(
      each => each.key === name || each.key?.startsWith(`${name}:`),
    )?.key
    if (key === undefined) {
      throw new Error(
        `no field ${name}; there are ${all.map(each => each.key).join(', ')}`,
      )
    }

    return key
  }

  return {
    so,
    ui,
    field,
    type: async (name: string, text: string) =>
      ui.input({ key: await field(name), text, kind: 'change' }),
    enter: async (name: string, text: string) => {
      // Enter counts only a moment after the keys were moved there.
      await so.clock.advance(500)
      await ui.input({ key: await field(name), text })
    },
    has: async (text: string | RegExp) => (await ui.find({ text })) !== undefined,
    names: async () =>
      (await ui.findAll({ type: 'Button' }))
        .filter(each => /^(use|shared):/.test(each.key ?? ''))
        .map(each => each.key?.split(':')[1]),
    kept: () => so.kept.get('library')?.value as typeof LIBRARY,
  }
}

for (const surface of SURFACES) {
  describe(surface, () => {
    test('an empty library offers a first prompt and starters', async ($, on) => {
      const { ui, has, names, kept } = await open($, on, surface, {})
      expect(await has('No prompts yet.')).toBe(true)
      await ui.press({ key: 'starters' })
      expect((await names()).length).toBe(6)
      expect(kept().prompts.length).toBe(6)
      await ui.unmount()
    })

    test('the list searches, sorts and uses a prompt', async ($, on) => {
      const { so, ui, type, enter, names, has, field } = await open($, on, surface)
      expect(await names()).toEqual(['look', 'clean-up', 'explain'])
      await ui.select({ key: 'sort', value: 'most' })
      expect(so.kept.get('prefs')?.value).toMatchObject({ sort: 'most' })
      await ui.press({ key: 'tag:style' })
      expect(await names()).toEqual(['clean-up'])
      await ui.press({ key: 'clear' })
      await type('search', 'tidy')
      expect(await names()).toEqual(['clean-up'])
      await type('search', 'zzz')
      expect(await has('Nothing matches.')).toBe(true)
      await type('search', '#style')
      const before = await field('search')
      await enter('search', '#style')
      expect(so.box.text).toBe('Tidy the code.')
      expect(await field('search')).toBe(before)
      await ui.unmount()
    })

    test('a new prompt is written, checked and saved', async ($, on) => {
      const { so, ui, type, enter, has, names, kept } = await open($, on, surface)
      so.box = { text: 'a draft', cursor: 7 }
      await ui.press({ key: 'new' })
      expect(await has('New prompt')).toBe(true)
      expect((await ui.findAll({ type: 'Input' }))[1]?.props['value']).toBe('a draft')
      await ui.press({ key: 'save' })
      expect(await has(/Give it a name/)).toBe(true)
      await type('name', 'Clean up')
      await ui.press({ key: 'save' })
      expect(await has(/already have a prompt called "clean-up"/)).toBe(true)
      await type('name', 'My Prompt')
      await type('tags', 'One, two')
      await type('description', 'What it does')
      await enter('text', 'Do {{it}}')
      expect(await names()).toEqual(['look', 'clean-up', 'explain', 'my-prompt'])
      expect(kept().prompts.at(-1)).toMatchObject({
        name: 'my-prompt',
        text: 'Do {{it}}',
        tags: ['one', 'two'],
        description: 'What it does',
      })
      expect(so.commands).toContain('p-my-prompt')
      await ui.unmount()
    })

    test('a key in a prompt is warned about, and saved only when said twice', async ($, on) => {
      const { ui, type, has, names } = await open($, on, surface)
      await ui.press({ key: 'new' })
      await type('name', 'login')
      await type('text', 'use sk-abc123')
      await ui.press({ key: 'save' })
      expect(await has(/looks like it holds a key/)).toBe(true)
      await ui.press({ key: 'save-anyway' })
      expect(await names()).toContain('login')
      await ui.unmount()
    })

    test('an edit renames, keeps the old text and brings it back', async ($, on) => {
      const { ui, type, has, names, kept, so } = await open($, on, surface)
      await ui.press({ key: 'edit:clean-up' })
      await type('name', 'tidy')
      await type('text', 'Tidy it well.')
      await ui.press({ key: 'save' })
      expect(await names()).toEqual(['look', 'explain', 'tidy'])
      await ui.press({ key: 'edit:tidy' })
      await ui.press({ key: 'history' })
      expect(await has('Earlier versions of tidy')).toBe(true)
      expect(await has('Tidy the code.')).toBe(true)
      await ui.press({ key: 'back:0' })
      expect(kept().prompts.find(each => each.name === 'tidy')).toMatchObject({
        text: 'Tidy the code.',
        uses: 3,
      })
      await ui.press({ key: 'back' })
      await ui.press({ key: 'pin' })
      await ui.press({ key: 'copy' })
      expect(so.copied).toEqual(['Tidy the code.'])
      await ui.press({ key: 'duplicate' })
      await ui.press({ key: 'save' })
      expect(await names()).toEqual(['look', 'tidy', 'explain', 'tidy-2'])
      await ui.unmount()
    })

    test('a deleted prompt waits in the trash', async ($, on) => {
      const { ui, has, names, kept } = await open($, on, surface)
      expect(await ui.find({ key: 'trash' })).toBeUndefined()
      await ui.press({ key: 'edit:explain' })
      await ui.press({ key: 'delete' })
      expect(await names()).toEqual(['look', 'clean-up'])
      await ui.press({ key: 'trash' })
      expect(await has(/stay for 30 days/)).toBe(true)
      const back = await ui.find({ type: 'Button', text: 'Restore' })
      await ui.press({ key: back?.key ?? '' })
      expect(kept().prompts.length).toBe(3)
      await ui.press({ key: 'back' })
      await ui.press({ key: 'edit:explain' })
      await ui.press({ key: 'delete' })
      await ui.press({ key: 'trash' })
      await ui.press({ key: 'empty' })
      expect(kept().trash.length).toBe(1)
      await ui.press({ key: 'empty-sure' })
      expect(kept().trash.length).toBe(0)
      expect(await has(/^Empty\./)).toBe(true)
      await ui.unmount()
    })

    test('the form asks, keeps to its choices and fills', async ($, on) => {
      const { so, ui, type, enter, has, names } = await open($, on, surface)
      await ui.press({ key: 'use:explain' })
      // A field has its name above it, or in a terminal before it.
      const what = await ui.find({ type: 'Input' })
      expect(what?.props['label']).toBe(surface === 'terminal' ? 'what' : undefined)
      if (surface !== 'terminal') expect(await has('what')).toBe(true)
      expect(await has('Explain what in tone words, size.')).toBe(true)
      await ui.press({ key: 'insert' })
      expect(await has('Still empty: what')).toBe(true)
      if (surface === 'terminal') {
        const size = (await ui.find({ type: 'Select' }))?.key ?? ''
        await ui.select({ key: size, value: 'long' })
        expect((await ui.find({ type: 'Select' }))?.props['value']).toBe('long')
      } else {
        // An app has the choices side by side, with nothing to open first.
        expect(await ui.find({ type: 'Select' })).toBeUndefined()
        const choice = async (label: string) =>
          (await ui.findAll({ type: 'Button' })).find(each => each.props['label'] === label)
        expect((await choice('long'))?.props['plain']).toBe(true)
        await ui.press({ key: (await choice('long'))?.key ?? '' })
        expect((await choice('long'))?.props['plain']).toBeUndefined()
        expect((await choice('short'))?.props['plain']).toBe(true)
      }
      await enter('what', 'tides')
      expect(so.box.text).toBe('Explain tides in plain words, long.')
      expect(await names()).toEqual(['look', 'clean-up', 'explain'])
      await ui.press({ key: 'send:explain' })
      await type('what', 'rain')
      await type('tone', 'odd')
      await ui.press({ key: 'send' })
      expect(so.sent).toEqual([{ text: 'Explain rain in odd words, short.' }])
      so.box = { text: '', cursor: 0 }
      await ui.press({ key: 'use:explain' })
      await ui.press({ key: 'as-is' })
      expect(so.box.text).toBe('Explain {{what}} in plain words, short.')
      await ui.unmount()
    })

    test('Claude can suggest a better wording, and the person decides', async ($, on) => {
      const { so, ui, has, field, kept } = await open($, on, surface)
      await ui.press({ key: 'new' })
      await ui.press({ key: 'improve' })
      expect(await has('Write the prompt first.')).toBe(true)
      await ui.press({ key: 'cancel' })
      await ui.press({ key: 'edit:clean-up' })
      await ui.press({ key: 'improve' })
      expect(so.asked[0]).toContain('Tidy the code.')
      expect(await has('A better prompt for {{file}}')).toBe(true)
      await ui.press({ key: 'leave' })
      expect(await has('A better prompt for {{file}}')).toBe(false)
      await ui.press({ key: 'improve' })
      await ui.press({ key: 'take' })
      expect((await ui.find({ key: await field('text') }))?.props['value']).toBe(
        'A better prompt for {{file}}',
      )
      expect(kept().prompts[0]?.text).toBe('Tidy the code.')
      await ui.press({ key: 'save' })
      expect(kept().prompts.find(each => each.name === 'clean-up')?.text).toBe(
        'A better prompt for {{file}}',
      )
      await ui.unmount()
    })

    test('a backup goes out and comes back in', async ($, on) => {
      const { so, ui, enter, has, names } = await open($, on, surface)
      await ui.press({ key: 'transfer' })
      await ui.press({ key: 'copy-backup' })
      await ui.press({ key: 'backup' })
      expect(await has(/^Saved 3 prompts to /)).toBe(true)
      await enter('in', '')
      await enter('in', so.copied[0] ?? '')
      expect(await has('3 prompts you already had.')).toBe(true)
      await enter('in', '/nowhere')
      expect(await has(/ENOENT|Nothing|not/)).toBe(true)
      await ui.press({ key: 'back' })
      expect((await names()).length).toBe(3)
      await ui.unmount()
    })

    test('settings last, and turn commands and buttons on and off', async ($, on) => {
      const { so, ui } = await open($, on, surface)
      await ui.press({ key: 'settings' })
      await ui.press({ key: 'bar' })
      await ui.press({ key: 'inline' })
      await ui.select({ key: 'commands', value: 'off' })
      expect(so.kept.get('prefs')?.value).toMatchObject({
        hasBar: true,
        hasInline: false,
        commands: 'off',
      })
      expect((await ui.find({ key: 'bar' }))?.text).toBe('On')
      const origin = { kind: 'composer' } as const
      await $.prompt.submit({ text: 'use ;;clean-up', origin, wait: true })
      expect(so.sent.at(-1)?.text).toBe('use ;;clean-up')
      await ui.press({ key: 'back' })
      expect(await ui.find({ key: 'sort' })).toBeDefined()
      await ui.unmount()
    })

    test('a project prompt can be used and copied, never sent', async ($, on) => {
      const so = stage(on, { library: LIBRARY })
      so.files.set(
        `${ROOT}/.claude/prompts/ship.md`,
        '---\ndescription: Ship\n---\nShip {{it}}',
      )
      await $.session.start(IN_APP)
      await turnToPrompts($)
      const ui = await $.ui.mount({ ...PANE, surface })
      expect(await ui.find({ text: 'From this project' })).toBeDefined()
      expect(await ui.find({ key: 'send:ship' })).toBeUndefined()
      await ui.press({ key: 'shared:ship' })
      expect(await ui.find({ key: 'send' })).toBeUndefined()
      await ui.press({ key: 'cancel' })
      await ui.press({ key: 'keep:ship' })
      await ui.press({ key: 'save' })
      expect(so.commands).toContain('p-ship')
      await ui.unmount()
    })
  })
}

test('a long list has pages', async ($, on) => {
  const prompts = Array.from({ length: 45 }, (_, at) =>
    one(`p${String(at).padStart(2, '0')}`, 'x'),
  )
  const { ui, names, type, has } = await open($, on, 'desktop', {
    library: { ...LIBRARY, prompts },
  })
  expect((await names()).length).toBe(10)
  for (let page = 1; page < 5; page++) await ui.press({ key: 'after' })
  expect(await names()).toEqual(['p40', 'p41', 'p42', 'p43', 'p44'])
  expect(await ui.find({ key: 'after' })).toBeUndefined()
  await ui.press({ key: 'before' })
  expect(await has('Page 4 of 5')).toBe(true)
  await type('search', 'p4')
  expect((await names())[0]).toBe('p40')
  await ui.unmount()
})

test('the small widget keeps to the figures, whichever page is open', async ($, on) => {
  stage(on, { library: LIBRARY })
  await $.session.start(IN_APP)
  await turnToPrompts($)
  const props = { ...PANE.props, placement: 'widget' as const }
  const ui = await $.ui.mount({ ...PANE, props, surface: 'desktop' })
  expect(await ui.find({ text: 'Cost (est.)' })).toBeDefined()
  expect(await ui.find({ type: 'Button' })).toBeUndefined()
  await ui.unmount()
})

const BAR = {
  plugin: 'info-plus',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const

test('pinned prompts can stand above the prompt box', async ($, on) => {
  on('ui.render', ($, e) => $.ui.resolve(e).Text({ children: ['engine'] }) as never)
  const so = stage(on, { library: LIBRARY, prefs: { hasBar: true } })
  so.selection = 'this text'
  await $.session.start(IN_APP)
  for (const surface of SURFACES) {
    so.box = { text: '', cursor: 0 }
    const ui = await $.ui.mount({ ...BAR, surface })
    await ui.press({ key: 'bar:look' })
    expect(so.box.text).toBe('What is wrong here?\nthis text')
    expect(await ui.find({ key: 'bar:clean-up' })).toBeUndefined()
    // The line below them has a button for the rest.
    await ui.press({ key: surface === 'desktop' ? 'open-prompts' : 'bar-more' })
    if (surface !== 'desktop') expect(so.opened.at(-1)).toBe('info')
    await ui.unmount()
  }
})

const MENU = {
  plugin: 'info-plus',
  surface: 'desktop',
  component: 'ContextMenu',
} as const

test('the right-click menu saves a selection and uses prompts on it', async ($, on) => {
  const so = stage(on, { library: LIBRARY })
  await $.session.start(IN_APP)
  const ui = await $.ui.mount({ ...MENU, props: { selection: { text: 'some words' } } })
  expect((await ui.findAll({ type: 'Button' })).map(each => each.text)).toEqual([
    'Save as prompt',
    'Use look on this',
  ])
  await ui.press({ key: 'with:look' })
  expect(so.box.text).toBe('What is wrong here?\nsome words')
  await ui.press({ key: 'save-prompt' })
  await ui.unmount()
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await pane.findAll({ type: 'Input' }))[1]?.props['value']).toBe('some words')
  await pane.unmount()
})

test('two sessions that save at once both keep their prompt', async ($, on) => {
  const { so, ui, type, kept } = await open($, on, 'desktop')
  await ui.press({ key: 'new' })
  await type('name', 'mine')
  await type('text', 'From here')
  so.race = () => {
    so.write('library', {
      ...LIBRARY,
      prompts: [...LIBRARY.prompts, one('theirs', 'From there')],
    })
  }
  await ui.press({ key: 'save' })
  expect(
    kept()
      .prompts.map(each => each.name)
      .slice(-2),
  ).toEqual(['theirs', 'mine'])
  await ui.unmount()
})

test('a store that can not be read is set aside, not lost', async ($, on) => {
  const { so, ui, type, kept, has } = await open($, on, 'desktop', {
    library: 'not a library',
  })
  expect(await has('No prompts yet.')).toBe(true)
  await ui.press({ key: 'new' })
  await type('name', 'first')
  await type('text', 'Hello')
  await ui.press({ key: 'save' })
  expect(kept().prompts.map(each => each.name)).toEqual(['first'])
  expect(so.kept.get('library-damaged')?.value).toBe('not a library')
  await ui.unmount()
})

test('a failed save says so and keeps the form', async ($, on) => {
  const { so, ui, type, has } = await open($, on, 'desktop')
  await ui.press({ key: 'new' })
  await type('name', 'mine')
  await type('text', 'From here')
  so.write('library', { schema: 99, prompts: [] })
  await ui.press({ key: 'save' })
  expect(so.toasts.at(-1)).toMatch(/^Not saved: a newer version/)
  expect(await has('New prompt')).toBe(true)
  await ui.unmount()
})

test('what is typed in the editor outlasts a look at the history', async ($, on) => {
  const { so, ui, type, kept } = await open($, on, 'desktop')
  await ui.press({ key: 'edit:clean-up' })
  await type('text', 'Half written')
  await ui.press({ key: 'history' })
  await ui.press({ key: 'back' })
  await ui.press({ key: 'copy' })
  expect(so.copied).toEqual(['Half written'])
  await ui.press({ key: 'save' })
  expect(kept().prompts.find(each => each.name === 'clean-up')?.text).toBe('Half written')
  await ui.press({ key: 'edit:clean-up' })
  await type('text', 'Another way')
  await ui.press({ key: 'duplicate' })
  await ui.press({ key: 'save' })
  expect(kept().prompts.find(each => each.name === 'clean-up-2')?.text).toBe(
    'Another way',
  )
  await ui.unmount()
})

test('words typed in the box while a form is open are not wiped', async ($, on) => {
  const { so, ui, enter } = await open($, on, 'desktop', {
    library: { ...LIBRARY, prompts: [one('better', '{{draft}} for {{who}}')] },
  })
  so.box = { text: 'Write it', cursor: 8 }
  await ui.press({ key: 'use:better' })
  so.box = { text: 'Write it and more', cursor: 17 }
  await enter('who', 'Ann')
  expect(so.box.text).toBe('Write it and more\n\nWrite it for Ann')
  await ui.unmount()
})

test('half a suggestion is not offered', async ($, on) => {
  const { so, ui, has } = await open($, on, 'desktop')
  so.answerTokens = 16_000
  await ui.press({ key: 'edit:clean-up' })
  await ui.press({ key: 'improve' })
  expect(await has('This prompt is too long to improve at once.')).toBe(true)
  expect(await ui.find({ key: 'take' })).toBeUndefined()
  await ui.unmount()
})

test('a prompt that waits for Claude goes once, and closes nothing else', async ($, on) => {
  const { so, ui, type, field } = await open($, on, 'desktop')
  let free = () => {}
  so.busy = new Promise(done => {
    free = done
  })
  await ui.press({ key: 'send:explain' })
  await type('what', 'tides')
  const sending = ui.press({ key: 'send' })
  const again = ui.press({ key: 'send' }).catch(() => undefined)
  for (let tries = 0; tries < 100 && !(await ui.find({ key: 'new' })); tries++) {
    // The form closes while the prompt still waits.
  }
  await ui.press({ key: 'new' })
  await type('text', 'half written')
  free()
  await Promise.all([sending, again])
  expect(so.sent).toEqual([{ text: 'Explain tides in plain words, short.' }])
  expect(await field('text')).toMatch(/^text:/)
  await ui.unmount()
})

test('a double Enter does not reach what the first one brought up', async ($, on) => {
  const { so, ui, type, enter, names, field } = await open($, on, 'desktop', {
    library: { ...LIBRARY, prompts: [one('hello', 'Hello {{who=there}}')] },
  })
  await ui.press({ key: 'send:hello' })
  await ui.input({ key: await field('who'), text: '' })
  expect(so.sent).toEqual([])
  await enter('who', 'Ann')
  expect(so.sent).toEqual([{ text: 'Hello Ann' }])
  expect(await names()).toEqual(['hello'])
  await ui.input({ key: await field('search'), text: '' })
  expect(so.box.text).toBe('')
  expect(await names()).toEqual(['hello'])
  await type('search', 'hello')
  await ui.unmount()
})

test('two quick presses of Send in the list send once', async ($, on) => {
  const { so, ui } = await open($, on, 'desktop')
  let free = () => {}
  so.busy = new Promise(done => {
    free = done
  })
  const both = [ui.press({ key: 'send:clean-up' }), ui.press({ key: 'send:clean-up' })]
  free()
  await Promise.all(both)
  expect(so.sent).toEqual([{ text: 'Tidy the code.' }])
  await ui.unmount()
})

test('a form whose prompt went nowhere is there again', async ($, on) => {
  const { so, ui, type, field } = await open($, on, 'desktop')
  so.without.add('box')
  so.without.add('clipboard')
  await ui.press({ key: 'use:explain' })
  await type('what', 'tides')
  await ui.press({ key: 'insert' })
  expect((await ui.find({ key: await field('what') }))?.props['value']).toBe('tides')
  so.without.clear()
  await ui.press({ key: 'insert' })
  expect(so.box.text).toBe('Explain tides in plain words, short.')
  await ui.unmount()
})

const theirs = (text: string) => ({
  ...LIBRARY,
  prompts: LIBRARY.prompts.map(each =>
    each.name === 'clean-up' ? { ...each, text } : each,
  ),
})

test("another session's change is used, and not saved over unasked", async ($, on) => {
  const { so, ui, type, has, kept } = await open($, on, 'desktop')
  so.write('library', theirs('Tidy it all.'))
  await ui.press({ key: 'send:clean-up' })
  expect(so.sent).toEqual([{ text: 'Tidy it all.' }])
  so.write('library', theirs('Second.'))
  await ui.press({ key: 'edit:clean-up' })
  await type('tags', 'style, mine')
  so.write('library', theirs('Third.'))
  await ui.press({ key: 'save' })
  expect(await has(/^Another session changed "clean-up"/)).toBe(true)
  const now = () => kept().prompts.find(each => each.name === 'clean-up')
  expect(now()?.text).toBe('Third.')
  await ui.press({ key: 'save' })
  expect(now()).toMatchObject({ text: 'Second.', tags: ['style', 'mine'] })
  expect(now()?.versions.map(old => old.text)).toEqual(['Third.'])
  await ui.unmount()
})

test('an unsaved edit waits when something else takes its place', async ($, on) => {
  const { ui, type, kept, field } = await open($, on, 'desktop')
  const command = (name: string, args: string) =>
    $.command.run({
      command: name,
      args,
      origin: { kind: 'composer' },
      presentation: { isFullscreen: true, columns: 80 },
    })
  await ui.press({ key: 'edit:clean-up' })
  await command('prompts', '')
  expect(await ui.find({ key: 'resume' })).toBeUndefined()
  await ui.press({ key: 'edit:clean-up' })
  await type('text', 'Half written')
  await command('p', 'explain')
  await ui.press({ key: 'cancel' })
  await ui.press({ key: 'resume' })
  expect((await ui.find({ key: await field('text') }))?.props['value']).toBe(
    'Half written',
  )
  await ui.press({ key: 'save' })
  expect(kept().prompts.find(each => each.name === 'clean-up')?.text).toBe('Half written')
  expect(await ui.find({ key: 'resume' })).toBeUndefined()
  await ui.unmount()
})

test('emptying the trash spares what another session just put there', async ($, on) => {
  const gone = (name: string) => ({ prompt: one(name, 'x'), deletedAt: NOW - 5 })
  const { so, ui, kept } = await open($, on, 'desktop', {
    library: { ...LIBRARY, trash: [gone('a')] },
  })
  await ui.press({ key: 'trash' })
  await ui.press({ key: 'empty' })
  so.write('library', { ...LIBRARY, trash: [gone('b'), gone('a')] })
  await ui.press({ key: 'empty-sure' })
  expect(kept().trash.map(each => each.prompt.name)).toEqual(['b'])
  await ui.unmount()
})

test('Enter in the search box goes by what was typed', async ($, on) => {
  const { so, ui, field } = await open($, on, 'desktop')
  const key = await field('search')
  await so.clock.advance(500)
  await ui.input({ key, text: 'no such words', kind: 'submit' })
  expect(so.box.text).toBe('')
  await ui.input({ key, text: 'tidy', kind: 'submit' })
  expect(so.box.text).toBe('Tidy the code.')
  await ui.unmount()
})

test('a new name pressed in twice is one prompt', async ($, on) => {
  const { ui, type, kept } = await open($, on, 'desktop')
  await ui.press({ key: 'edit:clean-up' })
  await type('name', 'tidy-up')
  await Promise.all([ui.press({ key: 'save' }), ui.press({ key: 'save' }).catch(() => undefined)])
  const names = kept().prompts.map(each => each.name)
  expect(names.filter(name => name === 'tidy-up').length).toBe(1)
  expect(names).not.toContain('clean-up')
  await ui.unmount()
})

test('a press is answered without waiting for the keys to move', async ($, on) => {
  // An app draws what a press changed once the press is answered. Claude Code answers this
  // only when the page is drawn: each waited for the other, for a second.
  const moved: string[] = []
  on('ui.focus', (_, e) => {
    moved.push(String(e.element ?? ''))

    return new Promise<never>(() => undefined)
  })
  const { ui, has } = await open($, on, 'desktop')
  await ui.press({ key: 'new' })
  expect(await has('New prompt')).toBe(true)
  await ui.press({ key: 'cancel' })
  await ui.press({ key: 'use:explain' })
  expect(await has('explain')).toBe(true)
  await ui.unmount()
})
