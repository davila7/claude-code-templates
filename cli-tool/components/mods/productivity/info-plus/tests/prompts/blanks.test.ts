import { describe, expect, test } from 'claude-code/testing'

import { blanksOf, expand, fill, firstOf, parse, share, usage } from '../../hooks/prompts/blanks'

const blanks = (text: string) => blanksOf(parse(text))
const none = () => undefined

describe('reading blanks', () => {
  test('a plain, a default, a choice and a hint', () => {
    expect(
      blanks('{{file}} {{ tone = kind }} {{size:small| large}} {{Goal: what to build}}'),
    ).toEqual([
      { key: 'file', label: 'file', hint: '', options: [] },
      { key: 'tone', label: 'tone', hint: '', options: [], fallback: 'kind' },
      {
        key: 'size',
        label: 'size',
        hint: '',
        options: ['small', 'large'],
        fallback: 'small',
      },
      { key: 'goal', label: 'Goal', hint: 'what to build', options: [] },
    ])
  })

  test('one blank however it is spelled, and a later default counts', () => {
    expect(blanks('{{File path}} {{file_path}} {{file-path=a.ts}}')).toEqual([
      { key: 'file-path', label: 'File path', hint: '', options: [], fallback: 'a.ts' },
    ])
  })

  test('what other tools write in braces is left alone', () => {
    for (const text of [
      '${{ github.ref }}',
      '{{{raw}}}',
      '{{ user.name }}',
      '{{#if x}}',
      '{{}}',
      '{{ }}',
      '{{1}}',
      '\\{{file}}',
      '{{a\nb}}',
      '{file}',
    ]) {
      expect(blanks(text)).toEqual([])
    }
    expect(fill(parse('\\{{file}} ${{ x }}'), {}).text).toBe('{{file}} ${{ x }}')
  })

  test('a name in any alphabet', () => {
    expect(blanks('{{größe}} {{ファイル}}').map(one => one.key)).toEqual([
      'größe',
      'ファイル',
    ])
  })
})

describe('filling blanks', () => {
  test('values, defaults, and what is left', () => {
    const parts = parse('{{a}} {{b=2}} {{c}} {{a}}')
    expect(fill(parts, { a: '1' })).toEqual({ text: '1 2 {{c}} 1', left: ['c'] })
  })

  test('an empty value empties a default', () => {
    expect(fill(parse('[{{b=2}}]'), { b: '' }).text).toBe('[]')
  })

  test('a value is never read as a blank or a replace pattern', () => {
    expect(fill(parse('{{a}}'), { a: '{{b}} $& $1 \\{{' }).text).toBe('{{b}} $& $1 \\{{')
  })

  test('the caret stands where it was asked to', () => {
    expect(fill(parse('{{a}}: {{cursor}}!'), { a: 'hey' })).toEqual({
      text: 'hey: !',
      cursor: 5,
      left: [],
    })
  })

  test('arguments left out are nothing, as in a command', () => {
    expect(fill(parse('Do $ARGUMENTS now {{args}}'), {})).toEqual({
      text: 'Do  now ',
      left: [],
    })
    expect(blanks('costs $5, $ARGUMENTSX')).toEqual([])
  })
})

describe('a prompt in a prompt', () => {
  const texts: Record<string, string> = {
    one: 'one {{prompt:two}} {{x}}',
    two: 'two {{y}}',
    me: 'me {{prompt:me}}',
    ping: '{{prompt:pong}}',
    pong: '{{prompt:ping}}',
  }
  const lookup = (name: string) => texts[name]

  test('it goes in with its blanks', () => {
    const { parts, missing } = expand('0 {{prompt:one}}', lookup)
    expect(fill(parts, { x: 'X', y: 'Y' }).text).toBe('0 one two Y X')
    expect(missing).toEqual([])
  })

  test('one that is missing or holds itself stays as written', () => {
    expect(expand('{{prompt:gone}}', none).missing).toEqual(['gone'])
    expect(fill(expand('{{prompt:me}}', lookup).parts, {}).text).toBe('me {{prompt:me}}')
    expect(expand('{{prompt:ping}}', lookup).missing).toEqual(['ping'])
  })

  test('prompts that multiply stop at a limit', () => {
    const big = (name: string) =>
      `${'x'.repeat(30_000)}{{prompt:${name}a}}{{prompt:${name}b}}`
    const { parts, missing } = expand('{{prompt:n}}', big)
    expect(fill(parts, {}).text.length).toBeLessThan(260_000)
    expect(missing.length).toBeGreaterThan(0)
  })
})

