// The prompts page. Each function draws one of its views, as the rows that go under the header.
import type { EngineInterface, RenderChildren, RenderElement, RenderInput } from 'claude-code'

import { barStyle, look, shares } from '../place'
import type { Site } from '../place'
import type { PromptBlank, PromptDraft, PromptSort, PromptView, SavedPrompt } from '../../types'
import { blanksOf, parse } from './blanks'
import {
  attempt,
  bringBack,
  duplicate,
  editSaved,
  improve,
  openCopy,
  openEditor,
  openNew,
  resume,
  saveEditor,
  show,
  takeSuggestion,
  useLastSent,
} from './edit'
import { openWith } from './commands'
import { toBackup } from './files'
import { bringIn, load, reason, savePrefs, syncCommands, takeOut } from './keep'
import {
  ENDLESS,
  TRASH_DAYS,
  ago,
  count,
  emptyTrash,
  pin,
  preview,
  remove,
  reset,
  restore,
  restoreAll,
  save,
  search,
  sorted,
  summary,
  tagsOf,
} from './library'
import { follow, forget, stopRepeat } from './repeat'
import { STARTERS } from './starters'
import {
  NO_FILTER,
  getDraft,
  getFilter,
  getLastSent,
  getLibrary,
  getParked,
  getPrefs,
  getProject,
  getRepeat,
  getView,
  park,
  setAnswers,
  setDraft,
  setFilter,
  setParked,
  setView,
} from './state'
import type { Given, Target } from './use'
import { finish, focusOn, formNumber, isDoublePress, openPrompts, start, targetNamed } from './use'

type ViewAt<At extends PromptView['at']> = Extract<PromptView, { at: At }>

/** Prompts on one page of the list: fewer above the message box, which is not to go far. */
const PAGE = { wide: { Pane: 20, AbovePrompt: 6 }, narrow: { Pane: 10, AbovePrompt: 5 } }
/** Tags shown side by side; more of them go in a menu. */
const CHIPS = 8
const TRASH_ROWS = 50
/** Edits that were left unsaved, shown over the list. */
const UNSAVED = 3
/** How much of a prompt its form shows. */
const FORM_LINES = 6
const PINNED = 6
/** How often a prompt can be sent by itself, as the editor offers it. */
const REPEATS = ['3', '5', '10', '25', '50']
/** How many choices stand side by side, and how long they are together; more are in a menu. */
const CHOICES = 8
const CHOICES_LENGTH = 60

// Presses under way: sending waits until Claude is done with what it is doing.
const pressed = new Set<string>()

/** Uses a prompt from a press, and says in a toast what came of it. */
export async function press($: EngineInterface, source: Target['source'], name: string, given: Given): Promise<void> {
  const act = `${given.how}:${source}:${name}`
  if (pressed.has(act)) {
    $.ui.toast(`"${name}" is already on its way.`)

    return
  }
  pressed.add(act)
  try {
    // Another session may have changed it since this one drew it.
    await load($)
    const target = await targetNamed($, source, name)
    const outcome = target === undefined ? { text: `"${name}" is not in the library any more.` } : await start($, target, given)
    $.ui.toast(outcome.text)
  } catch (error) {
    $.ui.toast(`That did not work: ${reason(error)}`)
  } finally {
    pressed.delete(act)
  }
}

/** The person's prompts and the project's that fit a search, best first. */
async function matching($: EngineInterface, query: string) {
  const { prompts } = await getLibrary($)
  const shared = await getProject($)
  const { sort } = await getPrefs($)
  const { tag } = await getFilter($)

  return {
    found: search(sorted(prompts, sort), query, tag),
    foundShared: search(
      shared.filter(one => !prompts.some(own => own.name === one.name)),
      query,
      tag,
    ),
  }
}

/** Uses the best match for what stands in the search box. */
async function useFirst($: EngineInterface, typed: string): Promise<void> {
  if (await isDoublePress($)) {
    return
  }
  const { found, foundShared } = await matching($, typed)
  const [first] = found
  const [firstShared] = foundShared
  if (first !== undefined) {
    await press($, 'own', first.name, { how: 'insert', isAsking: true })
  } else if (firstShared !== undefined) {
    await press($, 'project', firstShared.name, { how: 'insert', isAsking: true })
  }
}

/** A view: what stands under the header, and at the header's right. */
type Drawn = { rows: RenderChildren; right?: RenderChildren }

export async function drawPrompts($: EngineInterface, e: Site): Promise<Drawn> {
  const now = await getView($)
  switch (now.at) {
    case 'edit':
      return { rows: await drawEditor($, e, now) }
    case 'fill':
      return { rows: await drawForm($, e, now) }
    case 'history':
      return { rows: await drawHistory($, e, now) }
    case 'trash':
      return { rows: await drawTrash($, e, now) }
    case 'transfer':
      return { rows: await drawTransfer($, e, now) }
    case 'settings':
      return { rows: await drawSettings($, e, now) }
    default:
      return drawList($, e)
  }
}

/** The colors tags go by, in turn. They read on a light and a dark background alike. */
const COLORS = ['#4a8fe0', '#d1704c', '#4fa866', '#9270dc', '#d9a02e', '#3fa7a3', '#d1628f', '#8a9a3a'] as const
const NO_TAG = '#8c8c8c'

/** What a row of a list shows. */
type Entry = {
  key: string
  name: string
  about: string
  /** At the start of the row, as the dots of a table on the usage page. */
  mark?: { sign: string; color: string }
  /** A word or two at the right, such as how often it was used. */
  note?: string
  acts: RenderChildren
  /** Whether the last of them is a plain button, which has nothing at the edge. */
  isPlain?: boolean
}

