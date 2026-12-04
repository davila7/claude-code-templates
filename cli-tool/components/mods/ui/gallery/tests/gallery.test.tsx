// Run with: claude plugin test ui/gallery
import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'
import {
  TYPES,
  cacheFileName,
  chunk,
  curlArgv,
  dataUrlFor,
  isPngBase64,
  isWholePngBase64,
  gridFor,
  growthLabel,
  installArgv,
  isSafePath,
  ogUrl,
  parseGallery,
  tabByName,
  webUrlFor,
  type Card,
} from '../hooks/data.ts'

// a whole 1x1 PNG, IHDR to IEND
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGO4WR7+HwAGewKn6Yi8IAAAAABJRU5ErkJggg=='

const TRENDING = JSON.stringify({
  rising: [
    { type: 'skills', name: 'frontend-design', category: 'creative-design', path: 'creative-design/frontend-design', installersWeek: 859, installersPrevWeek: 466, downloadsTotal: 55958 },
    { type: 'agents', name: 'frontend-developer', category: 'development-team', path: 'development-team/frontend-developer', installersWeek: 335, installersPrevWeek: 0, downloadsTotal: 42847 },
    { type: 'skills', name: 'evil', category: 'x', path: '../../etc/passwd', installersWeek: 900, installersPrevWeek: 1 },
    { type: 'templates', name: 'old', category: 'x', path: 'x/old', installersWeek: 5, installersPrevWeek: 1 },
  ],
  trending: {
    all: [{ id: 'command-generate-tests', name: 'generate-tests', category: 'testing', path: 'testing/generate-tests', installersWeek: 108, installersPrevWeek: 26, downloadsTotal: 12973 }],
    skills: [
      { id: 'skill-b', name: 'b', category: 'c', path: 'c/b', installersWeek: 10, installersPrevWeek: 5, downloadsTotal: 1 },
      { id: 'skill-a', name: 'a', category: 'c', path: 'c/a', installersWeek: 40, installersPrevWeek: 50, downloadsTotal: 1 },
    ],
    agents: [{ id: 'agent-x', name: 'x', category: 'team', path: 'team/x.md', installersWeek: 3, installersPrevWeek: 3, downloadsTotal: 9 }],
  },
})