describe('words typed after a command', () => {
  test('all of them go to the one blank that needs something', () => {
    expect(share('the login page', blanks('{{what}} {{how=well}}'))).toEqual({
      values: { what: 'the login page' },
      extra: '',
    })
  })

  test('two blanks take a word and the rest; quotes hold words together', () => {
    expect(share('"a b" c d', blanks('{{x}} {{y}}')).values).toEqual({
      x: 'a b',
      y: 'c d',
    })
  })

  test('key=value goes to its blank, and any other stays text', () => {
    const { values, extra } = share(
      "tone='very kind' x=1 fix it",
      blanks('{{tone=a}} {{what}}'),
    )
    expect(values).toEqual({ tone: 'very kind', what: 'x=1 fix it' })
    expect(extra).toBe('')
  })

  test('with nothing needed they go to a default, never to a choice', () => {
    expect(share('auth', blanks('{{size:a|b}} {{focus=all}}')).values).toEqual({
      focus: 'auth',
    })
  })

  test('with no blank to take them they come back', () => {
    expect(share(' and be brief ', blanks('no blanks'))).toEqual({
      values: {},
      extra: 'and be brief',
    })
    expect(share('more', blanks('{{size:a|b}}')).extra).toBe('more')
  })

  test('args takes everything', () => {
    expect(share('a b', blanks('$ARGUMENTS {{x}}')).values).toEqual({ args: 'a b' })
  })

  test('a value already known is not asked for again', () => {
    expect(share('rest', blanks('{{branch}} {{x}}'), { branch: 'main' }).values).toEqual({
      branch: 'main',
      x: 'rest',
    })
  })

  test('usage names what a prompt takes', () => {
    expect(usage('fix', blanks('{{file path}} {{tone=kind}} {{date}} {{args}}'))).toBe(
      '/p fix <file-path> [tone=kind] [text]',
    )
  })
})

test('a blank named like something every object has is asked like any other', () => {
  const { parts } = expand('Explain {{constructor}}', () => undefined)
  expect(fill(parts, {})).toEqual({
    text: 'Explain {{constructor}}',
    left: ['constructor'],
  })
  expect(share('Button', blanksOf(parts)).values).toEqual({ constructor: 'Button' })
})

test('quotes come off only when they hold the whole value', () => {
  const blanks = blanksOf(parse('Compare {{what}}'))
  const what = (typed: string) => share(typed, blanks).values['what']
  expect(what('"foo" and "bar"')).toBe('"foo" and "bar"')
  expect(what('"foo and bar"')).toBe('foo and bar')
  expect(what('"')).toBe('"')
})

test('a pair inside quotes is part of the quoted value', () => {
  const blanks = blanksOf(parse('{{what}} {{file}}'))
  expect(share('"set file=x in config" b.ts', blanks).values).toEqual({
    what: 'set file=x in config',
    file: 'b.ts',
  })
  expect(share('file="a b.ts" it', blanks).values).toEqual({ file: 'a b.ts', what: 'it' })
})

test('two backslashes are one, before a blank', () => {
  const { text } = fill(parse(String.raw`C:\\{{name}}\a \{{name}}`), { name: 'me' })
  expect(text).toBe(String.raw`C:\me\a {{name}}`)
})

test('a choice starts on the default, wherever the prompt names it', () => {
  const first = (text: string) => {
    const [blank] = blanksOf(parse(text))

    return blank && [firstOf(blank), blank.options]
  }
  expect(first('{{size:small|large}}')).toEqual(['small', ['small', 'large']])
  expect(first('{{size=large}} {{size:small|large}}')).toEqual(['large', ['small', 'large']])
  expect(first('{{size=huge}} {{size:small|large}}')).toEqual(['huge', ['huge', 'small', 'large']])
  expect(first('{{size=}} {{size:small|large}}')).toEqual(['small', ['small', 'large']])
  expect(first('{{size=huge}}')).toEqual(['', []])
})
