import { describe, expect, test } from 'claude-code/testing'

import type { PromptLibrary } from '../../types'
import {
  EMPTY,
  MAX_NAME,
  ago,
  emptyTrash,
  find,
  freeName,
  goBack,
  markUsed,
  match,
  merge,
  openLibrary,
  pin,
  preview,
  problemWith,
  readPrefs,
  readTags,
  remove,
  reset,
  restore,
  restoreAll,
  save,
  search,
  slug,
  sorted,
} from '../../hooks/prompts/library'

const DAY = 86_400_000
const from = (...prompts: [string, string, string[]?][]): PromptLibrary =>
  prompts.reduce(
    (so, [name, text, tags]) => save(so, { name, text, tags: tags ?? [] }, 1),
    EMPTY,
  )
const names = (list: readonly { name: string }[]) => list.map(one => one.name)

describe('names', () => {
  test('any text becomes a name a command can have', () => {
    expect(slug('  Deep Review! ')).toBe('deep-review')
    expect(slug('Café größer')).toBe('cafe-gro-er')
    expect(slug('--a__b--')).toBe('a__b')
    expect(slug('日本')).toBe('')
    expect(slug('x'.repeat(90)).length).toBe(MAX_NAME)
  })

  test('tags lose their marks and repeats', () => {
    expect(readTags('#Review, tests  review ,,')).toEqual(['review', 'tests'])
  })

  test('a name is found whole, then by its one start', () => {
    const { prompts } = from(['review', 'a'], ['review-deep', 'b'], ['fix', 'c'])
    expect(find(prompts, 'Review')?.name).toBe('review')
    expect(find(prompts, 'f')?.name).toBe('fix')
    expect(find(prompts, 'rev')).toBeUndefined()
    expect(find(prompts, '')).toBeUndefined()
  })

  test('a command line gives the longest name and the rest', () => {
    const { prompts } = from(['review', 'a'], ['review-deep', 'b'], ['fix', 'c'])
    expect(match(prompts, 'review deep  the auth\ncode')?.prompt.name).toBe('review-deep')
    expect(match(prompts, 'review deep  the auth\ncode')?.rest).toBe('the auth\ncode')
    expect(match(prompts, 'fi this')).toEqual({ prompt: prompts[2]!, rest: 'this' })
    expect(match(prompts, 'nothing')).toBeUndefined()
    expect(match(prompts, '  ')).toBeUndefined()
  })

  test('a taken name gets a number and stays short enough', () => {
    expect(freeName([{ name: 'a' }, { name: 'a-2' }], 'a')).toBe('a-3')
    const long = 'x'.repeat(MAX_NAME)
    expect(freeName([{ name: long }], long)).toBe(`${'x'.repeat(MAX_NAME - 2)}-2`)
  })
})

describe('what the store may hold', () => {
  test('a prompt with little more than a name and a text gets the rest', () => {
    const kept = {
      schema: 1,
      prompts: [{ name: 'Clean up', text: 'Tidy {{x}}' }],
      trash: [],
    }
    expect(openLibrary(kept, 5).library.prompts[0]).toEqual({
      name: 'clean-up',
      text: 'Tidy {{x}}',
      description: '',
      tags: [],
      isPinned: false,
      createdAt: 5,
      updatedAt: 5,
      uses: 0,
      lastUsedAt: 0,
      versions: [],
    })
  })

  test('nothing kept is an empty library', () => {
    expect(openLibrary(undefined, 5).library).toEqual(EMPTY)
  })
})

describe('what this version kept', () => {
  test('it reads back as it was', () => {
    const kept = remove(from(['a', 'A'], ['b', 'B', ['t']]), 'a', 9)
    const again = openLibrary(JSON.parse(JSON.stringify(kept)), 10)
    expect(again).toEqual({ library: kept, isNewer: false, isDamaged: false })
  })

  test('a broken entry is told, and the good ones stay', () => {
    const { library, isDamaged } = openLibrary(
      { schema: 1, prompts: [{ name: 'a', text: 'A' }, { name: 'b' }], trash: [] },
      1,
    )
    expect(names(library.prompts)).toEqual(['a'])
    expect(isDamaged).toBe(true)
    expect(openLibrary('what', 1).isDamaged).toBe(true)
  })

  test('a later version is told', () => {
    const { library, isNewer } = openLibrary(
      { schema: 3, prompts: [{ name: 'a', text: 'A' }] },
      1,
    )
    expect(isNewer).toBe(true)
    expect(names(library.prompts)).toEqual(['a'])
  })

  test('two of one name both stay', () => {
    const twice = {
      schema: 1,
      prompts: [
        { name: 'a', text: '1' },
        { name: 'a', text: '2' },
      ],
      trash: [],
    }
    expect(names(openLibrary(twice, 1).library.prompts)).toEqual(['a', 'a-2'])
  })

  test('settings that make no sense are the usual ones', () => {
    expect(readPrefs({ sort: 'odd', commands: 1, hasBar: 'yes' })).toEqual({
      sort: 'name',
      commands: 'all',
      hasBar: false,
      hasInline: true,
    })
    expect(readPrefs({ sort: 'most', hasInline: false }).hasInline).toBe(false)
  })
})

