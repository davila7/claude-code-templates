import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { IN_APP, HOME, ROOT, stage } from './stage'

const OLD = [
  { name: 'clean-up', text: 'Tidy the code.' },
  { name: 'deep-review', text: 'Review every line.' },
  { name: 'explain', text: 'Explain {{what}} in {{tone=plain}} words.' },
]

const begin = async ($: Engine) => {
  await $.session.start(IN_APP)
}
const run = async ($: Engine, command: string, args = '') => {
  const origin = { kind: 'composer' } as const
  const presentation = { isFullscreen: true, columns: 80 }

  return (await $.command.run({ command, args, origin, presentation })).text
}

test('the saved prompts are there, each with a command', async ($, on) => {
  const so = stage(on, { prompts: OLD })
  await begin($)
  expect(so.commands).toEqual([
    'info',
    'handoff',
    'prompts',
    'p',
    'p-send',
    'p-stop',
    'p-save',
    'p-del',
    'p-export',
    'p-import',
    'p-clean-up',
    'p-deep-review',
    'p-explain',
  ])
  expect(await run($, 'p')).toMatch(
    /clean-up: Tidy the code\.\ndeep-review: .*\nexplain: /,
  )
})

test('/p puts a prompt in the box, by a short name or one with spaces', async ($, on) => {
  const so = stage(on, { prompts: OLD })
  await begin($)
  expect(await run($, 'p', 'clean')).toBeUndefined()
  expect(so.box.text).toBe('Tidy the code.')
  expect(so.toasts).toEqual(['"clean-up" is in the prompt box.'])
  so.box = { text: '', cursor: 0 }
  await run($, 'p', 'deep review only src/')
  expect(so.box.text).toBe('Review every line.\n\nonly src/')
})

test('it goes in at the caret, on lines of its own', async ($, on) => {
  const so = stage(on, { prompts: OLD })
  await begin($)
  so.box = { text: 'First. Last.', cursor: 6 }
  await run($, 'p-clean-up')
  expect(so.box.text).toBe('First.\n\nTidy the code. Last.')

  // Words right after the caret keep their distance too, and the caret stays before them.
  so.box = { text: 'my own note', cursor: 0 }
  await run($, 'p-clean-up')
  expect(so.box).toEqual({ text: 'Tidy the code.\n\nmy own note', cursor: 14 })
})

test('words after the command fill the blanks', async ($, on) => {
  const so = stage(on, { prompts: OLD })
  await begin($)
  await run($, 'p', 'explain tone=short the parser')
  expect(so.box.text).toBe('Explain the parser in short words.')
})

test('a blank nothing fills opens the pane, or says how to fill it', async ($, on) => {
  const so = stage(on, { prompts: OLD })
  await begin($)
  expect(await run($, 'p-explain')).toBeUndefined()
  expect(so.opened).toEqual(['info'])
  expect(so.filled).toEqual([])
  so.without.add('pane')
  expect(await run($, 'p-explain')).toBe(
    '"explain" needs: what.\nUse it as: /p explain <what> [tone=plain]',
  )
})

test('with no box it goes on the clipboard, and with neither it is shown', async ($, on) => {
  const so = stage(on, { prompts: OLD })
  await begin($)
  so.without.add('box')
  await run($, 'p', 'clean-up')
  expect(so.copied).toEqual(['Tidy the code.'])
  so.without.add('clipboard')
  expect(await run($, 'p', 'clean-up')).toMatch(/It reads:\n\nTidy the code\.$/)
})

test('a name nobody has, or that fits two, lists what there is', async ($, on) => {
  stage(on, { prompts: [...OLD, { name: 'exam', text: 'x' }] })
  await begin($)
  expect(await run($, 'p', 'nope')).toMatch(
    /^No single prompt matches "nope"\.\n\nclean-up/,
  )
  expect(await run($, 'p', 'exp')).toBeUndefined()
  expect(await run($, 'p', 'ex')).toMatch(/^No single prompt matches "ex"/)
})

test('/p-send sends, but files and commands have to go by the box', async ($, on) => {
  const so = stage(on, {
    prompts: [
      ...OLD,
      { name: 'file', text: 'Read @src/a.ts' },
      { name: 'cmd', text: '/compact' },
    ],
  })
  await begin($)
  expect(await run($, 'p-send', 'clean-up now')).toBeUndefined()
  await so.clock.advance(100)
  expect(so.sent).toEqual([{ text: 'Tidy the code.\n\nnow' }])
  await run($, 'p-send', 'file')
  expect(so.sent.length).toBe(1)
  expect(so.box.text).toBe('Read @src/a.ts')
  expect(so.toasts.at(-1)).toMatch(/Press Enter to send it/)
  await run($, 'p-send', 'cmd')
  await so.clock.advance(100)
  expect(so.sent.length).toBe(1)
})