/** The buttons and shapes these views share, on top of what every page has. */
function shapes($: EngineInterface, e: Site) {
  const all = look($, e)
  const { Box, Text, Button, Select, heading, caption, isTerminal, isWide, abreast, near, loose, flush } = all
  const quiet = (key: string, label: string, onPress: () => unknown) => (
    <Button key={key} label={label} plain dimColor onPress={() => void onPress()} />
  )
  // `edge` is where a plain button stands at the edge of the page.
  const buttons = (key: string, children: RenderChildren, edge?: 'left' | 'right') => (
    <Box flexDirection="row" alignItems="center" columnGap={1} rowGap={near} flexWrap="wrap" marginLeft={edge === 'left' ? flush : 0} marginRight={edge === 'right' ? flush : 0} key={key}>
      {children}
    </Box>
  )
  /** A title with one thing at its right: the way back, or what this part is for. */
  const titled = (title: string, right?: RenderChildren) => (
    <Box flexDirection="row" alignItems="center" justifyContent="space-between" gap={1} key={`title-${title}`}>
      <Text weight="semibold">{title}</Text>
      {right}
    </Box>
  )
  const group = (key: string, children: RenderChildren, rowGap: number = near) => (
    <Box flexDirection="column" rowGap={rowGap} key={key}>
      {children}
    </Box>
  )
  /** Two parts side by side where there is room, and one under the other where not. */
  const halves = (key: string, parts: RenderChildren[], rowGap: number = loose) => (
    <Box flexDirection={isWide ? 'row' : 'column'} columnGap={4} rowGap={isWide ? 0 : rowGap} key={key}>
      {parts.map((part, at) => (
        <Box flexDirection="column" rowGap={rowGap} width={isWide ? '47%' : undefined} flexGrow={isWide ? 1 : undefined} flexShrink={isWide ? 1 : undefined} key={`${key}-${at}`}>
          {part}
        </Box>
      ))}
    </Box>
  )
  /** A field under its name; a terminal has the name before it, on the same line. */
  const field = (label: string, draw: (label?: string) => RenderElement, note?: RenderChildren): RenderChildren =>
    isTerminal ? (
      [draw(label), note]
    ) : (
      <Box flexDirection="column" rowGap={near} key={`field-${label}`}>
        {caption(label)}
        {draw()}
        {note}
      </Box>
    )

  // With room, a prompt is one row of a table: its name, a line about it and what to do with
  // it. Without, it goes as the credits do on the usage page: a name with a word at its right,
  // a line about it, and the buttons below. A terminal has the buttons by the name.
  const entry = ({ key, name, about, mark, note, acts, isPlain }: Entry) => {
    // As wide for a star as for a dot, so that the names line up.
    const sign = mark && (
      <Box width={isTerminal ? 1 : 1.75} flexShrink={0} key="mark">
        <Text color={mark.color}>{mark.sign}</Text>
      </Box>
    )
    const does = (
      <Box flexDirection="row" alignItems="center" columnGap={1} flexShrink={0} marginRight={isPlain && (isWide || isTerminal) ? flush : 0} key="acts">
        {acts}
      </Box>
    )
    if (isWide)
      return (
        <Box flexDirection="row" alignItems="center" columnGap={1} width={abreast === 4 ? '47%' : '100%'} flexGrow={1} flexShrink={1} key={key}>
          {sign}
          <Box width={20} flexShrink={0} key="name">
            <Text wrap="truncate">{name}</Text>
          </Box>
          <Box flexGrow={1} flexShrink={1} width={10} key="about">
            {caption(about, undefined, 'truncate')}
          </Box>
          {note !== undefined && caption(note, undefined, 'truncate')}
          {does}
        </Box>
      )
    return (
      <Box flexDirection="column" rowGap={near} key={key}>
        <Box flexDirection="row" alignItems="center" columnGap={1} key="top">
          {sign}
          <Box flexGrow={1} flexShrink={1} key="name">
            <Text wrap="truncate">{name}</Text>
          </Box>
          {isTerminal ? does : note !== undefined && caption(note, undefined, 'truncate')}
        </Box>
        {caption(about, undefined, 'truncate')}
        {!isTerminal && does}
      </Box>
    )
  }
  const entries = (key: string, list: Entry[]) => (
    <Box flexDirection={isWide ? 'row' : 'column'} flexWrap={isWide ? 'wrap' : undefined} columnGap={4} rowGap={isWide ? loose : all.apart} key={key}>
      {list.map(entry)}
      {isWide && abreast === 4 && list.length % 2 === 1 && <Box width="47%" flexGrow={1} flexShrink={1} key="room" />}
    </Box>
  )

  // One of a few, each a button of its own: they are there with the page, where an app's menu
  // can take seconds to open. In a terminal it is a menu, which goes by the arrow keys.
  const choices = (key: string, label: string | undefined, options: { value: string; label: string }[], value: string, onPick: (picked: string) => unknown) =>
    isTerminal || options.length > CHOICES || options.map(one => one.label).join('').length > CHOICES_LENGTH ? (
      <Select key={key} label={label} value={value} options={options} onSelect={picked => void onPick(picked)} />
    ) : (
      buttons(
        `${key}:choices`,
        options.map((one, at) => (
          <Button key={at === 0 ? key : `${key}:${one.value}`} label={one.label} {...(one.value === value ? {} : { plain: true, dimColor: true })} onPress={() => void onPick(one.value)} />
        )),
      )
    )

  return { ...all, heading, quiet, buttons, titled, group, halves, field, entries, choices, back: () => buttons('way-back', quiet('back', 'Back', () => show($, { at: 'list' })), 'right') }
}

