/* @jsx h */
/**
 * wrapped — the carousel, a `Client` surface module.
 *
 * One slide at a time over the whole pane, each with its own background like a story: a row of
 * progress segments on top, the slide in the middle, a hint at the bottom. A click on the left
 * third goes back, anywhere else forward; → / space / enter forward, ← / backspace back, q or
 * enter on the last slide closes (a post the hooks module answers with `$.ui.close`).
 *
 * Every slide animates on its own clock (`t`, ms since it showed): numbers count up, bars grow,
 * the calendar fills week by week, text fades in from the background colour. With reduced motion
 * every slide shows its last frame at once.
 */
import type { ClientSurface } from 'claude-code'
import { bigText, bigWidth, spark } from './font.ts'
import { strings, monthInitials, monthShort, hourLabel, type Lang, type Strings } from './i18n.ts'
import { compact, duration, type Insights } from './stats.ts'

export type DeckProps = {
  status: 'loading' | 'ready' | 'error'
  progress?: { done: number; total: number }
  insights?: Insights
  year: number
  lang: Lang
  error?: string
}

type State = { index: number; t: number }

// Anthropic's palette: orange, slate dark, ivory, warm grays; cloud and kraft as quiet second tones.
const ORANGE = '#d97757'
const DARK = '#141413'
const IVORY = '#faf9f5'
const GRAY = '#87867f'
const LIGHT = '#b0aea5'
const LINE = '#3d3d3a'
const KRAFT = '#d4a27f'
const CLOUD = '#e8e6dc'
const NBSP = ' '
const SPIN = ['·', '✢', '✳', '✶', '✻', '✽', '✻', '✶', '✳', '✢']
const TICK = 40
// the latest props, for the key, pointer and timer handlers set up on the first call
let currentProps: DeckProps = { status: 'loading', year: 2026, lang: 'en' }

type El = ClientSurface['elements']
type Ctx = {
  Box: El['Box']
  Text: El['Text']
  t: number
  cols: number
  rows: number
  ins: Insights
  s: Strings
  lang: Lang
  slide: Slide
  /** eased progress 0..1 of an animation starting at `delay` lasting `dur` ms */
  p: (delay: number, dur?: number) => number
  /** `color` faded in from the slide's background */
  fade: (color: string, delay: number, dur?: number) => string
}
type Slide = { id: string; bg: string; fg: string; dim: string; accent: string; dur: number; spin?: boolean; draw: (c: Ctx) => unknown }

const clamp = (v: number) => Math.max(0, Math.min(1, v))
const ease = (v: number) => 1 - Math.pow(1 - clamp(v), 3)
const pad = (text: string) => text.replace(/ /g, NBSP)

function mix(a: string, b: string, p: number): string {
  const pa = parseInt(a.slice(1), 16)
  const pb = parseInt(b.slice(1), 16)
  const ch = (sh: number) => Math.round(((pa >> sh) & 255) + (((pb >> sh) & 255) - ((pa >> sh) & 255)) * clamp(p))
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0')}`
}

/** The number as the big font spells it: plain under 10,000, then 12.3K / 4.5M / 1.2B. */
const bigNumber = (v: number) => (v < 10_000 ? String(Math.round(v)) : compact(v))

/** A horizontal bar `width` cells long at `frac`, with eighth blocks at its tip. */
function hbar(frac: number, width: number): string {
  const eighths = Math.round(clamp(frac) * width * 8)
  const full = Math.floor(eighths / 8)
  const tip = ['', '▏', '▎', '▍', '▌', '▋', '▊', '▉'][eighths % 8]
  return '█'.repeat(full) + tip
}

/** One column of a vertical bar chart: the glyph in row `r` (0 = top) of `rows` rows for `frac`. */
function vcell(frac: number, rows: number, r: number): string {
  const eighths = Math.round(clamp(frac) * rows * 8)
  const fromBottom = rows - 1 - r
  const filled = eighths - fromBottom * 8
  if (filled >= 8) return '█'
  if (filled <= 0) return NBSP
  return ['', '▁', '▂', '▃', '▄', '▅', '▆', '▇'][filled]!
}

function Big(c: Ctx, props: { text: string; color: string; scale?: 1 | 2 }) {
  const { Box, Text } = c
  return (
    <Box flexDirection="column" alignItems="center">
      {bigText(props.text, props.scale ?? 1).map(line => (
        <Text color={props.color}>{line}</Text>
      ))}
    </Box>
  )
}

