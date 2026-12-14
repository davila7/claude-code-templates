/**
 * console-viewer — Claude Mod
 *
 * A side pane with what your Claude Console holds, read through Anthropic's
 * CLI, `ant`: agents, sessions, deployments, environments, memory stores and
 * credential vaults, then files and skills. The sidebar follows the Console's
 * own sections; pick one and the pane lists its items, newest first, each one
 * opening to its details.
 *
 *   `/console` opens it (or reads the Console again) · `/console close` closes it
 *
 * Without `ant` on PATH the pane says how to install it; signed out, it says
 * how to sign in (`ant auth login`). It only reads: every call is a `list`.
 *
 * Needs Claude Code >= 2.1.287 and `ant` (github.com/anthropics/anthropic-cli).
 *
 * Options (pluginConfigs["console-viewer@skills-dir"].options):
 *   columns: number   width asked for the docked pane (default 110)
 */
import type { Register, RenderChildren, RenderSurface } from 'claude-code'
import { MAX_ITEMS, SECTIONS, antVersion, cell, classify, countLabel, fit, isAnthropicAnt, listArgv, parseJsonl, profileName, reason } from './console.ts'
import type { Failure, Row, SectionId } from './console.ts'

const PANE = 'console-viewer'
const COMMAND = 'console'
const INSTALL = 'brew install anthropics/tap/ant'
const INSTALL_GO = 'go install github.com/anthropics/anthropic-cli/cmd/ant@latest'
const DOCS = 'https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart'

// Anthropic's palette: ivory text, warm grays, one orange accent
const ORANGE = '#d97757'
const IVORY = '#faf9f5'
const GRAY = '#b0aea5'
const DIM = '#87867f'
const LINE = '#5e5d59'
const ROW_BG = '#3d3d3a'

type State = 'idle' | 'loading' | 'no-ant' | 'signed-out' | 'ready'

type Result = { rows: Row[]; failure?: Failure; message?: string }

let state: State = 'idle'
let selected: SectionId = 'agents'
let isOpen = false
let results: Partial<Record<SectionId, Result>> = {}
let header = { ant: '', profile: '', readAt: 0 }
let notFound = ''
/** Each read gets a number; a slower, older read never overwrites a newer one. */
let readSeq = 0
/** Rows opened to show their details, by `section:id`. */
const openRows = new Set<string>()

/** Items read in all sections, `522+` when any section hit the cap. */
function totalLabel(): string {
  const counts = Object.values(results).map(r => r?.rows.length ?? 0)
  return `${counts.reduce((n, k) => n + k, 0)}${counts.some(k => k >= MAX_ITEMS) ? '+' : ''}`
}