async function drawList($: EngineInterface, e: Site): Promise<Drawn> {
  const { Box, Button, Input, Select, Text, heading, caption, quiet, buttons, group, entries, isWide, isTerminal, near } = shapes($, e)
  const { prompts, trash } = await getLibrary($)
  const shared = await getProject($)
  const { sort } = await getPrefs($)
  const { query, initial, tag, page, form } = await getFilter($)
  const held = await getParked($)
  // The last ones first; as one goes, the next takes its place.
  const unsaved = [
    ...held.slice(0, UNSAVED).map((one, at) =>
      buttons(`unsaved-${one.id}`, [
        <Text color="warning" key="held">
          {`Not saved: ${one.name ?? 'your new prompt'}`}
        </Text>,
        <Button key={at === 0 ? 'resume' : `resume-${at + 1}`} label="Go on editing" onPress={() => resume($, one.id)} />,
        quiet(at === 0 ? 'discard' : `discard-${at + 1}`, 'Discard', () => setParked($, all => all.filter(each => each.id !== one.id))),
      ]),
    ),
    held.length > UNSAVED && caption(`And ${held.length - UNSAVED} more that are not saved.`),
  ]
  const bin = trash.length > 0 && quiet('trash', `Trash (${trash.length})`, () => show($, { at: 'trash', isSure: false }))

  if (prompts.length === 0 && shared.length === 0) {
    return {
      rows: [
        ...unsaved,
        group('none', [
          <Text weight="semibold" key="title">
            No prompts yet.
          </Text>,
          caption('Save the ones you type again and again, then use them from here, or with /p and their name.'),
        ]),
        buttons('first', [
          <Button key="new" label="Write one" hotkey="n" variant="primary" onPress={() => openNew($)} />,
          <Button key="starters" label={`Add all ${STARTERS.length} below`} onPress={() => addStarters($, STARTERS)} />,
          quiet('transfer', 'Import', () => openTransfer($)),
          bin,
        ]),
        heading('To start with'),
        entries(
          'starting',
          STARTERS.map((one, at) => ({
            key: `row-${one.name}`,
            name: one.name,
            about: one.description ?? '',
            mark: { sign: '●', color: COLORS[at % COLORS.length]! },
            acts: <Button key={`starter:${one.name}`} label="Add" onPress={() => addStarters($, [one])} />,
          })),
        ),
      ],
    }
  }

  const { found, foundShared } = await matching($, query)
  const size = (isWide ? PAGE.wide : PAGE.narrow)[e.component]
  const pages = Math.max(1, Math.ceil(found.length / size))
  const at = Math.min(page, pages - 1)
  const everyone = [...prompts, ...shared]
  const tags = tagsOf(everyone)
  const colorOf = (one: { tags: string[] }) => (one.tags[0] === undefined ? NO_TAG : COLORS[tags.indexOf(one.tags[0]) % COLORS.length]!)
  const pick = (picked: string) => setFilter($, now => ({ ...now, tag: picked, page: 0 }))
  const now = await $.clock.now()
  // What the order goes by is what each row tells.
  const noteOf = (one: SavedPrompt) => {
    if (sort === 'newest') return ago(one.createdAt, now)
    if (sort === 'recent') return one.lastUsedAt > 0 ? ago(one.lastUsedAt, now) : 'not used yet'
    return one.uses > 0 ? count(one.uses, 'use') : ''
  }
  const notesOf = (one: SavedPrompt) => [one.repeat !== undefined && `↻ ${one.repeat === ENDLESS ? 'always' : `${one.repeat} times`}`, noteOf(one)].filter(Boolean).join(' · ')
  const uses = prompts.reduce((sum, one) => sum + one.uses, 0)

  // Which kinds of prompts are used most, as the bar over a table on the usage page; how many
  // there are of each, until one is used.
  const { height, track } = barStyle(0, isTerminal)
  const kinds = [...tags, '']
  const widths = shares(kinds.map(kind => prompts.filter(one => (one.tags[0] ?? '') === kind).reduce((sum, one) => sum + (uses > 0 ? one.uses : 1), 0)))
  const kindBar = tags.length > 0 && prompts.length > 0 && (
    <Box flexDirection="row" height={height} backgroundColor={track} key="kinds">
      {kinds.map((kind, i) => widths[i]! > 0 && <Box key={`kind-${kind}`} width={`${widths[i]}%`} height={height} backgroundColor={colorOf({ tags: kind === '' ? [] : [kind] })} />)}
    </Box>
  )
  const isSearching = query !== '' || tag !== ''
  const clear =
    isSearching &&
    quiet('clear', 'Clear', async () => {
      await setFilter($, () => ({ ...NO_FILTER, form: form + 1 }))
      await focusOn($, `search:${form + 1}`)
    })
  const chip = (name: string, value: string, color?: string) => (
    <Button key={`tag:${value}`} label={name} plain dimColor={tag !== value} onPress={() => pick(value)}>
      {color !== undefined && <Text color={color}>● </Text>}
      {tag === value ? <Text weight="semibold">{name}</Text> : name}
    </Button>
  )

  const turner =
    pages > 1 &&
    buttons('pages', [
      at > 0 && quiet('before', 'Previous', () => setFilter($, now => ({ ...now, page: at - 1 }))),
      caption(`Page ${at + 1} of ${pages}`),
      at < pages - 1 && quiet('after', 'Next', () => setFilter($, now => ({ ...now, page: at + 1 }))),
    ], isWide ? (at < pages - 1 ? 'right' : undefined) : at > 0 ? 'left' : undefined)

  return {
    right: <Button key="new" label={isWide ? 'New prompt' : 'New'} hotkey="n" onPress={() => openNew($)} />,
    rows: [
      ...unsaved,
      <Box flexDirection={isWide ? 'row' : 'column'} alignItems={isWide ? 'center' : undefined} columnGap={2} rowGap={isTerminal ? 0 : 1} key="find">
        <Box flexDirection="column" flexGrow={isWide ? 1 : undefined} flexShrink={isWide ? 1 : undefined} key="search-field">
          <Input
            key={`search:${form}`}
            placeholder="Search by name, word or #tag"
            value={initial}
            submitLabel="use the first"
            autoFocus
            onInput={typed => void setFilter($, now => ({ ...now, query: typed, page: 0 }))}
            onSubmit={typed => useFirst($, typed)}
          />
        </Box>
        <Select
          key="sort"
          label="Sort"
          value={sort}
          options={[
            { value: 'name', label: 'by name' },
            { value: 'recent', label: 'last used' },
            { value: 'most', label: 'most used' },
            { value: 'newest', label: 'newest' },
          ]}
          onSelect={picked => void savePrefs($, { sort: picked as PromptSort })}
        />
      </Box>,
      group(
        'kinds-and-tags',
        [
          <Box flexDirection="row" alignItems="center" justifyContent="space-between" gap={1} key="yours">
            <Text weight="semibold">Your prompts</Text>
            {caption([isSearching ? `${found.length} of ${prompts.length}` : String(prompts.length), uses > 0 ? count(uses, 'use') : ''].filter(Boolean).join(' · '))}
          </Box>,
          kindBar,
          tags.length > 0 && tags.length <= CHIPS && (
            buttons('tags', [chip('All', ''), ...tags.map(one => chip(one, one, colorOf({ tags: [one] }))), clear], 'left')
          ),
          tags.length > CHIPS && (
            <Box flexDirection="row" alignItems="center" columnGap={2} key="tags">
              <Select key="tag" label="Tag" value={tag} options={[{ value: '', label: 'any' }, ...tags.map(one => ({ value: one, label: `#${one}` }))]} onSelect={picked => void pick(picked)} />
              {clear}
            </Box>
          ),
          tags.length === 0 && clear,
        ],
        near,
      ),
      found.length + foundShared.length === 0 && caption('Nothing matches.'),
      found.length > 0 &&
        entries(
          'own',
          found.slice(at * size, (at + 1) * size).map(one => ({
            key: `row-${one.name}`,
            name: one.name,
            about: summary(one),
            mark: { sign: one.isPinned ? '★' : '●', color: colorOf(one) },
            note: notesOf(one),
            isPlain: true,
            acts: [
              <Button key={`use:${one.name}`} label="Use" onPress={() => press($, 'own', one.name, { how: 'insert', isAsking: true })} />,
              quiet(`send:${one.name}`, 'Send', () => press($, 'own', one.name, { how: 'send', isAsking: true })),
              quiet(`edit:${one.name}`, 'Edit', () => editSaved($, one.name)),
            ],
          })),
        ),
      foundShared.length > 0 && heading('From this project'),
      foundShared.length > 0 &&
        entries(
          'shared',
          foundShared.map(one => ({
            key: `row-shared-${one.name}`,
            name: one.name,
            about: summary(one),
            mark: { sign: '●', color: colorOf(one) },
            isPlain: true,
            acts: [
              <Button key={`shared:${one.name}`} label="Use" onPress={() => press($, 'project', one.name, { how: 'insert', isAsking: true })} />,
              quiet(`keep:${one.name}`, 'Save a copy', () => openCopy($, one)),
            ],
          })),
        ),
      <Box flexDirection={isWide ? 'row' : 'column'} alignItems={isWide ? 'center' : undefined} justifyContent={isWide ? 'space-between' : undefined} gap={1} key="foot">
        {!isWide && turner}
        {buttons('more', [quiet('transfer', 'Import and export', () => openTransfer($)), quiet('settings', 'Settings', () => show($, { at: 'settings' })), bin], 'left')}
        {isWide && turner}
      </Box>,
    ],
  }
}