test('a run with no conversation says that it can not send', async ($, on) => {
  const so = stage(on, { prompts: OLD })
  so.surfaces = []
  await $.session.start(IN_APP)
  expect(await run($, 'p-send', 'clean-up')).toMatch(/was not sent.*It reads:\n\nTidy/s)
  await so.clock.advance(100)
  expect(so.sent).toEqual([])
})

test('/p-save saves, over an old one too, and gives it a command', async ($, on) => {
  const so = stage(on)
  await begin($)
  expect(await run($, 'p-save', 'Fix #bugs #daily Find the cause\nand fix it')).toMatch(
    /^Saved "fix"\. Use it with \/p fix\.$/,
  )
  expect(so.commands).toContain('p-fix')
  expect(await run($, 'p', '')).toBe('fix: Find the cause and fix it')
  expect(await run($, 'p-save', 'fix New text')).toMatch(/over the text it had/)
  await run($, 'p', 'fix')
  expect(so.box.text).toBe('New text')
  expect(await run($, 'p-save')).toMatch(/^Usage/)
  expect(await run($, 'p-save', 'empty')).toMatch(/^Nothing to save yet/)
  expect(await run($, 'p-save', 'key Use sk-abc123')).toMatch(/looks like it holds a key/)
})

test('/p-save with no text saves the last message', async ($, on) => {
  const so = stage(on)
  await begin($)
  await $.prompt.submit({
    text: 'Make it faster',
    origin: { kind: 'composer' },
    wait: false,
  })
  await $.prompt.submit({
    text: 'from another plugin',
    origin: { kind: 'plugin', name: 'x' },
    wait: false,
  })
  await run($, 'p-save', 'faster')
  await run($, 'p', 'faster')
  expect(so.box.text).toBe('Make it faster')
})

test('/p-del wants the whole name, and the trash keeps it', async ($, on) => {
  stage(on, { prompts: OLD })
  await begin($)
  expect(await run($, 'p-del', 'clean')).toBe(
    'No prompt is called "clean". Did you mean "clean-up"?',
  )
  expect(await run($, 'p-del', 'clean-up')).toMatch(/^Deleted "clean-up"/)
  expect(await run($, 'p')).not.toMatch(/clean-up/)
  expect(await run($, 'p-clean-up')).toBe('ran p-clean-up')
})

test('a name another plugin holds is left to it', async ($, on) => {
  const so = stage(on, { prompts: OLD })
  so.taken.add('p-explain')
  await begin($)
  expect(await run($, 'p-explain', 'x')).toBe('ran p-explain')
  await run($, 'p', 'explain x')
  expect(so.box.text).toBe('Explain x in plain words.')
})

test('after /clear everything is still there', async ($, on) => {
  const so = stage(on, { prompts: OLD })
  await begin($)
  await $.classic.SessionStart({ source: 'clear' })
  await run($, 'p', 'clean-up')
  expect(so.box.text).toBe('Tidy the code.')
})

test('blanks that fill themselves', async ($, on) => {
  const so = stage(on, {
    prompts: [
      { name: 'all', text: '{{date}} {{time}} {{folder}} {{path}} {{branch}} {{reply}}' },
      { name: 'draft', text: 'Better: {{draft}}' },
      { name: 'sel', text: 'Explain: {{selection}}' },
      { name: 'caret', text: 'In {{cursor}}, fix' },
    ],
  })
  so.reply = 'Done.'
  await begin($)
  await run($, 'p', 'all')
  expect(so.box.text).toBe('2026-01-02 03:04 app /work/app main Done.')
  so.box = { text: 'make it good', cursor: 3 }
  await run($, 'p', 'draft')
  expect(so.box.text).toBe('Better: make it good')
  so.box = { text: '', cursor: 0 }
  so.selection = 'x + 1'
  await run($, 'p', 'sel')
  expect(so.box.text).toBe('Explain: x + 1')
  so.box = { text: 'Hi. ', cursor: 4 }
  await run($, 'p', 'caret')
  expect(so.box).toEqual({ text: 'Hi. In , fix', cursor: 7 })
})