/** The biggest scale at which `texts` side by side (plus gaps) fit the width. */
const scaleFor = (c: Ctx, texts: string[], gap: number): 1 | 2 =>
  texts.reduce((w, t) => w + bigWidth(t, 2), 0) + gap * (texts.length - 1) + 8 <= c.cols ? 2 : 1

function Title(c: Ctx, text: string, delay = 0) {
  return (
    <c.Text color={c.fade(c.slide.dim, delay)} bold>
      {pad(text.toUpperCase().split('').join(' '))}
    </c.Text>
  )
}

function Line(c: Ctx, text: string, delay: number, color?: string, bold?: boolean) {
  return (
    <c.Text color={c.fade(color ?? c.slide.fg, delay)} bold={bold}>
      {pad(text)}
    </c.Text>
  )
}

const gapRow = (c: Ctx, n = 1) => <c.Box height={n} />

// ---------------------------------------------------------------- slides

function slides(ins: Insights | undefined, props: DeckProps): Slide[] {
  const year = props.year
  const list: Slide[] = []
  const add = (s: Slide) => list.push(s)
  add({ id: 'welcome', bg: ORANGE, fg: DARK, dim: '#7a3b26', accent: IVORY, dur: 1800, spin: true, draw: c => welcome(c, props) })
  if (props.status !== 'ready' || !ins) return list
  if (ins.messages === 0) {
    add({ id: 'nothing', bg: DARK, fg: IVORY, dim: GRAY, accent: ORANGE, dur: 600, draw: c => nothing(c, year) })
  } else {
    add({ id: 'numbers', bg: DARK, fg: IVORY, dim: GRAY, accent: ORANGE, dur: 1600, draw: numbers })
    add({ id: 'calendar', bg: DARK, fg: IVORY, dim: GRAY, accent: ORANGE, dur: 1800, draw: calendar })
    add({ id: 'months', bg: IVORY, fg: DARK, dim: GRAY, accent: ORANGE, dur: 1400, draw: months })
    if (ins.busiestDay) add({ id: 'busiest', bg: ORANGE, fg: DARK, dim: '#7a3b26', accent: IVORY, dur: 1200, draw: busiest })
    if (ins.peakHour !== undefined) add({ id: 'hours', bg: DARK, fg: IVORY, dim: GRAY, accent: ORANGE, dur: 1400, draw: hours })
    if (ins.models.length) add({ id: 'models', bg: IVORY, fg: DARK, dim: GRAY, accent: ORANGE, dur: 1400, draw: models })
    if (ins.tokens > 0) add({ id: 'tokens', bg: DARK, fg: IVORY, dim: GRAY, accent: ORANGE, dur: 1600, draw: tokens })
    if (ins.tools.length) add({ id: 'tools', bg: ORANGE, fg: DARK, dim: '#7a3b26', accent: IVORY, dur: 1500, draw: tools })
    if (ins.projects.length) add({ id: 'projects', bg: DARK, fg: IVORY, dim: GRAY, accent: ORANGE, dur: 1300, draw: projects })
    if (ins.streak > 1 || ins.longest) add({ id: 'records', bg: IVORY, fg: DARK, dim: GRAY, accent: ORANGE, dur: 1400, draw: records })
    add({ id: 'archetype', bg: DARK, fg: IVORY, dim: GRAY, accent: ORANGE, dur: 1600, draw: archetype })
  }
  add({ id: 'thanks', bg: ORANGE, fg: DARK, dim: '#7a3b26', accent: IVORY, dur: 1600, spin: true, draw: c => thanks(c, year) })
  return list
}