/** Back to the list from any view; what was typed and not saved waits at its top. */
export async function backToList($: EngineInterface): Promise<void> {
  await park($)
  await show($, { at: 'list' })
}

async function addStarters($: EngineInterface, some: typeof STARTERS): Promise<void> {
  const isAdded = await attempt($, (from, now) =>
    some.reduce((so, one) => (so.prompts.some(own => own.name === one.name) ? so : save(so, one, now)), from),
  )
  if (isAdded) {
    await show($, { at: 'list' })
    $.ui.toast(`Added ${count(some.length, 'prompt')}. Press Use to try ${some.length === 1 ? 'it' : 'one'}.`)
  }
}

async function resetAll($: EngineInterface): Promise<void> {
  if (!(await attempt($, (from, now) => reset(from, STARTERS, now)))) {
    return
  }
  const isEnded = await forget($)
  await setFilter($, now => ({ ...NO_FILTER, form: now.form + 1 }))
  await show($, { at: 'list' })
  await syncCommands($)
  $.ui.toast(`Your prompts are back to the ${STARTERS.length} to start with. The old ones are in the trash for ${TRASH_DAYS} days.${isEnded ? ' Nothing repeats any more.' : ''}`)
}

async function openTransfer($: EngineInterface): Promise<void> {
  await show($, { at: 'transfer', form: formNumber(), note: '' })
}