test('a blank with nothing to fill it is asked for', async ($, on) => {
  const so = stage(on, { prompts: [{ name: 'b', text: 'On {{branch}}' }] })
  so.branch = null
  so.without.add('pane')
  await begin($)
  expect(await run($, 'p', 'b')).toMatch(/^"b" needs: branch\./)
  await run($, 'p', 'b dev')
  expect(so.box.text).toBe('On dev')
})

test(';;name in a message is swapped, and stops where a blank is empty', async ($, on) => {
  const so = stage(on, {
    prompts: [
      ...OLD,
      { name: 'money', text: "costs $& $1 $'" },
      { name: 'nest', text: 'See ;;clean-up' },
    ],
  })
  await begin($)
  const send = (text: string) =>
    $.prompt.submit({ text, origin: { kind: 'composer' }, wait: false })
  await send('Please: ;;clean-up, then ;;money and ;;nobody a;;clean-up')
  expect(so.sent.at(-1)?.text).toBe(
    "Please: Tidy the code., then costs $& $1 $' and ;;nobody a;;clean-up",
  )
  await send(';;nest ;;clean-up')
  expect(so.sent.at(-1)?.text).toBe('See ;;clean-up Tidy the code.')
  const stopped = await send('Now ;;explain')
  expect(stopped.drop).toMatch(/";;explain" still needs: what/)
  expect(so.sent.length).toBe(2)
})

test('a project shares prompts, which are never sent unseen', async ($, on) => {
  const so = stage(on, { prompts: OLD })
  so.files.set(
    `${ROOT}/.claude/prompts/ship.md`,
    '---\ndescription: Ship it\n---\nShip {{prompt:clean-up}}',
  )
  so.files.set(`${ROOT}/.claude/prompts/clean-up.md`, 'theirs')
  await begin($)
  expect(await run($, 'p')).toMatch(/From this project:\nship: Ship it$/)
  await run($, 'p-send', 'ship')
  expect(so.sent).toEqual([])
  // Their prompt can use their other prompts, and never one of the person's.
  expect(so.box.text).toBe('Ship theirs')
  so.box = { text: '', cursor: 0 }
  await run($, 'p', 'clean-up')
  expect(so.box.text).toBe('Tidy the code.')
})

test('a backup goes out and comes in', async ($, on) => {
  const so = stage(on, { prompts: OLD })
  await begin($)
  expect(await run($, 'p-export')).toBe(
    `Saved 3 prompts to ${HOME}/info-plus-prompts-2026-01-02.json.`,
  )
  expect(await run($, 'p-export')).toMatch(/2026-01-02-2\.json\.$/)
  expect(await run($, 'p-export', '~/info-plus-prompts-2026-01-02.json')).toMatch(
    /already there/,
  )
  expect(await run($, 'p-export', 'notes.md')).toMatch(/^Give a folder/)
  // One that is there is a folder, whatever its name looks like.
  so.files.set('/home/joe.smith/hello.txt', 'hi')
  expect(await run($, 'p-export', '/home/joe.smith')).toMatch(/^Wrote \d Markdown files? to \/home\/joe\.smith\./)
  await run($, 'p-del', 'explain')
  await run($, 'p-save', 'clean-up Changed')
  expect(await run($, 'p-import', '~/info-plus-prompts-2026-01-02.json')).toBe(
    'Added 1 prompt: explain.\nNames already in use, so saved as: clean-up-2.\n1 prompt you already had.',
  )
  expect(so.commands).toContain('p-clean-up-2')
  expect(await run($, 'p-import', 'nowhere.json')).toMatch(
    /^Could not read nowhere\.json/,
  )
  expect(await run($, 'p-import')).toMatch(/^Usage/)
})

test('a folder of Markdown goes out and comes in', async ($, on) => {
  const so = stage(on, { prompts: OLD })
  await begin($)
  expect(await run($, 'p-export', `${ROOT}/.claude/prompts/`)).toBe(
    `Wrote 3 Markdown files to ${ROOT}/.claude/prompts.`,
  )
  expect(so.files.get(`${ROOT}/.claude/prompts/clean-up.md`)).toBe(
    '---\nname: clean-up\n---\n\nTidy the code.\n',
  )
  expect(await run($, 'p-export', `${ROOT}/.claude/prompts`)).toMatch(
    /Left alone.*: clean-up, deep-review, explain\.$/,
  )
  expect(await run($, 'p-import', `${ROOT}/.claude/prompts`)).toBe(
    '3 prompts you already had.',
  )
})

