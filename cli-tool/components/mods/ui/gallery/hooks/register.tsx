/* @jsx h */
/**
 * gallery — Claude Mod
 *
 * `/gallery [rising | week | type | stop]` opens a side pane of picture cards for the aitmpl.com
 * catalog: the components rising this week, the week's most installed, and one tab per type.
 * Every card is one `Button` holding a `Box`: the component's share card (the 1200x630 PNG the site
 * renders for its page) as an `Image`, its name, type, unique installers this week and the
 * week-on-week change. Pressing a card anywhere opens its detail: a bigger picture, the install
 * command, install here (with a `Progress` spinner while the CLI runs), put the command in the
 * prompt, and open on aitmpl.com.
 *
 * The grid scrolls in its own `overflowY="scroll"` Box under a fixed header and tab row.
 *
 * Pictures: each share card is downloaded once per session with `curl` (https only, PNG checked) into
 * the session scratchpad (else the plugin's data folder) and drawn from that file (`{ file, format: 'png' }`), so no pixel crosses `$`.
 * Once the first picture is mounted, one `$.ui.blit` of the same source asks the terminal whether it
 * really drew it. kitty and Ghostty read the file. iTerm2 3.5+ (fullscreen), tmux and a terminal
 * on another machine draw only bytes: their deny says so, and the pane switches to `{ png }` base64
 * read from the same file, kept under the 2 MiB a tree may hold. Any other deny that says the Image
 * draws its alt switches to text cards. Claude Desktop and VS Code have no `Image` for mods and
 * always get text cards.
 *
 * Order: the site's own trending lists (`trending-data.json`), never anything paid.
 *
 * Needs Claude Code >= 2.1.337 (picture cards, `overflowY`, `Progress`). Typed against Anthropic's
 * declarations: https://github.com/anthropics/claude-code/tree/main/mods
 *
 * Options:
 *   siteUrl:  string   the site whose catalog is shown (default "https://www.aitmpl.com")
 *   columns:  number   width asked for the docked pane (default 72)
 *   pictures: boolean  download and draw share cards (default true); false keeps text cards
 */
import type { ImageSource, Register, RenderElement } from 'claude-code'
import {
  TABS,
  cacheFileName,
  cardKey,
  chunk,
  curlArgv,
  dataUrlFor,
  formatCount,
  gridFor,
  growth,
  growthLabel,
  installArgv,
  installCommandFor,
  isPngBase64,
  isWholePngBase64,
  nbsp,
  ogUrl,
  parseGallery,
  tabByName,
  truncate,
  webUrlFor,
  type Card,
  type Gallery,
  type Tab,
} from './data.ts'

const PANE = 'gallery'
// Anthropic's palette: ivory and warm grays on the terminal's own background, one orange accent.
const ACCENT = '#d97757'
const MUTED = '#87867f'
const LINE = '#3d3d3a'

type View = { kind: 'grid' } | { kind: 'detail'; card: Card }
type Install = { key: string; state: 'running' | 'ok' | 'failed'; text?: string }

let isOpen = false
let tab: Tab = 'rising'
let view: View = { kind: 'grid' }
let gallery: Gallery | undefined
let loadingData = false
let dataError: string | undefined
// `undefined` until the first blit answers: true draws pictures, false text cards
let picturesWork: boolean | undefined
let pictureNote: string | undefined
let probing = false
let probeTries = 0
// one picture check waits for its frame at a time, so repaints never queue several
let probeScheduled = false
const MAX_PROBES = 6
// how a picture reaches the terminal: a file it reads, or base64 bytes (iTerm2, tmux, ssh)
let pictureMode: 'file' | 'bytes' = 'file'
// card key -> the PNG as base64, read only in bytes mode
const pictureBytes = new Map<string, string>()
const readingBytes = new Set<string>()
// the most picture bytes one tree may hold is 2 MiB decoded; leave room for the detail picture
const BYTES_BUDGET = 1_900_000
let cacheDir: string | undefined
let isWindows = false
let platform: string | undefined
// card key -> absolute PNG path once downloaded; a failed download is not retried this session
const pictures = new Map<string, string>()
const fetching = new Set<string>()
// downloads wait here so a long list never starts more than MAX_DOWNLOADS curls at once
const queue: (() => void)[] = []
const MAX_DOWNLOADS = 4
const noPicture = new Set<string>()
const installed = new Set<string>()
let install: Install | undefined

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