async function drawEditor($: EngineInterface, e: Site, form: ViewAt<'edit'>): Promise<RenderChildren> {
  const { Box, Button, Input, Text, heading, caption, quiet, buttons, group, halves, field, choices, isTerminal, isWide, loose, near } = shapes($, e)
  const { prompts } = await getLibrary($)
  const last = await getLastSent($)
  const one = prompts.find(own => own.name === form.name)
  const type = (field: keyof PromptDraft) => (typed: string) => {
    void setDraft($, now => ({ ...now, [field]: typed }))
  }
  const submit = (field: keyof PromptDraft) => async (typed: string) => {
    await setDraft($, now => ({ ...now, [field]: typed }))
    await saveEditor($, false)
  }

  const text = form.initial
  const repeat = text.repeat ?? ''
  const pickRepeat = async (picked: string) => {
    await setDraft($, now => ({ ...now, repeat: picked }))
    await setView($, now => (now.at === 'edit' && now.form === form.form ? { ...now, initial: { ...now.initial, repeat: picked } } : now))
  }
  // One that came from a file may be sent some other number of times.
  const often = [...new Set([...REPEATS, ...(repeat === '' || repeat === String(ENDLESS) ? [] : [repeat])])].sort((a, b) => Number(a) - Number(b))
  // Each way to write a blank, and what it does.
  const ways = [
    ['{{file}}', 'you fill it in'],
    ['{{tone=friendly}}', 'filled in, unless you change it'],
    ['{{size:small|large}}', 'you pick one'],
    ['{{date}}', 'fills itself, as do folder, branch, selection, draft and reply'],
  ] as const

  return [
    heading(form.name === null ? 'New prompt' : `Edit ${form.name}`),
    halves('fields', [
      [
        field('Name', label => (
          <Input
            key={`name:${form.form}`}
            label={label}
            placeholder="short-name"
            value={text.name}
            submitLabel="save"
            {...(form.name === null ? { autoFocus: true as const } : {})}
            onInput={type('name')}
            onSubmit={submit('name')}
          />
        )),
        field('Prompt', label => (
          <Input
            key={`text:${form.form}`}
            label={label}
            placeholder="What Claude should do"
            value={text.text}
            rows={e.component === 'Pane' ? 10 : 7}
            submitLabel="save"
            onInput={type('text')}
            onSubmit={submit('text')}
          />
        )),
      ],
      [
        field(
          'Repeat, this many times in all',
          label =>
            choices(
              `repeat:${form.form}`,
              label && 'Repeat',
              [{ value: '', label: 'off' }, ...often.map(value => ({ value, label: isTerminal ? `${value} times` : value })), { value: String(ENDLESS), label: 'no limit' }],
              repeat,
              pickRepeat,
            ),
          repeat !== '' && caption(`Claude gets this prompt again after each answer${repeat === String(ENDLESS) ? ', until you stop it' : ''}. Every run counts toward your usage.`),
        ),
        field('Description, for the list (optional)', label => (
          <Input
            key={`description:${form.form}`}
            label={label && 'Description'}
            placeholder="one line"
            value={text.description}
            submitLabel="save"
            onInput={type('description')}
            onSubmit={submit('description')}
          />
        )),
        field('Tags (optional)', label => (
          <Input key={`tags:${form.form}`} label={label && 'Tags'} placeholder="review, tests" value={text.tags} submitLabel="save" onInput={type('tags')} onSubmit={submit('tags')} />
        )),
        group('blanks', [
          caption('Blanks you can put in the prompt'),
          ...ways.map(([way, does]) => (
            <Text size="caption" key={way}>
              <Text color="suggestion">{way}</Text>
              <Text dimColor>{`  ${does}`}</Text>
            </Text>
          )),
        ]),
      ],
    ]),
    form.error !== '' && (
      <Text color="error" key="error">
        {form.error}
      </Text>
    ),
    <Box flexDirection={isWide ? 'row' : 'column'} alignItems={isWide ? 'center' : undefined} justifyContent={isWide ? 'space-between' : undefined} gap={1} key="acts">
      {buttons('save', [
        form.isRisky ? (
          <Button key="save-anyway" label="Save anyway" onPress={() => saveEditor($, true)} />
        ) : (
          <Button key="save" label="Save" variant="primary" onPress={() => saveEditor($, false)} />
        ),
        quiet('cancel', 'Cancel', () => show($, { at: 'list' })),
        <Button key="improve" label={form.isBusy ? 'Asking Claude…' : 'Improve with Claude'} onPress={() => void improve($)} />,
        form.name === null && last !== '' && quiet('last', 'Use my last message', () => useLastSent($)),
      ])}
      {one !== undefined &&
        buttons(
          'with',
          [
            quiet('pin', one.isPinned ? 'Unpin' : 'Pin', () => attempt($, from => pin(from, one.name, !one.isPinned))),
            quiet('duplicate', 'Duplicate', () => duplicate($, one.name)),
            <Button
              key="copy"
              label="Copy"
              plain
              dimColor
              onPress={async on => {
                const { text } = await getDraft($)
                const { isCopied } = await $.ui.copy({ text, surface: on.surface })
                $.ui.toast(isCopied ? `Copied "${one.name}".` : 'Could not reach the clipboard.')
              }}
            />,
            quiet('history', `History (${one.versions.length})`, () => show($, { at: 'history', name: one.name, was: form.was })),
            quiet('delete', 'Delete', () => throwAway($, one.name)),
          ],
          isWide ? 'right' : 'left',
        )}
    </Box>,
    form.suggestion !== '' &&
      group('suggestion', [
        heading('Claude suggests'),
        <Text key="text">{form.suggestion}</Text>,
        buttons('take-or-leave', [
          <Button key="take" label="Use this" variant="primary" onPress={() => takeSuggestion($)} />,
          <Button key="leave" label="Keep mine" onPress={() => setView($, now => (now.at === 'edit' ? { ...now, suggestion: '' } : now))} />,
        ]),
      ], loose),
  ]
}

