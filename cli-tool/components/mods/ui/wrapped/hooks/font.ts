/**
 * A five-row block font for the big numbers (digits, `.`, `%`, `K`, `M`, `B`, `h`, `m`, space). Every cell is
 * a full block or a non-breaking space, so Claude Desktop keeps the columns where a plain space
 * would collapse.
 */
const GLYPHS: Record<string, string[]> = {
  '0': ['###', '# #', '# #', '# #', '###'],
  '1': [' # ', '## ', ' # ', ' # ', '###'],
  '2': ['###', '  #', '###', '#  ', '###'],
  '3': ['###', '  #', '###', '  #', '###'],
  '4': ['# #', '# #', '###', '  #', '  #'],
  '5': ['###', '#  ', '###', '  #', '###'],
  '6': ['###', '#  ', '###', '# #', '###'],
  '7': ['###', '  #', '  #', '  #', '  #'],
  '8': ['###', '# #', '###', '# #', '###'],
  '9': ['###', '# #', '###', '  #', '###'],
  '.': [' ', ' ', ' ', ' ', '#'],
  '%': ['# #', '  #', ' # ', '#  ', '# #'],
  K: ['# #', '# #', '## ', '# #', '# #'],
  M: ['#   #', '## ##', '# # #', '#   #', '#   #'],
  B: ['## ', '# #', '## ', '# #', '## '],
  h: ['#  ', '#  ', '###', '# #', '# #'],
  m: ['     ', '     ', '#####', '# # #', '# # #'],
  ' ': [' ', ' ', ' ', ' ', ' '],
}

export const FONT_ROWS = 5
const NBSP = ' '

/** The five rows of `text` in the block font; `scale` 2 doubles every column. */
export function bigText(text: string, scale: 1 | 2 = 1): string[] {
  const rows = ['', '', '', '', '']
  const chars = [...text].map(c => (GLYPHS[c] ? c : c.toUpperCase())).filter(c => GLYPHS[c])
  chars.forEach((c, i) => {
    const g = GLYPHS[c]!
    for (let r = 0; r < FONT_ROWS; r++) {
      const line = [...g[r]!].map(ch => (ch === '#' ? '█' : NBSP).repeat(scale)).join('')
      rows[r] += line + (i < chars.length - 1 ? NBSP.repeat(scale) : '')
    }
  })
  return rows
}

/** Columns `bigText(text, scale)` takes. */
export function bigWidth(text: string, scale: 1 | 2 = 1): number {
  return bigText(text, scale)[0]!.length
}

/** The spark that opens and closes the deck: two frames, a full star and a turned one. */
const SPARKS = [
  ['#  #  #', ' # # # ', '  ###  ', '#######', '  ###  ', ' # # # ', '#  #  #'],
  ['   #   ', '#  #  #', ' # # # ', '  ###  ', ' # # # ', '#  #  #', '   #   '],
]

export function spark(frame: number): string[] {
  return SPARKS[frame % SPARKS.length]!.map(row => [...row].map(ch => (ch === '#' ? '██' : NBSP + NBSP)).join(''))
}