describe('saving', () => {
  test('a changed text keeps the one before, newest first', () => {
    let library = from(['a', 'one'])
    library = save(library, { name: 'a', text: 'two' }, 2)
    library = save(library, { name: 'a', text: 'three' }, 3)
    expect(library.prompts[0]?.versions).toEqual([
      { text: 'two', at: 3 },
      { text: 'one', at: 2 },
    ])
  })

  test('ten versions at most, and no text twice', () => {
    let library = from(['a', 'v0'])
    for (let turn = 1; turn <= 15; turn++) {
      library = save(library, { name: 'a', text: `v${turn}` }, turn)
    }
    expect(library.prompts[0]?.versions.length).toBe(10)
    library = goBack(library, 'a', 'v14', 20)
    expect(library.prompts[0]?.text).toBe('v14')
    expect(library.prompts[0]?.versions.map(one => one.text)).toEqual([
      'v15',
      'v13',
      'v12',
      'v11',
      'v10',
      'v9',
      'v8',
      'v7',
      'v6',
      'v5',
    ])
  })

  test('saving over a prompt keeps its tags, pin and count', () => {
    let library = from(['a', 'one', ['t']])
    library = markUsed(pin(library, 'a', true), 'a', 4)
    const one = save(library, { name: 'a', text: 'two' }, 5).prompts[0]
    expect(one).toMatchObject({ tags: ['t'], isPinned: true, uses: 1, lastUsedAt: 4 })
  })

  test('a new name renames, with everything that was there', () => {
    const library = save(
      from(['a', 'one'], ['b', 'B']),
      { name: 'New Name', text: 'two' },
      2,
      'a',
    )
    expect(names(library.prompts)).toEqual(['new-name', 'b'])
    expect(library.prompts[0]?.versions.length).toBe(1)
  })

  test('an edit of a prompt another session deleted saves it anew', () => {
    const library = save(from(['b', 'B']), { name: 'a', text: 'A' }, 2, 'a')
    expect(names(library.prompts)).toEqual(['b', 'a'])
  })

  test('what can not be saved says why', () => {
    expect(problemWith('!!', 'text')).toMatch(/name/)
    expect(problemWith('a', '  ')).toMatch(/Write/)
    expect(problemWith('a', 'x'.repeat(50_001))).toMatch(/50001/)
    expect(problemWith('a', 'x')).toBe('')
  })
})

describe('the trash', () => {
  test('a deleted prompt waits there and comes back', () => {
    const gone = remove(from(['a', 'A'], ['b', 'B']), 'a', 7)
    expect(names(gone.prompts)).toEqual(['b'])
    expect(restore(gone, 'a', 7).trash).toEqual([])
    expect(names(restore(gone, 'a', 7).prompts)).toEqual(['b', 'a'])
    expect(restore(gone, 'a', 8)).toBe(gone)
  })

  test('it comes back beside one that took its name', () => {
    const gone = save(remove(from(['a', 'A']), 'a', 7), { name: 'a', text: 'new' }, 8)
    expect(names(restore(gone, 'a', 7).prompts)).toEqual(['a', 'a-2'])
  })

  test('it goes after thirty days, or when emptied', () => {
    const old = remove(from(['a', 'A'], ['b', 'B']), 'a', 1)
    expect(remove(old, 'b', 1 + 31 * DAY).trash.map(one => one.prompt.name)).toEqual([
      'b',
    ])
    expect(emptyTrash(old, old.trash).trash).toEqual([])
    // One that another session threw away meanwhile was not on the list shown.
    const more = remove(old, 'b', 2)
    expect(emptyTrash(more, old.trash).trash.map(one => one.prompt.name)).toEqual(['b'])
  })

  test('deleting what is not there changes nothing', () => {
    const library = from(['a', 'A'])
    expect(remove(library, 'x', 1)).toBe(library)
  })
})