export async function throwAway($: EngineInterface, name: string): Promise<boolean> {
  const isGone = await attempt($, (from, now) => remove(from, name, now))
  if (isGone) {
    const isEnded = await follow($, name, { name, most: 0 })
    await show($, { at: 'list' })
    $.ui.toast(`"${name}" is in the trash for ${TRASH_DAYS} days.${isEnded ? ' It stopped repeating.' : ''}`)
  }

  return isGone
}

const placeholderOf = (blank: PromptBlank): string => {
  if (blank.fallback === undefined) {
    return blank.hint
  }

  return blank.fallback === '' ? 'optional' : `${blank.fallback} (if left empty)`
}

const isLong = (key: string): boolean => ['selection', 'draft', 'reply', 'args'].includes(key)

async function drawForm($: EngineInterface, e: Site, form: ViewAt<'fill'>): Promise<RenderChildren> {
  const { Button, Input, Text, heading, caption, quiet, buttons, halves, field, choices } = shapes($, e)
  const target = await targetNamed($, form.source, form.name)
  const set = async (key: string, typed: string): Promise<void> => {
    await setAnswers($, now => ({ ...now, [key]: typed }))
  }
  const description = target?.prompt.description ?? ''

  return [
    heading(form.name),
    halves('fill', [
      [
        description !== '' && caption(description),
        // The prompt as it is saved, with its blanks picked out.
        <Text size="caption" dimColor maxLines={FORM_LINES} key="text">
          {parse(target?.prompt.text ?? '').map((part, at) => {
            if (part.kind === 'text') return part.text
            if (part.kind === 'cursor') return ''
            return (
              <Text color="suggestion" key={`part-${at}`}>
                {part.kind === 'blank' ? part.blank.label : part.name}
              </Text>
            )
          })}
        </Text>,
      ],
      [
        ...form.blanks.map((blank, index) =>
          field(blank.label, label =>
            blank.options.length > 0 ? (
              choices(
                `${blank.key}:${form.form}`,
                label,
                blank.options.map(value => ({ value, label: value })),
                form.initial[blank.key] ?? blank.options[0] ?? '',
                async picked => {
                  await set(blank.key, picked)
                  await setView($, now => (now.at === 'fill' && now.form === form.form ? { ...now, initial: { ...now.initial, [blank.key]: picked } } : now))
                },
              )
            ) : (
              <Input
                key={`${blank.key}:${form.form}`}
                label={label}
                placeholder={placeholderOf(blank)}
                value={form.initial[blank.key] ?? ''}
                rows={isLong(blank.key) ? 5 : 1}
                submitLabel={form.how === 'send' ? 'send' : 'put in the box'}
                {...(index === 0 ? { autoFocus: true as const } : {})}
                onInput={typed => void set(blank.key, typed)}
                onSubmit={async typed => {
                  await set(blank.key, typed)
                  if (!(await isDoublePress($))) {
                    await finish($, form.how, false)
                  }
                }}
              />
            ),
          ),
        ),
        form.error !== '' && (
          <Text color="error" key="error">
            {form.error}
          </Text>
        ),
      ],
    ]),
    buttons('go', [
      <Button key="insert" label="Put in the box" {...(form.how === 'insert' ? { variant: 'primary' as const } : {})} onPress={() => finish($, 'insert', false)} />,
      form.source === 'own' && (
        <Button key="send" label="Send" {...(form.how === 'send' ? { variant: 'primary' as const } : {})} onPress={() => finish($, 'send', false)} />
      ),
      quiet('as-is', 'Leave the blanks', () => finish($, 'insert', true)),
      quiet('cancel', 'Cancel', () => show($, { at: 'list' })),
    ]),
  ]
}

async function backToEditor($: EngineInterface, one: SavedPrompt | undefined, was: PromptDraft | null): Promise<void> {
  if (one === undefined) {
    await show($, { at: 'list' })
  } else {
    // What was typed before the history was opened is still in the draft.
    await openEditor($, one.name, await getDraft($), was)
  }
}

async function drawHistory($: EngineInterface, e: Site, at: ViewAt<'history'>): Promise<RenderChildren> {
  const { Button, Text, caption, quiet, buttons, titled, group } = shapes($, e)
  const { prompts } = await getLibrary($)
  const one = prompts.find(own => own.name === at.name)
  const now = await $.clock.now()
  const versions = one?.versions ?? []

  return [
    titled(
      `Earlier versions of ${at.name}`,
      buttons('way-back', quiet('back', 'Back', () => backToEditor($, one, at.was)), 'right'),
    ),
    versions.length === 0 && caption('None yet. Each time you change the text, the one before is kept here.'),
    ...versions.map((old, index) =>
      group(`version-${index}`, [
        titled(
          `Replaced ${ago(old.at, now)}`,
          <Button key={`back:${index}`} label="Bring back" onPress={() => void bringBack($, at.name, old.text)} />,
        ),
        <Text size="caption" dimColor maxLines={FORM_LINES} key="text">
          {preview(old.text, 600)}
        </Text>,
      ]),
    ),
  ]
}