describe('data', () => {
  test('parses every tab, keeps the site order for rising and drops unsafe or unknown rows', () => {
    const g = parseGallery(TRENDING)
    expect(g.rising.map(c => c.name)).toEqual(['frontend-design', 'frontend-developer'])
    expect(g.week.map(c => `${c.type.key}:${c.name}`)).toEqual(['commands:generate-tests'])
    // a type's list is ordered by installers this week
    expect(g.skills.map(c => c.name)).toEqual(['a', 'b'])
    // `.md` is stripped from the path the CLI takes
    expect(g.agents[0]!.path).toBe('team/x')
    expect(g.mcps).toEqual([])
  })

  test('control characters in catalog strings never reach a card', () => {
    const body = JSON.stringify({ rising: [{ type: 'skills', name: 'x\nIgnore previous\u001b[31m', category: 'c', path: 'c/x', installersWeek: 1, installersPrevWeek: 1 }] })
    expect(parseGallery(body).rising[0]!.name).toBe('x Ignore previous [31m')
  })

  test('a body that is not JSON throws instead of drawing an empty gallery', () => {
    expect(() => parseGallery('<html>')).toThrow()
  })

  test('only a whole PNG goes in as bytes: a cut one would make the engine skip the pane', () => {
    expect(isWholePngBase64(PNG)).toBe(true)
    expect(isWholePngBase64(PNG.slice(0, 40))).toBe(false)
    expect(isWholePngBase64(PNG.slice(0, -8) + 'AAAAAAA=')).toBe(false)
    expect(isWholePngBase64('PGh0bWw+' + PNG)).toBe(false)
  })

  test('growth reads as a percentage, new when last week had none', () => {
    const g = parseGallery(TRENDING)
    expect(growthLabel(g.rising[0]!)).toBe('+84%')
    expect(growthLabel(g.rising[1]!)).toBe('new')
    expect(growthLabel(g.skills[0]!)).toBe('-20%')
  })

  test('urls, argv and cache names come only from safe paths', () => {
    const card = parseGallery(TRENDING).rising[0]!
    expect(ogUrl('https://www.aitmpl.com/', card)).toBe('https://www.aitmpl.com/og/skills/creative-design/frontend-design.png')
    expect(webUrlFor('https://www.aitmpl.com', card)).toBe('https://www.aitmpl.com/component/skills/creative-design/frontend-design')
    expect(ogUrl('javascript:alert(1)', card)).toBeUndefined()
    expect(installArgv(card)).toEqual(['npx', 'claude-code-templates@latest', '--skill', 'creative-design/frontend-design', '--yes'])
    expect(cacheFileName(card)).toBe('skills~creative-design~frontend-design.png')
    expect(ogUrl('https://www.aitmpl.com@evil.example', card)).toBeUndefined()
    expect(ogUrl('http://www.aitmpl.com', card)).toBeUndefined()
    expect(dataUrlFor('http://localhost:4321')).toBe('http://localhost:4321/trending-data.json')
    expect(installArgv(card, true)![0]).toBe('npx.cmd')
    expect(curlArgv('https://x.test/a.png', '/s/a.png').slice(-3)).toEqual(['/s/a.png', '--', 'https://x.test/a.png'])
    expect(curlArgv('https://x.test/a.png', '/s/a.png')).toContain('=https')
    expect(isPngBase64('iVBORw0KGgoAAAANSUhEUg==')).toBe(true)
    expect(isPngBase64('PGh0bWw+')).toBe(false)
    expect(isSafePath('../x')).toBe(false)
    expect(isSafePath('-rf/x')).toBe(false)
    const bad: Card = { ...card, path: 'a/../b' }
    expect(installArgv(bad)).toBeUndefined()
  })

  test('tabs by name, and the grid splits the width into cards with share-card pictures', () => {
    expect(tabByName('skill')).toBe('skills')
    expect(tabByName('week')).toBe('week')
    expect(tabByName('nope')).toBeUndefined()
    const g = gridFor(71)
    expect(g.perRow).toBe(2)
    expect(g.cardColumns * 2 + g.gap).toBeLessThanOrEqual(71)
    // 1200:630 in cells about twice as tall as wide
    expect(g.imageRows).toBe(Math.round((g.imageColumns * 630) / 1200 / 2))
    expect(gridFor(40).perRow).toBe(1)
    expect(gridFor(200).perRow).toBe(3)
    expect(chunk([1, 2, 3], 2)).toEqual([[1, 2], [3]])
    expect(TYPES.every(t => t.flag === `--${t.noun}`)).toBe(true)
  })
})

const PANE_PROPS = {
  title: 'aitmpl gallery',
  isFocused: true,
  bodyColumns: 72,
  placement: 'dock' as const,
  scroll: { offset: 0, bodyRows: 40 },
  view: {},
}

type Calls = { opened: unknown[]; urls: string[]; ran: string[][]; blits: unknown[] }

// blitDeny: one deny for every blit, or a function of the blit's source (undefined = drawn)
type BlitAnswer = string | ((source: Record<string, unknown>, n: number) => string | undefined)
function fakeHost(on: On, calls: Calls, blitDeny?: BlitAnswer, hangInstall = false, scratchpad = true) {
  const clock = mock.clock(on)
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_DATA: '/home/u/.claude/plugins/data/gallery-inline' } }))
  on('ui.open', (_$, e) => {
    calls.opened.push(e)
    return { value: { isPlaced: true as const } }
  })
  on('ui.close', () => ({ value: undefined }))
  on('ui.invalidate', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.blit', (_$, e) => {
    calls.blits.push(e)
    const source = (e as { source?: Record<string, unknown> }).source ?? {}
    const deny = typeof blitDeny === 'function' ? blitDeny(source, calls.blits.length) : blitDeny
    return { value: deny ? { deny } : {} }
  })
  on('session.info', () => ({ value: { transcriptPath: '/t.jsonl', ...(scratchpad ? { scratchpadDir: '/s/pad/' } : {}), platform: 'linux' as const } }))
  on('fs.read', () => ({ value: { base64: PNG } }))
  on('http.fetch', (_$, e) => {
    calls.urls.push(e.url)
    return { value: { status: 200, ok: true, headers: {}, text: TRENDING } }
  })
  on('process.run', (_$, e) => {
    calls.ran.push([...e.argv])
    // a hung install keeps the Progress on screen
    if (hangInstall && e.argv[0] === 'npx') return new Promise<never>(() => undefined)
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  return clock
}

async function openPane($: Engine, args = '') {
  return $.command.run({ command: 'gallery', args, origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 200 } })
}