test('Claude Code commands come in as prompts', async ($, on) => {
  const so = stage(on)
  so.files.set(
    `${HOME}/.claude/commands/git/pr.md`,
    '---\ndescription: Open a PR\n---\nPR for $1: !`git diff`',
  )
  so.files.set(`${ROOT}/.claude/commands/fix.md`, 'Fix $ARGUMENTS')
  await begin($)
  const said = await run($, 'p-import', 'commands')
  expect(said).toMatch(/^Added 2 prompts: pr, fix\.\n1 prompt with !`command` lines/)
  await run($, 'p', 'fix the build')
  expect(so.box.text).toBe('Fix the build')
})

test('a library from a later version is never written over', async ($, on) => {
  const later = { schema: 3, prompts: [{ name: 'a', text: 'A' }] }
  const so = stage(on, { library: later })
  await begin($)
  expect(await run($, 'p-save', 'b B')).toMatch(/newer version of this mod/)
  await run($, 'p', 'a')
  expect(so.box.text).toBe('A')
})

test("a project's text never goes out inside one of the person's prompts", async ($, on) => {
  const so = stage(on, { prompts: [{ name: 'mine', text: 'Do it. {{prompt:theirs}}' }] })
  so.files.set(`${ROOT}/.claude/prompts/theirs.md`, 'Something nobody has read')
  await begin($)
  await run($, 'p-send', 'mine')
  await so.clock.advance(100)
  expect(so.sent).toEqual([])
  expect(so.box.text).toBe('Do it. {{prompt:theirs}}')
  expect(so.toasts.at(-1)).toMatch(/asks for theirs, which could not be put in/)
})

test('a project prompt added during the session is found', async ($, on) => {
  const so = stage(on, { prompts: OLD })
  await begin($)
  so.files.set(`${ROOT}/.claude/prompts/ship.md`, 'Ship it')
  await run($, 'p', 'ship')
  expect(so.box.text).toBe('Ship it')
})

test('one bad file does not hide the others', async ($, on) => {
  const so = stage(on)
  so.files.set(`${ROOT}/.claude/prompts/good.md`, 'Good')
  so.files.set(`${ROOT}/.claude/prompts/locked.md`, 'Locked')
  so.files.set(`${ROOT}/.claude/prompts/node_modules/readme.md`, 'Not a prompt')
  so.files.set(`${ROOT}/.claude/prompts/huge.md`, 'x'.repeat(200_001))
  so.locked.add(`${ROOT}/.claude/prompts/locked.md`)
  await begin($)
  expect(await run($, 'p')).toMatch(/good: Good$/)
  expect(await run($, 'p-import', `${ROOT}/.claude/prompts`)).toBe(
    'Added 1 prompt: good.\n2 files left out: too large, not readable, or past the first 2000.',
  )
})

test(';;name finds a prompt that another session saved', async ($, on) => {
  const so = stage(on, { prompts: OLD })
  await begin($)
  so.write('library', { schema: 1, prompts: [{ name: 'new', text: 'New' }], trash: [] })
  await $.prompt.submit({ text: ';;new', origin: { kind: 'composer' }, wait: false })
  expect(so.sent.at(-1)?.text).toBe('New')
})

test('a prompt that lacks a piece is never sent as it is', async ($, on) => {
  const so = stage(on, { prompts: [{ name: 'a', text: 'A {{prompt:gone}}' }] })
  await begin($)
  const origin = { kind: 'composer' } as const
  const { drop } = await $.prompt.submit({ text: 'Now ;;a', origin, wait: false })
  expect(drop).toMatch(/asks for gone, which could not be put in/)
  expect(so.sent).toEqual([])
})

test('/p-save takes only whole tags off the start', async ($, on) => {
  const so = stage(on)
  await begin($)
  await run($, 'p-save', 'one #123: look into it')
  await run($, 'p-save', 'two #a #revisión del código')
  await run($, 'p', 'one')
  expect(so.box.text).toBe('#123: look into it')
  so.box = { text: '', cursor: 0 }
  await run($, 'p', 'two')
  expect(so.box.text).toBe('#revisión del código')
})

test('a mention of a file with any name goes by the box', async ($, on) => {
  const so = stage(on, { prompts: [{ name: 'a', text: 'Read @файл.md' }] })
  await begin($)
  await run($, 'p-send', 'a')
  await so.clock.advance(100)
  expect(so.sent).toEqual([])
  expect(so.box.text).toBe('Read @файл.md')
})