async function drawTrash($: EngineInterface, e: Site, at: ViewAt<'trash'>): Promise<RenderChildren> {
  const { Button, caption, quiet, buttons, titled, group, entries, back } = shapes($, e)
  const { trash } = await getLibrary($)
  const now = await $.clock.now()

  return [
    group('about', [titled('Trash', back()), caption(trash.length === 0 ? 'Empty. Deleted prompts wait here before they go.' : `Deleted prompts stay for ${TRASH_DAYS} days.`)]),
    trash.length > 0 &&
      entries(
        'gone',
        trash.slice(0, TRASH_ROWS).map(one => ({
          key: `gone-${one.prompt.name}-${one.deletedAt}`,
          name: one.prompt.name,
          about: summary(one.prompt),
          mark: { sign: '●', color: NO_TAG },
          note: ago(one.deletedAt, now),
          acts: (
            <Button
              key={`restore:${one.prompt.name}:${one.deletedAt}`}
              label="Restore"
              onPress={async () => {
                await attempt($, from => restore(from, one.prompt.name, one.deletedAt))
                await focusOn($, 'back')
              }}
            />
          ),
        })),
      ),
    trash.length > 0 &&
      !at.isSure &&
      buttons(
        'empty-it',
        [
          trash.length > 1 && (
            <Button
              key="restore-all"
              label={`Restore all ${trash.length}`}
              onPress={async () => {
                await attempt($, from => restoreAll(from))
                await show($, { at: 'list' })
                await syncCommands($)
              }}
            />
          ),
          quiet('empty', 'Empty the trash', () => show($, { at: 'trash', isSure: true })),
        ],
        // Only a plain button has its words start further in than the text above it.
        trash.length > 1 ? undefined : 'left',
      ),
    trash.length > 0 &&
      at.isSure &&
      buttons('empty-it', [
        <Button
          key="empty-sure"
          label={`Delete ${count(trash.length, 'prompt')} for good`}
          onPress={async () => {
            await attempt($, from => emptyTrash(from, trash))
            await show($, { at: 'trash', isSure: false })
          }}
        />,
        quiet('empty-not', 'Keep them', () => show($, { at: 'trash', isSure: false })),
      ]),
  ]
}

async function transfer($: EngineInterface, run: 'in' | 'out', typed: string): Promise<void> {
  let note: string
  try {
    note = run === 'in' ? await bringIn($, typed) : await takeOut($, typed)
  } catch (error) {
    note = `That did not work: ${reason(error)}`
  }
  await show($, { at: 'transfer', form: formNumber(), note })
}

async function drawTransfer($: EngineInterface, e: Site, at: ViewAt<'transfer'>): Promise<RenderChildren> {
  const { Button, Input, Text, heading, caption, buttons, titled, halves, field, back, apart } = shapes($, e)

  return [
    titled('Import and export', back()),
    halves(
      'ways',
      [
        [
          heading('Bring prompts in'),
          field('From', label => (
            <Input
              key={`in:${at.form}`}
              label={label}
              placeholder="a file, a folder, or a backup pasted here"
              value=""
              submitLabel="import"
              onSubmit={typed => {
                if (typed.trim() !== '') {
                  void transfer($, 'in', typed)
                }
              }}
            />
          )),
          buttons('from', <Button key="commands" label="Import my Claude Code commands" onPress={() => transfer($, 'in', 'commands')} />),
        ],
        [
          heading('Take them along'),
          field('To', label => (
            <Input
              key={`out:${at.form}`}
              label={label}
              placeholder="a .json file, or a folder for Markdown"
              value=""
              submitLabel="export"
              onSubmit={typed => void transfer($, 'out', typed)}
            />
          )),
          buttons('to', [
            <Button key="backup" label="Save a backup" onPress={() => transfer($, 'out', '')} />,
            <Button
              key="copy-backup"
              label="Copy a backup"
              onPress={async on => {
                const text = toBackup(await getLibrary($), await $.clock.now())
                const { isCopied } = await $.ui.copy({ text, surface: on.surface })
                $.ui.toast(isCopied ? 'The backup is on the clipboard.' : 'Could not reach the clipboard.')
              }}
            />,
          ]),
        ],
      ],
      apart,
    ),
    at.note !== '' && <Text key="note">{at.note}</Text>,
    caption('A backup is saved in your home folder. Markdown files at .claude/prompts in a project show up here for everyone who works on it.'),
  ]
}

async function drawSettings($: EngineInterface, e: Site, at: ViewAt<'settings'>): Promise<RenderChildren> {
  const { Box, Button, Select, Text, caption, quiet, buttons, titled, group, back, apart, near, isWide, isTerminal } = shapes($, e)
  const now = await getPrefs($)
  const { prompts } = await getLibrary($)
  // A setting: its name, a line about it, and what sets it at the right.
  const setting = (key: string, name: string, about: string, control: RenderElement, isBelow = false) => (
    <Box flexDirection={isBelow ? 'column' : 'row'} alignItems={isBelow ? undefined : 'center'} justifyContent={isBelow ? undefined : 'space-between'} columnGap={2} rowGap={near} key={`set-${key}`}>
      <Box flexDirection="column" flexGrow={isBelow ? undefined : 1} flexShrink={isBelow ? undefined : 1} key="about">
        <Text>{name}</Text>
        {caption(about)}
      </Box>
      <Box flexShrink={0} key="control">
        {control}
      </Box>
    </Box>
  )
  const either = (key: string, isOn: boolean, onPress: () => unknown) => <Button key={key} label={isOn ? 'On' : 'Off'} onPress={() => void onPress()} />

  return [
    titled('Settings', back()),
    group(
      'settings',
      [
        setting(
          'commands',
          'Slash commands',
          'Use a prompt by its own name, such as /p-review',
          <Select
            key="commands"
            value={now.commands}
            options={[
              { value: 'all', label: 'every prompt' },
              { value: 'pinned', label: 'pinned prompts' },
              { value: 'off', label: 'no prompts' },
            ]}
            onSelect={async picked => {
              await savePrefs($, { commands: picked === 'pinned' || picked === 'off' ? picked : 'all' })
              await syncCommands($)
            }}
          />,
          // A menu is too wide to stand beside its name in a narrow pane.
          !isWide && !isTerminal,
        ),
        setting('bar', 'Pinned prompts in sight', 'As buttons above the message box', either('bar', now.hasBar, () => savePrefs($, { hasBar: !now.hasBar }))),
        setting('inline', 'Prompts inside a message', 'Type ;;name and the prompt takes its place', either('inline', now.hasInline, () => savePrefs($, { hasInline: !now.hasInline }))),
        at.isSure
          ? setting(
              'reset',
              'Start over with your prompts?',
              `${count(prompts.length, 'prompt')} will go to the trash for ${TRASH_DAYS} days`,
              buttons('reset-or-not', [quiet('reset-not', 'Keep them', () => show($, { at: 'settings' })), <Button key="reset-sure" label="Reset prompts" onPress={() => resetAll($)} />]),
              !isWide,
            )
          : setting('reset', 'Reset prompts', `Back to the ${STARTERS.length} to start with. Yours go to the trash`, <Button key="reset" label="Reset" onPress={() => show($, { at: 'settings', isSure: true })} />),
      ],
      apart,
    ),
    caption("Your prompts stay on this computer, as plain text in Claude Code's own folder."),
  ]
}