export const register: Register = (on, options) => {
  const siteUrl = typeof options.siteUrl === 'string' && options.siteUrl ? options.siteUrl : 'https://www.aitmpl.com'
  const columns =
    typeof options.columns === 'number' && options.columns >= 40 && options.columns <= 160 ? Math.floor(options.columns) : 72
  const wantPictures = options.pictures !== false
  const dataUrl = dataUrlFor(siteUrl)

  on('session.start', async ($, e, next) => {
    const r = await next(e)
    await $.command
      .register({
        name: 'gallery',
        description: 'aitmpl.com components as picture cards in a side pane: rising, this week, by type (stop closes)',
        argumentHint: '[rising | week | type | stop]',
        immediate: true,
      })
      .catch(err => $.ui.log(`gallery: /gallery not registered: ${err}`))
    return r
  })

  on('command.run', { command: 'gallery' }, async ($, e) => {
    const arg = e.args.trim()
    if (/^(stop|close|quit)$/i.test(arg)) {
      await $.ui.close({ id: PANE }).catch(() => undefined)
      isOpen = false
      return { text: 'gallery closed' }
    }
    isOpen = true
    view = { kind: 'grid' }
    tab = tabByName(arg) ?? 'rising'
    if (dataError) {
      dataError = undefined
      gallery = undefined
    }
    if (!platform) {
      // the session's own scratchpad, never a shared temp folder another user could plant links in
      const info = await $.session.info().catch(() => undefined)
      platform = info?.platform ?? 'unknown'
      isWindows = platform === 'windows'
      if (info?.scratchpadDir) cacheDir = `${info.scratchpadDir.replace(/[\\/]+$/, '')}/aitmpl-gallery`
      // most sessions have no scratchpad: then this plugin's own data folder (per user, made by the call)
      if (!cacheDir) {
        const env = await $.process.hookEnv().catch(() => undefined)
        const data = env?.CLAUDE_PLUGIN_DATA
        if (data) cacheDir = `${data.replace(/[\\/]+$/, '')}/og-cache`
      }
      if (!cacheDir) $.ui.log('gallery: no scratchpad or plugin data folder, so text cards', { to: 'debug' })
    }
    await $.ui.open({ id: PANE, title: 'aitmpl gallery', focus: true, columns })
    $.ui.invalidate('ui.render')
    return {
      text: e.presentation.isFullscreen
        ? 'gallery open beside the transcript · arrows or Tab move, Enter opens a card · /gallery stop closes'
        : 'gallery open above the prompt; /tui fullscreen docks it beside the transcript · /gallery stop closes',
    }
  })

  on('ui.close', async ($, e, next) => {
    if (e.id !== PANE) return next(e)
    const r = await next(e)
    isOpen = false
    return r
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    if (e.surface === 'mobile') return next(e)
    const { Box, Text, Button, Progress } = $.ui.resolve(e)
    // `Image` is the terminal's alone
    const Image = e.surface === 'terminal' ? $.ui.resolve(e).Image : undefined
    const isTerminal = e.surface === 'terminal'
    const pad = (text: string) => nbsp(text, e.surface)
    const repaint = () => $.ui.invalidate('ui.render')
    const grid = gridFor(e.props.bodyColumns - 1)
    const { W } = grid
    const drawPictures = isTerminal && wantPictures && picturesWork !== false && cacheDir !== undefined

    // --- data: one file, fetched from the hook's own closure, cached for the session
    if (!gallery && !loadingData && !dataError && !dataUrl) dataError = 'siteUrl must be an https origin (http only for localhost)'
    if (!gallery && !loadingData && !dataError && dataUrl) {
      loadingData = true
      $.http
        .fetch(dataUrl)
        .then(res => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          gallery = parseGallery(res.text)
        })
        .catch(err => {
          dataError = `trending-data.json: ${message(err)}`
        })
        .finally(() => {
          loadingData = false
          repaint()
        })
    }

    // Is a drawn picture really a picture here? Asked once an Image is mounted (a blit of an unmounted
    // key is denied for that reason alone): the terminal swaps in the same source and answers.
    const loadBytes = (key: string) => {
      const path = pictures.get(key)
      if (!path || pictureBytes.has(key) || readingBytes.has(key)) return
      readingBytes.add(key)
      $.fs
        .read(path, { as: 'bytes' })
        .then(r => {
          if (isWholePngBase64(r.base64)) pictureBytes.set(key, r.base64)
          else noPicture.add(key)
        })
        .catch(err => {
          noPicture.add(key)
          $.ui.log(`gallery: could not read ${key}: ${message(err)}`)
        })
        .finally(() => {
          readingBytes.delete(key)
          repaint()
        })
    }
    const probe = (key: string, source: ImageSource) => {
      if (!isOpen || picturesWork !== undefined || probing || probeTries >= MAX_PROBES) return
      probing = true
      probeTries++
      $.ui
        .blit({ requestId: PANE, key, source })
        .then(r => {
          if (!r.deny) {
            picturesWork = true
            return
          }
          $.ui.log(`gallery: picture check: ${r.deny}`, { to: 'debug' })
          if (r.fix === 'tmux-passthrough') {
            picturesWork = false
            pictureNote = 'tmux holds pictures back: set allow-passthrough and focus-events on, then refresh'
          } else if (pictureMode === 'file' && /carry bytes|cannot read files/i.test(r.deny)) {
            // iTerm2, tmux or a terminal across ssh: the same pictures, sent as bytes
            pictureMode = 'bytes'
            probeTries = 0
            for (const k of pictures.keys()) loadBytes(k)
          } else if (/not asked yet/i.test(r.deny)) {
            // the engine asks the terminal what it draws only once an Image is up: its answer comes later
          } else if (/draws its alt/i.test(r.deny)) {
            picturesWork = false
            pictureNote = 'this terminal draws no pictures (kitty, Ghostty, iTerm2 3.5+ in /tui fullscreen do)'
          }
          // anything else (not mounted yet, another size, too many blits) is asked again at a later frame
        })
        .catch(() => undefined)
        .finally(() => {
          probing = false
          repaint()
        })
    }

    const fetchPicture = (card: Card) => {
      const key = cardKey(card)
      const url = ogUrl(siteUrl, card)
      if (!url || !cacheDir || pictures.has(key) || fetching.has(key) || noPicture.has(key)) return
      fetching.add(key)
      const path = `${cacheDir}/${cacheFileName(card)}`
      const start = () =>
        $.process
          .run(curlArgv(url, path), { timeoutMs: 20_000 })
          .then(async res => {
            if (res.exitCode !== 0) throw new Error(`curl exited ${res.exitCode}`)
            // only a real PNG reaches the terminal: a server that answered HTML is dropped here
            const head = await $.fs.read(path, { as: 'bytes', length: 16 })
            if (!isPngBase64(head.base64)) throw new Error('not a PNG')
            pictures.set(key, path)
            if (pictureMode === 'bytes') loadBytes(key)
          })
          .catch(err => {
            noPicture.add(key)
            $.ui.log(`gallery: no picture for ${key}: ${message(err)}`)
          })
          .finally(() => {
            fetching.delete(key)
            queue.shift()?.()
            repaint()
          })
      if (fetching.size <= MAX_DOWNLOADS) void start()
      else queue.push(() => void start())
    }

    // --- actions
    const runInstall = (card: Card) => {
      if (install?.state === 'running') return
      const argv = installArgv(card, isWindows)
      if (!argv) return
      const key = cardKey(card)
      install = { key, state: 'running' }
      repaint()
      $.process
        .run(argv, { timeoutMs: 180_000 })
        .then(res => {
          if (res.exitCode === 0) {
            installed.add(key)
            install = { key, state: 'ok', text: `Installed ${card.name} into this project` }
            $.ui.toast(`gallery: installed ${card.name}`)
          } else {
            const tail = (res.stderr || res.stdout).trim().split('\n').pop() ?? ''
            install = { key, state: 'failed', text: `Install failed (exit ${res.exitCode}) ${tail}` }
          }
        })
        .catch(err => {
          install = { key, state: 'failed', text: `Install failed: ${message(err)}` }
        })
        .finally(repaint)
    }
    const toPrompt = (card: Card) => {
      $.prompt
        .fill({ text: `Install the ${card.type.noun} ${card.path} from aitmpl.com by running: ${installCommandFor(card)}` })
        .catch(err => $.ui.log(`gallery: prompt.fill failed: ${message(err)}`))
    }
    // the platform's opener, an argv without a shell; the URL was validated. explorer.exe answers 1
    // even when it opened the page, so its exit code is not read.
    const openUrl = (url: string) => {
      const argv = isWindows ? ['explorer.exe', url] : platform === 'macos' ? ['open', url] : ['xdg-open', url]
      $.process
        .run(argv, { timeoutMs: 10_000 })
        .then(r => {
          if (!isWindows && r.exitCode !== 0) throw new Error(`${argv[0]} exited ${r.exitCode}`)
        })
        .catch(err => $.ui.log(`gallery: could not open ${url}: ${message(err)}`))
    }
    const setTab = (to: Tab) => {
      tab = to
      view = { kind: 'grid' }
      repaint()
    }

    // --- pieces
    // the first Image of this frame is the one the picture check blits, after the frame is drawn
    let firstImage: { key: string; source: ImageSource } | undefined
    let bytesLeft = BYTES_BUDGET
    const sourceFor = (card: Card): ImageSource | undefined => {
      const id = cardKey(card)
      const path = pictures.get(id)
      if (!path) return undefined
      if (pictureMode === 'file') return { file: path, format: 'png' }
      const png = pictureBytes.get(id)
      if (!png) {
        loadBytes(id)
        return undefined
      }
      const size = Math.ceil((png.length * 3) / 4)
      if (size > bytesLeft) return undefined
      bytesLeft -= size
      return { png }
    }
    const picture = (card: Card, cols: number, rows: number, key: string) => {
      const source = Image ? sourceFor(card) : undefined
      if (source && Image) {
        firstImage ??= { key, source }
        return <Image key={key} source={source} columns={cols} rows={rows} alt={`${card.name} share card`} />
      }
      // the picture's box while it downloads (or when it has none): the same size, so nothing jumps
      return (
        <Box key={key} width={cols} height={rows} backgroundColor="#1c1b19" justifyContent="center" alignItems="center">
          <Text color={MUTED}>{noPicture.has(cardKey(card)) || pictures.has(cardKey(card)) ? card.name : 'loading…'}</Text>
        </Box>
      )
    }
    const stats = (card: Card, width: number) => (
      <Box key="stats" flexDirection="row" width={width}>
        <Box key="n" flexGrow={1} flexShrink={1}>
          <Text color={MUTED} wrap="truncate-end">
            {`${formatCount(card.installersWeek)} installers`}
            {growth(card) ? <Text color={ACCENT}>{` · ${growthLabel(card)}`}</Text> : null}
          </Text>
        </Box>
        <Box key="state" flexShrink={0}>
          {installed.has(cardKey(card)) ? <Text color={ACCENT}>{'✓'}</Text> : <Text color={MUTED}>{pad('open ⏎')}</Text>}
        </Box>
      </Box>
    )
    const header = (
      <Box key="header" flexDirection="row" width={W}>
        <Box key="title" flexGrow={1} flexShrink={1}>
          <Text bold wrap="truncate-end">{'aitmpl gallery'}</Text>
        </Box>
        <Box key="tools" flexShrink={0} flexDirection="row" columnGap={1}>
          <Button key="gallery:refresh" label="refresh" hotkey="r" dimColor onPress={() => {
            gallery = undefined
            dataError = undefined
            noPicture.clear()
            if (picturesWork === false) {
              picturesWork = undefined
              pictureNote = undefined
              pictureMode = 'file'
            }
            probeTries = 0
            repaint()
          }} />
          <Button key="gallery:close" label="close" dimColor onPress={() => void $.ui.close({ id: PANE })} />
        </Box>
      </Box>
    )

    // ask the terminal about the first mounted picture once this frame is on screen
    const checkAfterFrame = () => {
      const first = firstImage
      if (!first || picturesWork !== undefined || probing || probeScheduled || probeTries >= MAX_PROBES) return
      probeScheduled = true
      $.clock.after(250, () => {
        probeScheduled = false
        probe(first.key, first.source)
      })
    }

    // ------------------------------------------------------------- detail
    if (view.kind === 'detail') {
      const { card } = view
      const url = webUrlFor(siteUrl, card)
      const big = gridFor(e.props.bodyColumns - 1, W, 1)
      const mine = install?.key === cardKey(card) ? install : undefined
      if (drawPictures) fetchPicture(card)
      const pic = drawPictures ? picture(card, big.W, big.imageRows + 2, `img:${cardKey(card)}`) : null
      checkAfterFrame()
      return (
        <Box flexDirection="column" width={W}>
          {header}
          <Box key="back" marginTop={1}>
            <Button key="gallery:back" label="← back" hotkey="b" dimColor onPress={() => {
              view = { kind: 'grid' }
              repaint()
            }} />
          </Box>
          {drawPictures ? (
            <Box key="pic" marginTop={1}>
              {pic}
            </Box>
          ) : null}
          <Box key="name" marginTop={1} flexDirection="row" width={W}>
            <Box key="n" flexGrow={1} flexShrink={1}>
              <Text bold wrap="truncate-end">{card.name}</Text>
            </Box>
            <Text color={MUTED}>{card.type.noun}</Text>
          </Box>
          <Text color={MUTED} wrap="truncate-end">{truncate(card.category, W)}</Text>
          <Box key="facts" width={W}>
            <Text color={MUTED} wrap="wrap">
              {`${formatCount(card.installersWeek)} installers this week`}
              {growth(card) ? <Text color={ACCENT}>{` (${growthLabel(card)})`}</Text> : null}
              {` · ${formatCount(card.downloadsTotal)} downloads`}
            </Text>
          </Box>
          <Box key="cmd" marginTop={1} flexDirection="row" columnGap={1} width={W}>
            <Text color={MUTED}>{'$'}</Text>
            <Box key="t" flexGrow={1} flexShrink={1}>
              <Text wrap="wrap">{installCommandFor(card)}</Text>
            </Box>
          </Box>
          <Box key="actions" marginTop={1} flexDirection="row" flexWrap="wrap" columnGap={2}>
            <Button key="gallery:install" variant="primary" hotkey="i" label={installed.has(cardKey(card)) ? 'Reinstall here' : 'Install here'} onPress={() => runInstall(card)} />
            <Button key="gallery:prompt" hotkey="c" label="Put in prompt" onPress={() => toPrompt(card)} />
            {url ? <Button key="gallery:open" hotkey="o" label="aitmpl.com ↗" onPress={() => openUrl(url)} /> : null}
          </Box>
          {mine?.state === 'running' ? (
            <Box key="progress" marginTop={1} width={W}>
              <Progress label={`Installing ${card.name}`} color={ACCENT} />
            </Box>
          ) : mine ? (
            <Box key="result" marginTop={1} width={W}>
              <Text color={mine.state === 'ok' ? ACCENT : 'red'} wrap="wrap">{`${mine.state === 'ok' ? '✓ ' : ''}${mine.text ?? ''}`}</Text>
            </Box>
          ) : null}
        </Box>
      )
    }

    // ------------------------------------------------------------- grid
    const cards = gallery?.[tab] ?? []
    const open = (card: Card) => () => {
      view = { kind: 'detail', card }
      repaint()
    }
    // a picture card: one Button, the picture and two lines under it, pressed anywhere
    const pictureCard = (card: Card) => {
      const key = cardKey(card)
      fetchPicture(card)
      return (
        <Button key={`gallery:card:${key}`} onPress={open(card)}>
          <Box flexDirection="column" width={grid.cardColumns} borderStyle="round" borderColor={LINE} paddingX={1}>
            {picture(card, grid.imageColumns, grid.imageRows, `img:${key}`)}
            <Box key="title" flexDirection="row" width={grid.imageColumns}>
              <Box key="n" flexGrow={1} flexShrink={1}>
                <Text bold wrap="truncate-end">{card.name}</Text>
              </Box>
              <Text color={MUTED}>{card.type.noun}</Text>
            </Box>
            {stats(card, grid.imageColumns)}
          </Box>
        </Button>
      )
    }
    // a text card: the same Button, the category in place of the picture
    const textCard = (card: Card) => {
      const key = cardKey(card)
      return (
        <Button key={`gallery:card:${key}`} onPress={open(card)}>
          <Box flexDirection="column" width={grid.cardColumns} borderStyle="round" borderColor={LINE} paddingX={1}>
            <Box key="title" flexDirection="row" width={grid.imageColumns}>
              <Box key="n" flexGrow={1} flexShrink={1}>
                <Text bold wrap="truncate-end">{card.name}</Text>
              </Box>
              <Text color={MUTED}>{card.type.noun}</Text>
            </Box>
            <Text color={MUTED} wrap="truncate-end">{truncate(card.category || ' ', grid.imageColumns)}</Text>
            {stats(card, grid.imageColumns)}
          </Box>
        </Button>
      )
    }

    const tabs = (
      <Box key="tabs" flexDirection="row" flexWrap="wrap" columnGap={2} width={W} marginTop={1}>
        {TABS.map(t => (
          <Button key={`gallery:tab:${t.id}`} plain dimColor={tab !== t.id} label={pad(tab === t.id ? `▸ ${t.label}` : t.label)} onPress={() => setTab(t.id)} />
        ))}
      </Box>
    )
    const status: RenderElement | null = dataError ? (
      <Text key="err" color="red" wrap="wrap">{`⚠ ${dataError} · refresh retries`}</Text>
    ) : !gallery ? (
      <Text key="loading" color={MUTED}>{'loading…'}</Text>
    ) : cards.length === 0 ? (
      <Text key="none" color={MUTED}>{'Nothing in this list this week'}</Text>
    ) : null
    const rows = chunk(cards, grid.perRow).map((row, i) => (
      <Box key={`row:${i}`} flexDirection="row" columnGap={grid.gap} width={W}>
        {row.map(card => (drawPictures ? pictureCard(card) : textCard(card)))}
      </Box>
    ))
    // header (1) + tabs (1 to 2) + margins (2) + the note line
    const fixedRows = 5 + (pictureNote ? 1 : 0)
    const gridRows = Math.max(6, e.props.scroll.bodyRows - fixedRows)
    checkAfterFrame()

    return (
      <Box flexDirection="column" width={W}>
        {header}
        {tabs}
        {pictureNote && isTerminal ? <Text key="note" color={MUTED} wrap="truncate-end">{truncate(pictureNote, W)}</Text> : null}
        <Box key="grid" marginTop={1} flexDirection="column" rowGap={1} width={W} height={gridRows} overflowY="scroll">
          {status ? [status] : rows}
        </Box>
      </Box>
    )
  })
}