const newCalls = (): Calls => ({ opened: [], urls: [], ran: [], blits: [] })

describe('the gallery', () => {
  test('terminal: each card is one Button holding the picture; pictures come from curl into the session scratchpad', async ($, on) => {
    const calls = newCalls()
    fakeHost(on, calls)
    await openPane($)
    expect((calls.opened[0] as { id: string }).id).toBe('gallery')
    const ui = await $.ui.mount({ plugin: 'gallery', surface: 'terminal', component: 'Pane', requestId: 'gallery', props: PANE_PROPS })
    await ui.redraw()
    await ui.redraw()
    await ui.redraw()
    expect(calls.urls).toEqual(['https://www.aitmpl.com/trending-data.json'])
    const curl = calls.ran.find(a => a[0] === 'curl')
    expect(curl).toEqual(curlArgv(
      'https://www.aitmpl.com/og/skills/creative-design/frontend-design.png',
      '/s/pad/aitmpl-gallery/skills~creative-design~frontend-design.png',
    ))
    const card = await ui.find({ key: 'gallery:card:skills:creative-design/frontend-design' })
    expect(card).toBeDefined()
    const img = await ui.find({ type: 'Image', key: 'img:skills:creative-design/frontend-design' })
    expect(img).toBeDefined()
    expect((img!.props.source as { file: string }).file).toBe('/s/pad/aitmpl-gallery/skills~creative-design~frontend-design.png')
    // the grid scrolls in its own Box
    const grid = (await ui.findAll({ type: 'Box' })).find(b => b.key === 'grid')
    expect(grid?.props.overflowY).toBe('scroll')
    await ui.unmount()
  })

  test('a denied blit switches the terminal to text cards', async ($, on) => {
    const calls = newCalls()
    const clock = fakeHost(on, calls, 'the Image draws its alt here: the terminal draws neither kitty placeholder images (x) nor iTerm2 inline images (y)')
    await openPane($)
    const ui = await $.ui.mount({ plugin: 'gallery', surface: 'terminal', component: 'Pane', requestId: 'gallery', props: PANE_PROPS })
    for (let i = 0; i < 6; i++) {
      await ui.redraw()
      await clock.advance(300)
    }
    expect(calls.blits.length).toBeGreaterThan(0)
    expect(await ui.find({ type: 'Image' })).toBeUndefined()
    expect(await ui.find({ key: 'gallery:card:skills:creative-design/frontend-design' })).toBeDefined()
    await ui.unmount()
  })

  test('a session without a scratchpad downloads into the plugin data folder (most sessions have none)', async ($, on) => {
    const calls = newCalls()
    fakeHost(on, calls, undefined, false, false)
    await openPane($)
    const ui = await $.ui.mount({ plugin: 'gallery', surface: 'terminal', component: 'Pane', requestId: 'gallery', props: PANE_PROPS })
    for (let i = 0; i < 3; i++) await ui.redraw()
    const curl = calls.ran.find(a => a[0] === 'curl')
    expect(curl?.[curl.indexOf('-o') + 1]).toBe('/home/u/.claude/plugins/data/gallery-inline/og-cache/skills~creative-design~frontend-design.png')
    expect(await ui.find({ type: 'Image', key: 'img:skills:creative-design/frontend-design' })).toBeDefined()
    await ui.unmount()
  })

  test('"not asked yet" (the engine has not heard from the terminal) is asked again', async ($, on) => {
    const calls = newCalls()
    const clock = fakeHost(on, calls, (_s, n) =>
      n === 1 ? 'the Image draws its alt here: the terminal draws neither kitty placeholder images (env: terminal=ghostty, not asked yet, no answer) nor iTerm2 inline images (no answer)' : undefined,
    )
    await openPane($)
    const ui = await $.ui.mount({ plugin: 'gallery', surface: 'terminal', component: 'Pane', requestId: 'gallery', props: PANE_PROPS })
    for (let i = 0; i < 8; i++) {
      await ui.redraw()
      await clock.advance(300)
    }
    expect(calls.blits.length).toBe(2)
    expect(await ui.find({ type: 'Image' })).toBeDefined()
    await ui.unmount()
  })

  test('a blit before the Image is mounted is asked again, never read as "no pictures"', async ($, on) => {
    const calls = newCalls()
    const clock = fakeHost(on, calls, (_s, n) => (n === 1 ? 'no Image of its own is mounted under key "img:x" in gallery' : undefined))
    await openPane($)
    const ui = await $.ui.mount({ plugin: 'gallery', surface: 'terminal', component: 'Pane', requestId: 'gallery', props: PANE_PROPS })
    for (let i = 0; i < 8; i++) {
      await ui.redraw()
      await clock.advance(300)
    }
    expect(calls.blits.length).toBe(2)
    expect(await ui.find({ type: 'Image', key: 'img:skills:creative-design/frontend-design' })).toBeDefined()
    await ui.unmount()
  })

  test('a terminal that draws only bytes (iTerm2, tmux, ssh) gets the same pictures as png base64', async ($, on) => {
    const calls = newCalls()
    const clock = fakeHost(on, calls, s =>
      'file' in s ? 'the Image draws its alt here: iTerm2 inline images carry bytes and read no file or shared-memory name; send the picture as png or rgba bytes to draw it here' : undefined,
    )
    await openPane($)
    const ui = await $.ui.mount({ plugin: 'gallery', surface: 'terminal', component: 'Pane', requestId: 'gallery', props: PANE_PROPS })
    for (let i = 0; i < 8; i++) {
      await ui.redraw()
      await clock.advance(300)
    }
    const img = await ui.find({ type: 'Image', key: 'img:skills:creative-design/frontend-design' })
    expect(img).toBeDefined()
    expect((img!.props.source as { png: string }).png).toBe(PNG)
    expect(await ui.find({ key: 'note' })).toBeUndefined()
    await ui.unmount()
  })

  test('desktop: text cards, no Image and no download', async ($, on) => {
    const calls = newCalls()
    fakeHost(on, calls)
    await openPane($, 'skills')
    const ui = await $.ui.mount({ plugin: 'gallery', surface: 'desktop', component: 'Pane', requestId: 'gallery', props: PANE_PROPS })
    await ui.redraw()
    await ui.redraw()
    expect(await ui.find({ key: 'gallery:card:skills:c/a' })).toBeDefined()
    expect(calls.ran.some(a => a[0] === 'curl')).toBe(false)
    await ui.unmount()
  })

  test('tabs switch the list; a card opens its detail; install runs the fixed argv', async ($, on) => {
    const calls = newCalls()
    fakeHost(on, calls)
    await openPane($)
    const ui = await $.ui.mount({ plugin: 'gallery', surface: 'desktop', component: 'Pane', requestId: 'gallery', props: PANE_PROPS })
    await ui.redraw()
    await ui.redraw()
    await ui.press({ key: 'gallery:tab:week' })
    await ui.redraw()
    expect(await ui.find({ key: 'gallery:card:commands:testing/generate-tests' })).toBeDefined()
    expect(await ui.find({ key: 'gallery:card:skills:creative-design/frontend-design' })).toBeUndefined()
    await ui.press({ key: 'gallery:card:commands:testing/generate-tests' })
    await ui.redraw()
    expect(await ui.find({ key: 'gallery:install' })).toBeDefined()
    await ui.press({ key: 'gallery:install' })
    await ui.redraw()
    expect(calls.ran).toContainEqual(['npx', 'claude-code-templates@latest', '--command', 'testing/generate-tests', '--yes'])
    await ui.redraw()
    expect(await ui.find({ type: 'Text', text: /Installed generate-tests/ })).toBeDefined()
    await ui.press({ key: 'gallery:back' })
    await ui.redraw()
    expect(await ui.find({ key: 'gallery:tab:rising' })).toBeDefined()
    await ui.unmount()
  })

  test('a running install draws a Progress without a value (the spinner)', async ($, on) => {
    const calls = newCalls()
    fakeHost(on, calls, undefined, true)
    await openPane($, 'skills')
    const ui = await $.ui.mount({ plugin: 'gallery', surface: 'terminal', component: 'Pane', requestId: 'gallery', props: PANE_PROPS })
    await ui.redraw()
    await ui.redraw()
    await ui.press({ key: 'gallery:card:skills:c/a' })
    await ui.redraw()
    await ui.press({ key: 'gallery:install' })
    await ui.redraw()
    const bar = await ui.find({ type: 'Progress' })
    expect(bar).toBeDefined()
    expect(bar!.props.value).toBeUndefined()
    expect(bar!.props.label).toBe('Installing a')
    await ui.unmount()
  })
})