/** A name cut to the room there is for it. */
export const shorten = (name: string, most: number): string => (name.length > most ? `${name.slice(0, Math.max(0, most - 1))}…` : name)

export type Running = { name: string; run: string; short: string; isHeld: boolean; next: string; stop: () => Promise<void> }

/** The prompt that is repeating, how far it is, and what stops it. */
export async function running($: EngineInterface): Promise<Running | undefined> {
  const now = await getRepeat($)

  return now === null
    ? undefined
    : {
        name: now.name,
        run: now.most === ENDLESS ? `run ${now.runs}` : `run ${now.runs} of ${now.most}`,
        short: now.isHeld ? 'waits' : now.most === ENDLESS ? `run ${now.runs}` : `${now.runs}/${now.most}`,
        isHeld: now.isHeld === true,
        next: now.isHeld ? 'waits for your message' : now.isResting && now.doubt === undefined ? 'the next one goes soon' : '',
        stop: async () => $.ui.toast(await stopRepeat($)),
      }
}

/** That on a row of its own: on an open page, and where there is no line for it. */
export function drawRepeat($: EngineInterface, e: RenderInput<'AbovePrompt'>, { name, run, next, stop }: Running): RenderElement {
  const { Box, Text, Button } = $.ui.resolve(e)
  const far = [run, next].filter(Boolean).join(' · ')
  // Next to the words around it and the button.
  const room = e.props.bodyColumns - far.length - 36

  return (
    <Box flexDirection="row" alignItems="center" columnGap={1} width="100%" key="repeat">
      <Text color="suggestion">↻</Text>
      <Box flexGrow={1} flexShrink={1} width={10} key="about">
        <Text size="caption" dimColor wrap="truncate" tabular>
          {room < 6 ? `Repeating · ${far}` : `Repeating ${shorten(name, room)} · ${far}`}
        </Text>
      </Box>
      <Box flexShrink={0} key="stop">
        <Button key="repeat-stop" label="Stop repeating" onPress={stop} />
      </Box>
    </Box>
  )
}

/** The pinned prompts as a row of buttons, where that is turned on and there are any. */
export async function drawPinned($: EngineInterface, e: RenderInput<'AbovePrompt'>): Promise<RenderElement | undefined> {
  const { hasBar } = await getPrefs($)
  if (!hasBar) {
    return undefined
  }
  const { prompts } = await getLibrary($)
  const pinned = sorted(prompts, 'name').filter(one => one.isPinned)
  if (pinned.length === 0) {
    return undefined
  }
  const { Box, Button } = $.ui.resolve(e)
  const longest = Math.max(12, Math.floor(e.props.bodyColumns * 0.7))

  return (
    <Box flexDirection="row" columnGap={1} rowGap={e.surface === 'terminal' ? 0 : 1} flexWrap="wrap" paddingX={e.surface === 'desktop' ? 1 : 0} key="pinned">
      {pinned.slice(0, PINNED).map(one => (
        <Button key={`bar:${one.name}`} label={shorten(one.name, longest)} dimColor onPress={() => press($, 'own', one.name, { how: 'insert', isAsking: true })} />
      ))}
      {e.surface !== 'desktop' && <Button key="bar-more" label="Prompts…" dimColor onPress={() => openPrompts($)} />}
    </Box>
  )
}

/** Whether a prompt has a place for selected text, for the right-click menu. */
const takesSelection = (one: SavedPrompt): boolean => blanksOf(parse(one.text)).some(blank => blank.key === 'selection')

/** What the desktop app's right-click menu offers on a text; nothing where there is none. */
export async function drawMenu($: EngineInterface, e: RenderInput<'ContextMenu'>): Promise<RenderElement | undefined> {
  const text = e.props.selection?.text ?? (e.props.code?.isBlock ? e.props.code.text : '')
  if (text.trim() === '') {
    return undefined
  }
  const { Box, Button } = $.ui.resolve(e)
  const { prompts } = await getLibrary($)
  const fitting = sorted(prompts, 'most').filter(takesSelection).slice(0, 4)

  return (
    <Box flexDirection="column">
      <Button key="save-prompt" label="Save as prompt" onPress={() => openWith($, text)} />
      {fitting.map(one => (
        <Button key={`with:${one.name}`} label={`Use ${one.name} on this`} onPress={() => press($, 'own', one.name, { how: 'insert', values: { selection: text } })} />
      ))}
    </Box>
  )
}