export const register: Register = (on, options) => {
  const columns = paneColumns(options.columns)

  on('session.start', async ($, e, next) => {
    const r = await next(e)
    await $.command
      .register({
        name: COMMAND,
        description: 'What your Claude Console holds (agents, sessions, deployments, environments, memory, vaults, files, skills), read with ant (close|refresh)',
        argumentHint: '[close|refresh]',
        immediate: true,
      })
      .catch(err => $.ui.log(`console-viewer: /${COMMAND} not registered: ${err}`))
    return r
  })

  on('command.run', { command: COMMAND }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg === 'close') {
      await $.ui.close({ id: PANE }).catch(() => undefined)
      isOpen = false
      return { text: 'console-viewer closed' }
    }
    const isRefresh = arg === 'refresh'
    if (!isRefresh || !isOpen) {
      try {
        await $.ui.open({ id: PANE, title: 'console', focus: true, columns })
      } catch (err) {
        isOpen = false
        return { text: `console-viewer: pane not opened: ${err}` }
      }
      isOpen = true
    }
    const seq = ++readSeq
    state = 'loading'
    $.ui.invalidate('ui.render')

    // `ant` is also Apache Ant's name: --version tells them apart
    const run = (argv: string[], timeoutMs = 30000) =>
      $.process.run(argv, { timeoutMs }).then(
        r => ({ ok: r.exitCode === 0, out: `${r.stdout}\n${r.stderr}`, stdout: r.stdout }),
        err => ({ ok: false, out: `${err}`, stdout: '', missing: true }),
      )
    const version = await run(['ant', '--version'], 10000)
    if (seq !== readSeq) return {}
    if (!version.ok || !isAnthropicAnt(version.out)) {
      state = 'no-ant'
      notFound = version.ok ? 'the `ant` on PATH is Apache Ant' : '`ant` is not on PATH'
      $.ui.invalidate('ui.render')
      return { text: `console-viewer: ${notFound}. Install it with: ${INSTALL}` }
    }
    const status = await run(['ant', 'auth', 'status'], 10000)
    if (seq !== readSeq) return {}
    header = { ant: antVersion(version.out), profile: profileName(status.out), readAt: Date.now() }

    const lists = await Promise.all(SECTIONS.map(s => run(listArgv(s), 60000)))
    if (seq !== readSeq) return {}
    const now = Date.now()
    const next: typeof results = {}
    SECTIONS.forEach((s, i) => {
      const r = lists[i]!
      if (r.ok) {
        next[s.id] = { rows: parseJsonl(r.stdout).map(o => s.toRow(o, now)) }
      } else {
        next[s.id] = { rows: [], failure: classify(r.out), message: reason(r.out) }
      }
    })
    results = next
    const failures = Object.values(results).map(r => r?.failure)
    state = failures.every(f => f === 'signed-out') ? 'signed-out' : 'ready'
    $.ui.invalidate('ui.render')
    if (state === 'signed-out') return { text: 'console-viewer: not signed in to Claude Console. Run `! ant auth login`, then /console' }
    if (isRefresh) return {}
    const total = totalLabel()
    const hint = e.presentation.isFullscreen
      ? 'click a section, or focus the pane (ctrl+x tab) and press 1-8'
      : 'drawn above the prompt; /tui fullscreen docks it beside the transcript'
    return { text: `${total} items across ${SECTIONS.length} sections · ${hint} · /${COMMAND} close` }
  })

  on('ui.close', async ($, e, next) => {
    if (e.id !== PANE) return next(e)
    const r = await next(e)
    isOpen = false
    return r
  })

  on('ui.press', async ($, e, next) => {
    if (e.plugin !== $.plugin.name || e.requestId !== PANE) return next(e)
    const r = await next(e)
    const key = e.element
    if (key === 'close') {
      await $.ui.close({ id: PANE }).catch(() => undefined)
      return r
    }
    if (key === 'refresh') {
      await $.command.run({ command: COMMAND, args: 'refresh' }).catch(() => undefined)
      return r
    }
    if (key.startsWith('nav:')) selected = key.slice(4) as SectionId
    else if (key.startsWith('row:')) {
      const id = key.slice(4)
      openRows.has(id) ? openRows.delete(id) : openRows.add(id)
    }
    $.ui.invalidate('ui.render')
    return r
  })

  on('ui.render', { component: 'Pane' }, async ($, e, next) => {
    if (e.requestId !== PANE) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    const width = Math.max(40, e.props.bodyColumns - 1)
    const sp = spacer(e.surface)
    const noop = () => {}
    const isWide = width >= 72
    const navW = isWide ? 27 : width
    const mainW = isWide ? width - navW - 2 : width

    const total = totalLabel()
    const facts =
      state === 'ready'
        ? [header.ant && `ant ${header.ant}`, header.profile && `profile ${header.profile}`, `${total} items`, `read ${clock(header.readAt)}`]
        : state === 'loading'
          ? ['reading with ant…']
          : state === 'no-ant'
            ? ['ant not found']
            : state === 'signed-out'
              ? [header.ant && `ant ${header.ant}`, 'signed out']
              : []
    const top = (
      <Box key="top" flexDirection="column" borderStyle="round" borderColor={LINE} paddingX={1} marginBottom={1}>
        <Text key="t">
          <Text color={ORANGE} bold>{'✻ '}</Text>
          <Text bold color={IVORY}>{'Claude Console'}</Text>
        </Text>
        <Text key="s" color={DIM} wrap="truncate-end">
          {sp(fit(facts.filter(Boolean).join(' · ') || ' ', width - 4))}
        </Text>
      </Box>
    )

    const toolbar = (buttons: [string, string][]) => (
      <Box key="foot" marginTop={1} flexDirection="column">
        <Box key="toolbar" flexDirection="row" columnGap={1}>
          {buttons.map(([k, label]) => (
            <Button key={k} label={label} hotkey={k === 'refresh' ? 'r' : undefined} onPress={noop} />
          ))}
        </Box>
      </Box>
    )

    // a full-width card for the two states that block the listing
    const notice = (title: string, lines: RenderChildren[]) => (
      <Box flexDirection="column">
        {top}
        <Box key="card" flexDirection="column" borderStyle="round" borderColor={ORANGE} paddingX={2} paddingY={1}>
          <Text key="h" color={ORANGE} bold>{sp(title)}</Text>
          <Box key="g" height={1} />
          {lines}
        </Box>
        {toolbar([
          ['refresh', 'check again'],
          ['close', 'close'],
        ])}
      </Box>
    )
    const cmdLine = (key: string, cmd: string) => (
      <Box key={key} flexDirection="row" backgroundColor={ROW_BG} paddingX={1} marginBottom={1}>
        <Text key="p" color={DIM} backgroundColor={ROW_BG}>{'$ '}</Text>
        <Text key="c" color={IVORY} backgroundColor={ROW_BG}>{sp(fit(cmd, width - 12))}</Text>
      </Box>
    )

    if (state === 'no-ant') {
      return notice('ant is not installed', [
        <Text key="a" color={IVORY} wrap="wrap">{sp(`This pane reads your Console through Anthropic's CLI, ant, and ${notFound}.`)}</Text>,
        <Box key="b" height={1} />,
        <Text key="c" color={DIM}>{sp('Install it with Homebrew:')}</Text>,
        cmdLine('d', INSTALL),
        <Text key="e" color={DIM}>{sp('or with Go:')}</Text>,
        cmdLine('f', INSTALL_GO),
        <Text key="g" color={DIM}>{sp('Then sign in with ant auth login and press check again.')}</Text>,
        <Text key="h" color={LINE}>{sp(fit(DOCS, width - 8))}</Text>,
      ])
    }

    if (state === 'signed-out') {
      const why = results.agents?.message
      return notice('Sign in to Claude Console', [
        <Text key="a" color={IVORY} wrap="wrap">{sp('ant is installed but not signed in, so the Console cannot be read.')}</Text>,
        <Box key="b" height={1} />,
        <Text key="c" color={DIM}>{sp('Sign in from the prompt (it opens your browser):')}</Text>,
        cmdLine('d', '! ant auth login'),
        <Text key="e" color={DIM}>{sp('then press check again.')}</Text>,
        why ? <Text key="f" color={LINE} wrap="truncate-end">{sp(fit(`ant: ${why}`, width - 8))}</Text> : null,
      ])
    }

    if (state === 'idle' || (state === 'loading' && !Object.keys(results).length)) {
      return (
        <Box flexDirection="column">
          {top}
          <Text color={DIM}>{sp(state === 'idle' ? 'Nothing read yet: run /console.' : 'Reading your Console with ant…')}</Text>
        </Box>
      )
    }

    const navRow = (i: number) => {
      const s = SECTIONS[i]!
      const r = results[s.id]
      const isSel = s.id === selected
      const count = r?.failure ? '!' : r ? countLabel(r.rows.length) : '·'
      return (
        <Box key={`n${s.id}`} flexDirection="row" width={navW}>
          <Text key="bar" color={ORANGE}>{sp(isSel ? '▌' : ' ')}</Text>
          <Button key={`nav:${s.id}`} plain hotkey={`${i + 1}`} dimColor={!isSel} label={sp(cell(s.title, navW - 8))} onPress={noop} />
          <Text key="c" color={r?.failure ? ORANGE : isSel ? IVORY : DIM}>{sp(cell(count, 4, 'right'))}</Text>
        </Box>
      )
    }
    const groupRows = (group: string) => [
      <Text key={`g${group}`} color={DIM}>{sp(cell(` ${group.toUpperCase()}`, navW))}</Text>,
      ...SECTIONS.map((s, i) => (s.group === group ? navRow(i) : null)).filter(Boolean),
    ]
    const nav = isWide ? (
      <Box key="nav" flexDirection="column" width={navW} flexShrink={0}>
        {groupRows('Agents')}
        <Box key="gap" height={1} />
        {groupRows('Resources')}
      </Box>
    ) : (
      <Box key="nav" flexDirection="row" flexWrap="wrap" columnGap={2} marginBottom={1}>
        {SECTIONS.map((s, i) => (
          <Button key={`nav:${s.id}`} plain hotkey={`${i + 1}`} dimColor={s.id !== selected} label={sp(`${s.title} ${results[s.id] ? countLabel(results[s.id]!.rows.length) : ''}`)} onPress={noop} />
        ))}
      </Box>
    )

    const section = SECTIONS.find(s => s.id === selected)!
    const result = results[section.id]
    const rows = result?.rows ?? []
    const hasStatus = rows.some(r => r.status)
    const statusW = hasStatus ? 13 : 0
    const whenW = 5
    const longest = Math.max(4, ...rows.map(r => Array.from(r.name).length))
    const nameW = Math.max(12, Math.min(longest, Math.floor((mainW - statusW - whenW - 6) * 0.45)))
    const detailW = Math.max(0, mainW - nameW - statusW - whenW - (hasStatus ? 6 : 5))
    const statusColor = (s?: string) =>
      s === 'running' || s === 'active' || s === 'rescheduling' ? ORANGE : s === 'terminated' ? LINE : GRAY

    const rowView = (r: Row, n: number) => {
      const id = `${section.id}:${r.id}`
      const isOpenRow = openRows.has(id)
      const head = (
        <Box key="h" flexDirection="row" width={mainW} backgroundColor={isOpenRow ? ROW_BG : undefined}>
          <Button key={`row:${id}`} plain label={sp(`${isOpenRow ? '▾' : '▸'} ${cell(r.name, nameW)}`)} onPress={noop} />
          {hasStatus ? (
            <Text key="s" color={statusColor(r.status)} backgroundColor={isOpenRow ? ROW_BG : undefined}>
              {sp(' ' + cell(r.status ? `● ${r.status}` : '', statusW))}
            </Text>
          ) : null}
          <Text key="d" color={DIM} backgroundColor={isOpenRow ? ROW_BG : undefined}>{sp(' ' + cell(r.detail, detailW))}</Text>
          <Text key="w" color={DIM} backgroundColor={isOpenRow ? ROW_BG : undefined}>{sp(cell(r.when, whenW, 'right'))}</Text>
        </Box>
      )
      if (!isOpenRow) return <Box key={`r${n}`}>{head}</Box>
      const labelW = Math.max(...r.leaves.map(l => l.label.length)) + 1
      return (
        <Box key={`r${n}`} flexDirection="column" marginBottom={1}>
          {head}
          {r.leaves.map((l, li) => (
            <Text key={`l${li}`} wrap="truncate-end">
              <Text color={LINE}>{sp(`  ${li === r.leaves.length - 1 ? '└─' : '├─'} `)}</Text>
              <Text color={GRAY}>{sp(cell(l.label, labelW))}</Text>
              <Text color={IVORY}>{sp(fit(l.value, Math.max(4, mainW - labelW - 6)))}</Text>
            </Text>
          ))}
        </Box>
      )
    }

    const running = rows.filter(r => r.status === 'running' || r.status === 'active').length
    const summary = result?.failure
      ? 'not readable'
      : [`${countLabel(rows.length)} ${section.noun}`, running ? `${running} ${section.id === 'sessions' ? 'running' : 'active'}` : '']
          .filter(Boolean)
          .join(' · ')

    let body: RenderChildren
    if (result?.failure) {
      const why =
        result.failure === 'forbidden'
          ? 'This credential cannot read this section (403).'
          : result.failure === 'signed-out'
            ? 'Signed out for this section: run ! ant auth login.'
            : 'ant could not list it.'
      body = (
        <Box key="err" flexDirection="column">
          <Text key="a" color={ORANGE}>{sp(why)}</Text>
          <Text key="b" color={LINE} wrap="wrap">{sp(result.message ?? '')}</Text>
        </Box>
      )
    } else if (!rows.length) {
      body = <Text key="empty" color={DIM}>{sp(`No ${section.noun} in this workspace yet.`)}</Text>
    } else {
      body = (
        <Box key="list" flexDirection="column">
          <Text key="cols" color={LINE}>
            {sp(`  ${cell('NAME', nameW)} ${hasStatus ? cell(section.id === 'skills' ? 'SOURCE' : 'STATUS', statusW) + ' ' : ''}${cell('DETAIL', detailW)}${cell('AGE', whenW, 'right')}`)}
          </Text>
          {rows.map(rowView)}
        </Box>
      )
    }

    const main = (
      <Box key="main" flexDirection="column" width={mainW} flexShrink={0}>
        <Text key="title">
          <Text color={ORANGE} bold>{sp(section.title)}</Text>
          <Text color={DIM}>{sp(fit(`   ${summary}`, Math.max(1, mainW - section.title.length)))}</Text>
        </Text>
        <Box key="gap" height={1} />
        {body}
      </Box>
    )

    return (
      <Box flexDirection="column">
        {top}
        {isWide ? (
          <Box key="cols" flexDirection="row" columnGap={2}>
            {nav}
            {main}
          </Box>
        ) : (
          <Box key="cols" flexDirection="column">
            {nav}
            {main}
          </Box>
        )}
        {toolbar([
          ['refresh', 'refresh'],
          ['close', 'close'],
        ])}
        <Text key="hint" color={DIM}>{sp(fit('1-8 or click a section · click a row (▸) for its details · r reads again', width))}</Text>
      </Box>
    )
  })
}

function clock(t: number): string {
  if (!t) return ''
  const d = new Date(t)
  return `${`${d.getHours()}`.padStart(2, '0')}:${`${d.getMinutes()}`.padStart(2, '0')}`
}

function paneColumns(v: unknown): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : 110
  return Math.min(140, Math.max(40, n))
}

/** Desktop and the remote surfaces collapse runs of spaces; keep them. */
function spacer(surface: RenderSurface): (s: string) => string {
  return surface === 'terminal' ? s => s : s => s.replace(/ /g, ' ')
}