describe('finding and sorting', () => {
  const library = from(
    ['fix-bug', 'Find the cause', ['debugging']],
    ['review', 'Look for a bug', ['quality']],
    ['tests', 'Write tests', ['quality']],
  )

  test('a name comes before a word in the text, and every word counts', () => {
    expect(names(search(library.prompts, 'bug'))).toEqual(['fix-bug', 'review'])
    expect(names(search(library.prompts, 'bug look'))).toEqual(['review'])
    expect(names(search(library.prompts, '#qual'))).toEqual(['review', 'tests'])
    expect(names(search(library.prompts, '', 'quality'))).toEqual(['review', 'tests'])
    expect(search(library.prompts, 'zzz')).toEqual([])
    expect(search(library.prompts, '  ').length).toBe(3)
  })

  test('pinned first, then as asked', () => {
    const used = markUsed(markUsed(pin(library, 'tests', true), 'review', 5), 'review', 6)
    expect(names(sorted(used.prompts, 'name'))).toEqual(['tests', 'fix-bug', 'review'])
    expect(names(sorted(used.prompts, 'most'))).toEqual(['tests', 'review', 'fix-bug'])
    expect(names(sorted(used.prompts, 'recent'))).toEqual(['tests', 'review', 'fix-bug'])
  })
})

describe('bringing prompts in', () => {
  test('new ones are added, same ones skipped, taken names numbered', () => {
    const mine = from(['a', 'A'], ['b', 'B'])
    const theirs = from(['a', 'A'], ['b', 'other'], ['c', 'C']).prompts
    const merged = merge(mine, theirs)
    expect(merged.added).toEqual(['c'])
    expect(merged.same).toEqual(['a'])
    expect(merged.renamed).toEqual([['b', 'b-2']])
    expect(merged.library.prompts.find(one => one.name === 'b')?.text).toBe('B')
    const again = merge(merged.library, theirs)
    expect(again.library).toBe(merged.library)
    expect(again.same).toEqual(['a', 'b', 'c'])
  })
})

test('small words', () => {
  expect(preview('a\n\n b', 10)).toBe('a b')
  expect(preview('abcdef', 4)).toBe('abc…')
  expect(preview('👍👍👍👍', 3)).toBe('👍👍…')
  expect(ago(0, 30_000)).toBe('just now')
  expect(ago(0, 3 * 3_600_000)).toBe('3 hours ago')
  expect(ago(0, DAY)).toBe('1 day ago')
})

test('words that no name can hold stay with the prompt', () => {
  const list = [{ name: 'translate' }, { name: 'deep-review' }]
  const rest = (typed: string) => match(list, typed)?.rest
  expect(rest('translate привет')).toBe('привет')
  expect(rest('translate 日本語 text')).toBe('日本語 text')
  expect(rest('deep review ???')).toBe('???')
  expect(match(list, 'привет')).toBeUndefined()
  const long = 'x'.repeat(50)
  expect(match([{ name: long }], `${long} and more`)?.rest).toBe('and more')
})

test('the trash lets go after 30 days, also when nothing else is deleted', () => {
  const day = 86_400_000
  const at = 100 * day
  const kept = {
    schema: 1,
    prompts: [],
    trash: [29, 31].map(days => ({
      prompt: { name: `d${days}`, text: 'x' },
      deletedAt: at - days * day,
    })),
  }
  const { library, isDamaged } = openLibrary(kept, at)
  expect(library.trash.map(one => one.prompt.name)).toEqual(['d29'])
  expect(isDamaged).toBe(false)
})

test('no two prompts ever share a name', () => {
  const library = from(['a', 'One.'], ['b', 'Two.'])
  // Another session took the new name meanwhile.
  expect(names(save(library, { name: 'b', text: 'One.' }, 2, 'a').prompts)).toEqual(['b-2', 'b'])
  // The one being edited is gone, and its new name is there already.
  const gone = save(library, { name: 'b', text: 'Three.' }, 2, 'c')
  expect(names(gone.prompts)).toEqual(['a', 'b'])
  expect(gone.prompts[1]?.versions.map(old => old.text)).toEqual(['Two.'])
  // Gone, and its name is free: it is saved anew.
  expect(names(save(library, { name: 'c', text: 'Three.' }, 2, 'c').prompts)).toEqual(['a', 'b', 'c'])
})

test('a reset loses nothing, however many there are', () => {
  const some = [{ name: 'start', text: 'Begin.' }]
  const many = Array.from({ length: 300 }, (_, at): [string, string] => [`p${at}`, `Text ${at}`])
  const before = from(...many)
  const after = reset(before, some, 5)
  expect(names(after.prompts)).toEqual(['start'])
  expect(after.trash.length).toBe(300)
  const back = restoreAll(after)
  expect(back.trash).toEqual([])
  expect(new Set(names(back.prompts))).toEqual(new Set(['start', ...names(before.prompts)]))
  // One that comes back the same is not in the trash as well.
  expect(reset(from(['start', 'Begin.']), some, 5).trash).toEqual([])
  // One of that name with another text is, and does not take its place on the way back.
  const own = restoreAll(reset(from(['start', 'My own.']), some, 5))
  expect(names(own.prompts)).toEqual(['start', 'start-2'])
})