function welcome(c: Ctx, props: DeckProps) {
  const { Box, Text, s } = c
  const year = String(props.year)
  const scale: 1 | 2 = bigWidth(year, 2) + 6 <= c.cols ? 2 : 1
  const spin = SPIN[Math.floor(c.t / 120) % SPIN.length]!
  const reveal = Math.floor(clamp((c.t - 500) / 700) * s.wrapped.length)
  return (
    <Box flexDirection="column" alignItems="center">
      <Text color={c.fade(c.slide.accent, 0)} bold>
        {pad(`${spin}  ${s.brand}`)}
      </Text>
      {gapRow(c)}
      <Box flexDirection="row">
        {[...year].map((d, i) => (
          <Box marginLeft={i ? scale : 0} marginTop={Math.round((1 - c.p(120 * i, 400)) * 2)}>
            {Big(c, { text: d, color: c.fade(c.slide.fg, 120 * i, 400), scale })}
          </Box>
        ))}
      </Box>
      {gapRow(c)}
      <Text color={c.slide.accent} bold>
        {pad(s.wrapped.slice(0, reveal).padEnd(s.wrapped.length, ' '))}
      </Text>
      {gapRow(c)}
      {Line(c, s.welcome(props.year), 1100)}
      {gapRow(c, 2)}
      {props.status === 'loading'
        ? Line(c, `${spin} ${s.loading(props.progress?.done ?? 0, props.progress?.total ?? 0)}`, 0, c.slide.dim)
        : props.status === 'error'
          ? Line(c, `${s.error}: ${props.error ?? ''}`, 0, c.slide.dim)
          : Line(c, s.start, 1400, c.slide.dim, true)}
    </Box>
  )
}

function nothing(c: Ctx, year: number) {
  return (
    <c.Box flexDirection="column" alignItems="center">
      {Line(c, c.s.nothing(year), 0, c.slide.fg, true)}
      {gapRow(c)}
      {Line(c, c.s.nothingHint, 200, c.slide.dim)}
    </c.Box>
  )
}

function numbers(c: Ctx) {
  const { Box, ins, s } = c
  const items = [
    { v: ins.sessions, label: s.sessions },
    { v: ins.messages, label: s.messages },
    { v: ins.toolCalls, label: s.toolCalls },
  ]
  const finals = items.map(i => bigNumber(i.v))
  const gap = 6
  const fits = finals.reduce((w, t) => w + bigWidth(t, 1), 0) + gap * 2 + 8 <= c.cols
  const scale = fits ? scaleFor(c, finals, gap) : 1
  return (
    <Box flexDirection="column" alignItems="center">
      {Title(c, s.numbersTitle)}
      {gapRow(c, 2)}
      <Box flexDirection={fits ? 'row' : 'column'} columnGap={gap} rowGap={1} alignItems="center">
        {items.map((item, i) => {
          const p = c.p(200 + i * 250, 1000)
          return (
            <Box flexDirection="column" alignItems="center">
              {Big(c, { text: bigNumber(item.v * p), color: i === 1 ? c.fade(c.slide.accent, 200 + i * 250) : c.fade(c.slide.fg, 200 + i * 250), scale })}
              {gapRow(c)}
              {Line(c, item.label, 300 + i * 250, c.slide.dim)}
            </Box>
          )
        })}
      </Box>
      {gapRow(c, 2)}
      {Line(c, s.acrossDays(ins.activeDays), 1100, c.slide.fg, true)}
    </Box>
  )
}

const HEAT = ['#2a2926', '#5c3a2c', '#8f4f38', '#c0674a', ORANGE]

