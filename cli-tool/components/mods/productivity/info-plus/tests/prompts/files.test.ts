import { describe, expect, test } from 'claude-code/testing'

import {
  fromBackup,
  fromCommand,
  fromMarkdown,
  join,
  lastFolder,
  readPath,
  runsShell,
  splitFrontMatter,
  toBackup,
  toMarkdown,
} from '../../hooks/prompts/files'
import { EMPTY, save } from '../../hooks/prompts/library'

const library = save(
  EMPTY,
  {
    name: 'a',
    text: 'Line one\n\n---\n\nLine "two" {{x}}',
    description: 'Says: "hi" # not a comment',
    tags: ['t', 'u'],
  },
  5,
)

describe('Markdown', () => {
  test('a prompt written out reads back the same', () => {
    const [one] = library.prompts
    expect(fromMarkdown('b.md', toMarkdown(one!), 5)).toEqual(one!)
    expect(one).not.toHaveProperty('repeat')
  })

  test('how often it repeats goes along, and nonsense there is no repeat', () => {
    for (const [repeat, says] of [
      [10, 'repeat: 10'],
      [-1, 'repeat: always'],
    ] as const) {
      const [one] = save(library, { name: 'a', text: 'Go on', repeat }, 5).prompts
      const file = toMarkdown(one!)
      expect(file).toContain(says)
      expect(fromMarkdown('a.md', file, 5)?.repeat).toBe(repeat)
      const backup = toBackup({ ...EMPTY, prompts: [one!] }, 5)
      expect(fromBackup(backup, 5)[0]?.repeat).toBe(repeat)
    }
    for (const typed of ['yes', '0', '1', '-3', '']) {
      expect(fromMarkdown('a.md', `---\nrepeat: ${typed}\n---\nGo`, 5)).not.toHaveProperty(
        'repeat',
      )
    }
    expect(fromMarkdown('a.md', '---\nrepeat: 9999\n---\nGo', 5)?.repeat).toBe(100)
  })

  test('without settings the file name is the name', () => {
    const one = fromMarkdown('C:\\x\\My Prompt.md', '\uFEFFDo it\r\nnow\r\n', 1)
    expect(one).toMatchObject({ name: 'my-prompt', text: 'Do it\nnow', tags: [] })
  })

  test('the YAML people write', () => {
    const { settings, body } = splitFrontMatter(
      [
        '---',
        'Description: Plain words # a comment',
        "title: 'It''s'",
        'tags:',
        '  - one',
        '  - two',
        'long: >',
        '  folded',
        '  text',
        '---',
        'Body',
      ].join('\n'),
    )
    expect(settings).toEqual({
      description: 'Plain words',
      title: "It's",
      tags: 'one,two',
      long: 'folded text',
    })
    expect(body).toBe('Body')
  })

  test('a rule in the text is no settings block', () => {
    expect(splitFrontMatter('Text\n---\nmore').body).toBe('Text\n---\nmore')
    expect(splitFrontMatter('---\n---\nBody').body).toBe('Body')
    expect(splitFrontMatter('---\nnever closed').body).toBe('---\nnever closed')
  })

  test('a name with no letter from a to z is told in the description', () => {
    expect(fromMarkdown('notes/обзор.md', 'Текст', 1)).toMatchObject({
      name: 'prompt',
      description: 'обзор',
      text: 'Текст',
    })
  })

  test('an empty file is no prompt', () => {
    expect(fromMarkdown('a.md', '---\nname: a\n---\n', 1)).toBeUndefined()
  })
})

describe('Claude Code commands', () => {
  test('numbered arguments become blanks, prices do not', () => {
    expect(fromCommand('Fix $0 in $1 or $ARGUMENTS[1], $ARGUMENTS, $10, \\$2')).toBe(
      'Fix {{arg1}} in {{arg2}} or {{arg2}}, $ARGUMENTS, $10, $2',
    )
  })

  test('shell lines are told', () => {
    expect(runsShell('Status: !`git status`')).toBe(true)
    expect(runsShell('Use `git status`!')).toBe(false)
  })
})

describe('backups', () => {
  test('a library written out reads back the same', () => {
    expect(fromBackup(toBackup(library, 5), 9)).toEqual(library.prompts)
  })

  test('a plain list of names and texts is fine too', () => {
    const list = fromBackup('[{"title":"A b","prompt":"x"},{"name":"c"},7]', 3)
    expect(list.map(one => [one.name, one.text])).toEqual([['a-b', 'x']])
    expect(fromBackup('{"else":1}', 3)).toEqual([])
    expect(() => fromBackup('nope', 3)).toThrow()
  })
})

test('paths', () => {
  expect(readPath(' "~/a b" ', '/home/me')).toBe('/home/me/a b')
  expect(readPath('~', 'C:\\Users\\me')).toBe('C:\\Users\\me')
  expect(readPath('~other/x', '/home/me')).toBe('~other/x')
  expect(join('C:\\a', 'b')).toBe('C:\\a\\b')
  expect(join('/a/', 'b')).toBe('/a/b')
  expect(lastFolder('C:\\work\\app\\')).toBe('app')
})
