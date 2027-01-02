// Where the mod shows, and which of its two pages is open there: the pane, or in the desktop
// app the line above the message box, which opens in its place.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderChildren, RenderInput } from 'claude-code'

import type { Page, Place } from '../types'
import { keepTyped } from './prompts/state'

export const PANE = 'info'
export const TITLE = 'Info+'

/** What one of the pages is drawn in. */
export type Site = RenderInput<'Pane'> | RenderInput<'AbovePrompt', 'desktop'>

const place = atom({ plugin: 'info-plus', key: 'place' } as const, { line: null, pane: 'usage' } as Place)

export async function getPlace($: EngineInterface): Promise<Place> {
  return read($, place)
}

// How often a page was opened, closed or turned.
let turns = 0
export const countTurns = (): number => turns

export async function setPlace($: EngineInterface, next: Partial<Place>): Promise<void> {
  turns++
  await keepTyped($)
  await update($, place, now => ({ ...now, ...next }))
}

// The id of the line, once the desktop app has drawn it.
let lineId: string | undefined

export const sawLine = (requestId: string): void => {
  lineId = requestId
}

export async function hasLine($: EngineInterface): Promise<boolean> {
  return lineId !== undefined && (await $.session.surfaces()).includes('desktop')
}

export async function isPaneShown($: EngineInterface): Promise<boolean> {
  return (await $.ui.panes()).some(pane => pane.id === PANE && pane.isShown)
}

/** Opens a page where the person has the mod: the line, unless the side panel is in sight. */
export async function openPage($: EngineInterface, page: Page): Promise<{ isPlaced: boolean; reason?: string }> {
  if ((await hasLine($)) && !(await isPaneShown($))) {
    await setPlace($, { line: page })
    return { isPlaced: true }
  }
  await setPlace($, { pane: page })
  // Prompts are typed at; the figures are for a look, and leave the keys where they are.
  return page === 'prompts' ? $.ui.open({ id: PANE, title: TITLE, focus: true }) : $.ui.open({ id: PANE, title: TITLE })
}

/** Folds the line up once a prompt went from it to the message box below. */
export async function foldPrompts($: EngineInterface): Promise<void> {
  if ((await getPlace($)).line === 'prompts') await setPlace($, { line: null })
}

/** Moves the keys onto something the prompts page draws, where that page has them. */
export async function focusOnKey($: EngineInterface, key: string): Promise<void> {
  const requestId = (await getPlace($)).line === 'prompts' && lineId !== undefined ? lineId : PANE
  await $.ui.focus({ requestId, key })
}

const BAR_HEIGHT = { small: 0.2, medium: 0.3, large: 0.8 }

// A bar as each surface draws one: a full row in the terminal, in the colors of Claude's own
// usage bar there; a thin line in an app, in the theme colors every surface has.
export function barStyle(percent: number, isTerminal: boolean, size: keyof typeof BAR_HEIGHT = 'medium') {
  const calm = isTerminal ? 'rate_limit_fill' : 'suggestion'
  return {
    height: isTerminal ? (size === 'large' ? 2 : 1) : BAR_HEIGHT[size],
    track: isTerminal ? 'rate_limit_empty' : 'promptBorder',
    fill: percent >= 90 ? 'error' : percent >= 75 ? 'warning' : calm,
  }
}

// Whole-percent widths that fill a bar: every part that is not nothing shows, and the
// largest gives up the room for it.
export function shares(parts: number[]): number[] {
  const sum = parts.reduce((a, b) => a + b, 0)
  if (sum <= 0) return parts.map(() => 0)
  const widths = parts.map(n => (n > 0 ? Math.max(1, Math.round((n / sum) * 100)) : 0))
  const largest = widths.indexOf(Math.max(...widths))
  widths[largest]! += 100 - widths.reduce((a, b) => a + b, 0)
  return widths
}

// The words every page is written in: plain headings with a figure or a button at their right,
// and dim captions.
export function look($: EngineInterface, e: Site) {
  const table = $.ui.resolve(e)
  const { Box, Text } = table
  const isTerminal = e.surface === 'terminal'
  const heading = (title: string, value?: string, color?: string) => (
    <Box flexDirection="row" justifyContent="space-between" gap={1}>
      <Text weight="semibold">{title}</Text>
      {value !== undefined && (
        <Text tabular color={color}>
          {value}
        </Text>
      )}
    </Box>
  )
  const caption = (text: string, color?: string, wrap: 'wrap' | 'truncate' = 'wrap') => (
    <Text size="caption" dimColor={color === undefined} color={color} wrap={wrap} tabular>
      {text}
    </Text>
  )
  // One column where there is little room, and side by side where there is room for two or
  // more: each is then this wide, shares what is left over, and goes below the others where
  // it does not fit.
  const room = e.props.bodyColumns - 2
  const abreast = Math.max(1, Math.min(4, Math.floor((room + 4) / 40)))
  return {
    ...table,
    heading,
    caption,
    isTerminal,
    isWide: room >= 76,
    abreast,
    width: Math.floor((room - 4 * (abreast - 1)) / abreast) - 1,
    /** Between one part of a page and the next, and between the lines of one. */
    apart: isTerminal ? 1 : 2,
    near: isTerminal ? 0 : 0.5,
    /**
     * Between rows that hold buttons. An app draws each of those half as tall again as a line
     * of text, `plain` or not, so rows that would do for text stand on top of each other.
     */
    loose: isTerminal ? 0 : 1,
    /** What the desktop app puts around the words of a plain button, taken back at an edge. */
    flush: e.surface === 'desktop' ? -0.5 : 0,
  }
}

/** What the two pages are called. */
export const PAGE_NAMES = { usage: 'Usage & Code', prompts: 'Prompts' } as const

/** The row at the top of a page: the two pages by name, and what can be done with this one. */
export function header(
  $: EngineInterface,
  e: Site,
  page: Page,
  turn: (to: Page | null) => Promise<void>,
  { left, right, below = 0 }: { left?: RenderChildren; right?: RenderChildren; below?: number } = {},
) {
  const { Box, Text, Button, isWide, flush } = look($, e)
  const isLine = e.component !== 'Pane'
  const pages = ['usage', 'prompts'] as const
  return (
    <Box flexDirection="row" flexWrap={isWide ? undefined : 'wrap'} alignItems="center" justifyContent="space-between" gap={1} width={isWide ? '100%' : undefined} marginBottom={below} key="header">
      <Box flexDirection="row" alignItems="center" columnGap={1} marginLeft={left ? 0 : flush} key="pages">
        {left ??
          // Both are buttons, so that neither moves when the other is turned to.
          pages.map(id => (
            <Button key={`page-${id}`} label={PAGE_NAMES[id]} plain dimColor={id !== page} onPress={() => turn(id)}>
              {id === page ? <Text weight="semibold">{PAGE_NAMES[id]}</Text> : PAGE_NAMES[id]}
            </Button>
          ))}
      </Box>
      <Box flexDirection="row" alignItems="center" columnGap={1} marginRight={isLine || page === 'usage' ? flush : 0} key="acts">
        {right}
        {isLine && (
          <Button
            key="dock"
            plain
            dimColor
            onPress={async () => {
              await turn(null)
              await setPlace($, { pane: page })
              await $.ui.open({ id: PANE, title: TITLE })
            }}
          >
            Side panel
          </Button>
        )}
        {isLine && (
          <Button key="close" plain dimColor onPress={() => turn(null)}>
            Close
          </Button>
        )}
      </Box>
    </Box>
  )
}