function calendar(c: Ctx) {
  const { Box, Text, ins, s, lang } = c
  const { firstWeekday, levels } = ins.calendar
  const weeks = Math.ceil((firstWeekday + levels.length) / 7)
  const cell = c.cols >= weeks * 2 + 8 ? 2 : 1
  const shown = Math.ceil(c.p(200, 1300) * weeks)
  const rows = Array.from({ length: 7 }, (_, wd) => {
    const runs: { color: string; text: string }[] = []
    for (let w = 0; w < weeks; w++) {
      const i = w * 7 + wd - firstWeekday
      const isDay = i >= 0 && i < levels.length
      const color = !isDay ? c.slide.bg : w < shown ? HEAT[levels[i]!]! : c.slide.bg
      // a lower half block is about square, and its empty top half is the gap between weekdays
      const glyph = (isDay ? '▄' : NBSP) + (cell === 2 ? NBSP : '')
      const last = runs[runs.length - 1]
      if (last && last.color === color) last.text += glyph
      else runs.push({ color, text: glyph })
    }
    return (
      <Text>
        {runs.map(r => (
          <Text color={r.color}>{r.text}</Text>
        ))}
      </Text>
    )
  })
  // month labels at the week each month starts
  let labels = ''
  const short = monthShort(lang)
  const mdays = [31, levels.length === 366 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  let dayOfYear = 0
  for (let m = 0; m < 12; m++) {
    const col = Math.floor((firstWeekday + dayOfYear) / 7) * cell
    if (col >= labels.length) labels = labels.padEnd(col, ' ') + (cell === 2 ? short[m] : short[m]!.charAt(0))
    dayOfYear += mdays[m]!
  }
  return (
    <Box flexDirection="column" alignItems="center">
      {Title(c, String(ins.year))}
      {gapRow(c)}
      {Line(c, s.calendarTitle(ins.activeDays), 0, c.slide.fg, true)}
      {gapRow(c, 2)}
      <Box flexDirection="column">
        <Text color={c.fade(c.slide.dim, 100)}>{pad(labels.padEnd(weeks * cell, ' '))}</Text>
        {rows}
        {gapRow(c)}
        <Box flexDirection="row" justifyContent="flex-end">
          <Text color={c.fade(c.slide.dim, 1300)}>{pad(`${s.less} `)}</Text>
          {HEAT.map(color => (
            <Text color={c.p(1300, 300) > 0 ? color : c.slide.bg}>{pad('▄ ')}</Text>
          ))}
          <Text color={c.fade(c.slide.dim, 1300)}>{s.more}</Text>
        </Box>
      </Box>
      {gapRow(c, 2)}
      {ins.streak > 1 ? Line(c, s.calendarSub(ins.streak), 1500, c.slide.accent, true) : null}
      {ins.gap ? Line(c, s.gap(ins.gap.from, ins.gap.to), 1700, c.slide.dim) : null}
    </Box>
  )
}

function months(c: Ctx) {
  const { Box, Text, ins, s, lang } = c
  const max = Math.max(...ins.months, 1)
  const tall = Math.max(4, Math.min(12, c.rows - 16))
  const w = c.cols >= 12 * 6 + 8 ? 4 : 2
  const initials = monthInitials(lang)
  const top = ins.topMonth?.month
  return (
    <Box flexDirection="column" alignItems="center">
      {Title(c, s.monthsTitle)}
      {gapRow(c, 2)}
      <Box flexDirection="column">
        {Array.from({ length: tall }, (_, r) => (
          <Text>
            {ins.months.map((v, m) => (
              <Text color={m === top ? c.slide.accent : LIGHT}>{pad(vcell((v / max) * c.p(150 + m * 60, 700), tall, r).repeat(w) + ' '.repeat(w >= 4 ? 2 : 1))}</Text>
            ))}
          </Text>
        ))}
        <Text color={c.fade(c.slide.dim, 100)}>{pad(initials.map(l => l.padEnd(w + (w >= 4 ? 2 : 1), ' ')).join(''))}</Text>
      </Box>
      {gapRow(c, 2)}
      {top !== undefined ? Line(c, s.topMonth(top, ins.topMonth!.messages), 1000, c.slide.fg, true) : null}
    </Box>
  )
}

function busiest(c: Ctx) {
  const { Box, ins, s } = c
  const b = ins.busiestDay!
  const scale = scaleFor(c, [bigNumber(b.messages)], 0)
  return (
    <Box flexDirection="column" alignItems="center">
      {Title(c, s.busiestTitle)}
      {gapRow(c, 2)}
      {Big(c, { text: bigNumber(b.messages * c.p(200, 900)), color: c.fade(c.slide.accent, 200), scale })}
      {gapRow(c)}
      {Line(c, s.busiestSub(b.date, b.sessions), 900, c.slide.fg, true)}
    </Box>
  )
}

function hours(c: Ctx) {
  const { Box, Text, ins, s, lang } = c
  const max = Math.max(...ins.hours, 1)
  const tall = Math.max(4, Math.min(10, c.rows - 18))
  // two columns a bar from the side pane up, with a gap once there is room for one
  const w = c.cols >= 24 * 2 + 8 ? 2 : 1
  const gap = c.cols >= 24 * 3 + 8 ? 1 : 0
  const peak = ins.peakHour!
  let axis = ''
  for (const hr of w + gap >= 2 ? [0, 6, 12, 18] : [0, 12]) axis = axis.padEnd(hr * (w + gap), ' ') + (lang === 'es' ? `${hr}h` : hourLabel('en', hr).replace(' ', '').toLowerCase())
  return (
    <Box flexDirection="column" alignItems="center">
      {Title(c, s.hoursTitle)}
      {gapRow(c)}
      <Text color={c.fade(c.slide.accent, 100)} bold>
        {pad(s.persona(ins.persona).toUpperCase().split('').join(' '))}
      </Text>
      {gapRow(c, 2)}
      <Box flexDirection="column">
        {Array.from({ length: tall }, (_, r) => (
          <Text>
            {ins.hours.map((v, hr) => (
              <Text color={hr === peak ? c.slide.accent : '#5e5d59'}>
                {pad(vcell((v / max) * c.p(200 + hr * 30, 600), tall, r).repeat(w) + ' '.repeat(gap))}
              </Text>
            ))}
          </Text>
        ))}
        <Text color={c.fade(c.slide.dim, 200)}>{pad(axis.padEnd(24 * (w + gap), ' '))}</Text>
      </Box>
      {gapRow(c, 2)}
      {Line(c, s.peak(peak), 1100, c.slide.fg, true)}
    </Box>
  )
}

function models(c: Ctx) {
  const { Box, Text, ins, s } = c
  const fav = ins.models[0]!
  const barW = Math.max(10, Math.min(40, c.cols - 40))
  const nameW = Math.max(...ins.models.map(m => m.name.length))
  return (
    <Box flexDirection="column" alignItems="center">
      {Title(c, s.modelsTitle)}
      {gapRow(c, 2)}
      <Text color={c.fade(c.slide.accent, 100, 500)} bold>
        {pad(fav.name.toUpperCase().split('').join(' '))}
      </Text>
      {gapRow(c)}
      {Line(c, s.modelShare(Math.round(fav.share * 100)), 400, c.slide.fg)}
      {gapRow(c, 2)}
      <Box flexDirection="column">
        {ins.models.map((m, i) => {
          const p = c.p(500 + i * 150, 700)
          return (
            <Text>
              <Text color={c.fade(c.slide.fg, 500 + i * 150)}>{pad(m.name.padEnd(nameW + 2, ' '))}</Text>
              <Text color={i === 0 ? c.slide.accent : LIGHT}>{pad(hbar(m.share * p, barW).padEnd(barW + 1, ' '))}</Text>
              <Text color={c.fade(c.slide.dim, 500 + i * 150)}>{pad(`${Math.round(m.share * 100 * p)}%`)}</Text>
            </Text>
          )
        })}
      </Box>
    </Box>
  )
}

function tokens(c: Ctx) {
  const { Box, ins, s } = c
  const final = bigNumber(ins.tokens)
  const scale = scaleFor(c, [final], 0)
  return (
    <Box flexDirection="column" alignItems="center">
      {Title(c, s.tokensTitle)}
      {gapRow(c, 2)}
      {Big(c, { text: bigNumber(ins.tokens * c.p(200, 1100)), color: c.fade(c.slide.accent, 200), scale })}
      {gapRow(c)}
      {Line(c, s.tokensSub, 600, c.slide.dim)}
      {gapRow(c, 2)}
      {ins.novels > 0 ? Line(c, s.novels(ins.novels), 1200, c.slide.fg, true) : null}
    </Box>
  )
}

function tools(c: Ctx) {
  const { Box, Text, ins, s } = c
  const max = ins.tools[0]!.count
  const nameW = Math.min(28, Math.max(...ins.tools.map(t => t.name.length)))
  const barW = Math.max(10, Math.min(44, c.cols - nameW - 24))
  return (
    <Box flexDirection="column" alignItems="center">
      {Title(c, s.toolsTitle)}
      {gapRow(c, 2)}
      <Box flexDirection="column" rowGap={1}>
        {ins.tools.map((tool, i) => {
          const delay = 150 + i * 180
          const p = c.p(delay, 700)
          const name = tool.name.length > nameW ? `${tool.name.slice(0, nameW - 1)}…` : tool.name
          return (
            <Text>
              <Text color={c.fade(i === 0 ? c.slide.accent : c.slide.dim, delay)} bold>{pad(`${i + 1}  `)}</Text>
              <Text color={c.fade(c.slide.fg, delay)} bold={i === 0}>{pad(name.padEnd(nameW + 2, ' '))}</Text>
              <Text color={i === 0 ? c.slide.accent : c.slide.fg}>{pad(hbar((tool.count / max) * p, barW).padEnd(barW + 1, ' '))}</Text>
              <Text color={c.fade(c.slide.fg, delay)}>{compact(tool.count * p)}</Text>
            </Text>
          )
        })}
      </Box>
    </Box>
  )
}

function projects(c: Ctx) {
  const { Box, Text, ins, s } = c
  return (
    <Box flexDirection="column" alignItems="center">
      {Title(c, s.projectsTitle)}
      {gapRow(c, 2)}
      <Box flexDirection="column" rowGap={1}>
        {ins.projects.map((p, i) => {
          const delay = 200 + i * 250
          return (
            <Box flexDirection="column" marginLeft={Math.round((1 - c.p(delay, 500)) * 6)}>
              <Text>
                <Text color={c.fade(c.slide.accent, delay)} bold>{pad(`${i + 1}  `)}</Text>
                <Text color={c.fade(c.slide.fg, delay)} bold>{pad(p.name)}</Text>
              </Text>
              <Text color={c.fade(c.slide.dim, delay + 100)}>{pad(`   ${s.projectLine(p.sessions, p.messages)}`)}</Text>
            </Box>
          )
        })}
      </Box>
      {gapRow(c, 2)}
      {Line(c, s.projectsNote, 1100, '#5e5d59')}
    </Box>
  )
}

function records(c: Ctx) {
  const { Box, ins, s } = c
  const streak = String(ins.streak)
  const long = ins.longest
  return (
    <Box flexDirection="column" alignItems="center">
      {Title(c, s.recordsTitle)}
      {gapRow(c, 2)}
      <Box flexDirection={c.cols >= 90 ? 'row' : 'column'} columnGap={10} rowGap={2} alignItems="center">
        {ins.streak > 1 ? (
          <Box flexDirection="column" alignItems="center">
            {Big(c, { text: String(Math.round(ins.streak * c.p(200, 800))), color: c.fade(c.slide.accent, 200), scale: bigWidth(streak, 2) * 2 + 20 < c.cols ? 2 : 1 })}
            {gapRow(c)}
            {Line(c, s.streakLabel, 500, c.slide.fg, true)}
          </Box>
        ) : null}
        {long ? (
          <Box flexDirection="column" alignItems="center">
            {Big(c, { text: duration(long.ms * c.p(600, 800)), color: c.fade(c.slide.fg, 600, 500) })}
            {gapRow(c)}
            {Line(c, s.longestLabel, 900, c.slide.fg, true)}
            {Line(c, s.longestSub(long.messages, long.date), 1000, c.slide.dim)}
          </Box>
        ) : null}
      </Box>
    </Box>
  )
}

function archetype(c: Ctx) {
  const { Box, Text, ins, s } = c
  const [name, line] = s.archetype(ins.archetype)
  const full = name.toUpperCase().split('').join(' ')
  const reveal = Math.floor(c.p(300, 900) * full.length)
  return (
    <Box flexDirection="column" alignItems="center">
      {Title(c, s.archetypeTitle)}
      {gapRow(c, 3)}
      <Box borderStyle="round" borderColor={c.fade(c.slide.accent, 100)} paddingX={4} paddingY={1}>
        <Text color={c.slide.accent} bold>
          {pad(full.slice(0, reveal).padEnd(full.length, ' '))}
        </Text>
      </Box>
      {gapRow(c, 2)}
      {Line(c, line, 1200, c.slide.fg)}
    </Box>
  )
}

function thanks(c: Ctx, year: number) {
  const { Box, Text, s } = c
  const frame = Math.floor(c.t / 600)
  return (
    <Box flexDirection="column" alignItems="center">
      <Box flexDirection="column">
        {spark(frame).map(line => (
          <Text color={c.fade(c.slide.accent, 0, 600)}>{line}</Text>
        ))}
      </Box>
      {gapRow(c, 2)}
      <Text color={c.fade(c.slide.fg, 300)} bold>
        {pad(s.thanks1.toUpperCase().split('').join(' '))}
      </Text>
      {gapRow(c)}
      <Text color={c.fade(c.slide.accent, 800)} bold>
        {pad(s.thanks2.toUpperCase().split('').join(' '))}
      </Text>
      {gapRow(c, 3)}
      {Line(c, s.thanks3(year), 1300, c.slide.dim)}
    </Box>
  )
}

// ---------------------------------------------------------------- the deck

export default function Deck(props: DeckProps, surface: ClientSurface<State>) {
  const { Box, Text } = surface.elements
  const deck = slides(props.insights, props)
  const last = deck.length - 1

  if (surface.state === undefined) {
    surface.setState({ index: 0, t: 0 })
    const go = (delta: number) => {
      const st = surface.state
      // while the year is still being read there is one slide: next must not close the pane
      if (!st || currentProps.status === 'loading') return
      const n = slides(currentProps.insights, currentProps).length
      if (delta > 0 && st.index >= n - 1) return surface.post({ close: true })
      const index = Math.max(0, Math.min(n - 1, st.index + delta))
      if (index !== st.index) surface.setState({ index, t: 0 })
    }
    surface.onKey(({ key }) => {
      const k = key.toLowerCase()
      if (k === 'right' || k === ' ' || k === 'space' || k === 'return' || k === 'enter' || k === 'l' || k === 'pagedown') go(1)
      else if (k === 'left' || k === 'backspace' || k === 'h' || k === 'pageup') go(-1)
      else if (k === 'q') surface.post({ close: true })
      else if (k === 'home') surface.setState({ index: 0, t: 0 })
    })
    surface.onPointer(e => {
      if (e.type !== 'down') return
      go((e.fine?.x ?? e.x) < surface.columns / 3 ? -1 : 1)
    })
    surface.every(TICK, () => {
      const st = surface.state
      if (!st || !surface.isWindowFocused) return
      const sl = slides(currentProps.insights, currentProps)[st.index]
      const spinning = sl?.spin || currentProps.status === 'loading'
      if (st.t < (sl?.dur ?? 0) + 200 || spinning) surface.setState({ index: st.index, t: st.t + TICK })
    })
  }
  currentProps = props

  const st = surface.state ?? { index: 0, t: 0 }
  const index = Math.min(st.index, last)
  const slide = deck[index]!
  const t = surface.isMotionReduced ? 1e9 : st.t
  const cols = surface.columns
  const rows = surface.rows
  const p = (delay: number, dur = 400) => ease((t - delay) / dur)
  const ctx: Ctx = {
    Box,
    Text,
    t,
    cols,
    rows,
    ins: props.insights!,
    s: strings(props.lang),
    lang: props.lang,
    slide,
    p,
    fade: (color, delay, dur = 400) => mix(slide.bg, color, p(delay, dur)),
  }

  // story segments: past ones full, the current one fills over its animation, the rest dim
  const segGap = 1
  const segW = Math.max(1, Math.floor((cols - 4 - segGap * (deck.length - 1)) / deck.length))
  const segOff = slide.bg === IVORY ? CLOUD : slide.bg === ORANGE ? KRAFT : LINE
  const segments = deck.map((_, i) => {
    const fill = i < index ? segW : i > index ? 0 : Math.max(1, Math.round(clamp(t / slide.dur) * segW))
    return (
      <Text>
        <Text color={slide.fg}>{'━'.repeat(fill)}</Text>
        <Text color={segOff}>{'━'.repeat(segW - fill)}</Text>
        <Text>{i < deck.length - 1 ? NBSP.repeat(segGap) : ''}</Text>
      </Text>
    )
  })
  const s = ctx.s
  const hint = props.status !== 'ready' ? '' : index === last ? s.hintLast : s.hint
  const counter = `${index + 1}/${deck.length}`

  return (
    <Box flexDirection="column" width={cols} height={rows} backgroundColor={slide.bg} mono>
      <Box flexDirection="row" paddingX={2} paddingTop={1}>
        {segments}
      </Box>
      <Box flexGrow={1} flexDirection="column" justifyContent="center" alignItems="center" marginTop={Math.round((1 - p(0, 300)) * 2)}>
        {slide.draw(ctx) as never}
      </Box>
      <Box flexDirection="row" justifyContent="space-between" paddingX={2} paddingBottom={1}>
        <Text color={slide.dim}>{pad(hint)}</Text>
        <Text color={slide.dim}>{pad(`aitmpl.com · ${counter}`)}</Text>
      </Box>
    </Box>
  )
}

