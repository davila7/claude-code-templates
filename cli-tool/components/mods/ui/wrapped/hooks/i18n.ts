/** The words on the slides, in English and Spanish (`language` option). */
import type { Insights } from './stats.ts'

export type Lang = 'en' | 'es'

const MONTHS = {
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  es: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'],
}
const WEEKDAYS = {
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  es: ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'],
}

const n = (v: number) => Math.round(v).toLocaleString('en-US')

export function monthName(lang: Lang, m: number): string {
  return MONTHS[lang][m] ?? ''
}

export function monthInitials(lang: Lang): string[] {
  return MONTHS[lang].map(m => m.charAt(0).toUpperCase())
}

export function monthShort(lang: Lang): string[] {
  return MONTHS[lang].map(m => m.charAt(0).toUpperCase() + m.slice(1, 3))
}

export function shortDate(lang: Lang, date: string): string {
  const [, m, d] = date.split('-').map(Number) as [number, number, number]
  return lang === 'es' ? `${d} ${MONTHS.es[m - 1]!.slice(0, 3)}` : `${MONTHS.en[m - 1]!.slice(0, 3)} ${d}`
}

export function longDate(lang: Lang, date: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  const wd = WEEKDAYS[lang][new Date(y, m - 1, d).getDay()]
  return lang === 'es' ? `${wd} ${d} de ${MONTHS.es[m - 1]}` : `${wd}, ${MONTHS.en[m - 1]} ${d}`
}

export function hourLabel(lang: Lang, h: number): string {
  if (lang === 'es') return `${String(h).padStart(2, '0')}:00`
  const s = h % 12 === 0 ? 12 : h % 12
  return `${s} ${h < 12 ? 'AM' : 'PM'}`
}

const PERSONA = {
  en: { early: 'Early bird', day: 'Daylight builder', evening: 'Evening shipper', night: 'Night owl' },
  es: { early: 'Madrugador', day: 'De horario de oficina', evening: 'De la tarde', night: 'Búho nocturno' },
}

const ARCHETYPE = {
  en: {
    operator: ['The Operator', 'You live in the shell. Bash was your most-called tool.'],
    builder: ['The Builder', 'You ship. Edits and new files outnumbered everything else.'],
    explorer: ['The Explorer', 'You read before you write. Reads and searches led your tool calls.'],
    delegator: ['The Delegator', 'You run a team. Subagents carried a big share of the work.'],
    researcher: ['The Researcher', 'You look things up. Web and MCP tools led the way.'],
    conversationalist: ['The Thinker', 'You think out loud. More conversation than commands.'],
  },
  es: {
    operator: ['El Operador', 'Vives en la terminal. Bash fue tu herramienta más usada.'],
    builder: ['El Constructor', 'Tú entregas. Las ediciones y archivos nuevos ganaron por lejos.'],
    explorer: ['El Explorador', 'Lees antes de escribir. Lecturas y búsquedas lideraron tus herramientas.'],
    delegator: ['El Delegador', 'Diriges un equipo. Los subagentes hicieron buena parte del trabajo.'],
    researcher: ['El Investigador', 'Te gusta averiguar. La web y los MCP marcaron tu año.'],
    conversationalist: ['El Pensador', 'Piensas en voz alta. Más conversación que comandos.'],
  },
}

export function strings(lang: Lang) {
  const es = lang === 'es'
  return {
    brand: 'Claude Code',
    wrapped: es ? 'W R A P P E D' : 'W R A P P E D',
    welcome: (year: number) => (es ? `Tu ${year} con Claude Code` : `Your ${year} with Claude Code`),
    start: es ? 'click o → para empezar' : 'click or → to start',
    loading: (done: number, total: number) =>
      total ? (es ? `Leyendo tu año · ${done}/${total} sesiones` : `Reading your year · ${done}/${total} sessions`) : es ? 'Leyendo tu año…' : 'Reading your year…',
    error: es ? 'No pude leer tus datos' : 'Could not read your data',
    nothing: (year: number) => (es ? `No hay actividad de ${year} en esta máquina` : `No ${year} activity on this machine`),
    nothingHint: es ? 'Abre /stats una vez y vuelve a correr /wrapped.' : 'Open /stats once, then run /wrapped again.',
    hint: es ? '← atrás · click o → sigue · esc cierra' : '← back · click or → next · esc closes',
    hintLast: es ? '← atrás · enter cierra' : '← back · enter closes',
    numbersTitle: es ? 'Tu año en números' : 'Your year in numbers',
    sessions: es ? 'sesiones' : 'sessions',
    messages: es ? 'mensajes' : 'messages',
    toolCalls: es ? 'llamadas a herramientas' : 'tool calls',
    acrossDays: (d: number) => (es ? `en ${n(d)} días activos` : `across ${n(d)} active days`),
    calendarTitle: (d: number) => (es ? `Apareciste ${n(d)} días` : `You showed up on ${n(d)} days`),
    gap: (from: string, to: string) =>
      es
        ? `Sin datos del ${shortDate('es', from)} al ${shortDate('es', to)}: se borraron antes de que /stats los guardara`
        : `No data ${shortDate('en', from)} – ${shortDate('en', to)}: deleted before /stats saved them`,
    calendarSub: (s: number) => (es ? `Tu racha más larga: ${n(s)} días seguidos` : `Longest streak: ${n(s)} days in a row`),
    less: es ? 'menos' : 'less',
    more: es ? 'más' : 'more',
    monthsTitle: es ? 'Mes a mes' : 'Month by month',
    topMonth: (m: number, v: number) =>
      es ? `${monthName('es', m).replace(/^./, c => c.toUpperCase())} fue tu mes: ${n(v)} mensajes` : `${monthName('en', m)} was your month: ${n(v)} messages`,
    busiestTitle: es ? 'Tu día más intenso' : 'Your busiest day',
    busiestSub: (date: string, s: number) =>
      es ? `mensajes el ${longDate('es', date)} · ${n(s)} ${s === 1 ? 'sesión' : 'sesiones'}` : `messages on ${longDate('en', date)} · ${n(s)} ${s === 1 ? 'session' : 'sessions'}`,
    hoursTitle: es ? 'Tu hora' : 'Your hour',
    persona: (p: Insights['persona']) => PERSONA[lang][p],
    peak: (h: number) => (es ? `La mayoría de tus sesiones empezaron cerca de las ${hourLabel('es', h)}` : `Most of your sessions started around ${hourLabel('en', h)}`),
    modelsTitle: es ? 'Tu modelo favorito' : 'Your favorite model',
    modelShare: (p: number) => (es ? `${p}% de tus tokens` : `${p}% of your tokens`),
    tokensTitle: es ? 'Tokens con Claude' : 'Tokens through Claude',
    tokensSub: es ? 'tokens entre lectura, escritura y caché' : 'tokens read, written and cached',
    novels: (v: number) => (es ? `Claude escribió el equivalente a ${n(v)} novelas` : `Claude wrote about ${n(v)} novels' worth of text`),
    toolsTitle: es ? 'Tus herramientas' : 'Your top tools',
    projectsTitle: es ? 'Donde pasaste el tiempo' : 'Where you spent your time',
    projectLine: (s: number, m: number) => (es ? `${n(s)} sesiones · ${n(m)} mensajes` : `${n(s)} sessions · ${n(m)} messages`),
    projectsNote: es ? 'de los transcripts que siguen en esta máquina' : 'from the transcripts still on this machine',
    recordsTitle: es ? 'Tus récords' : 'Your records',
    streakLabel: es ? 'días seguidos' : 'days in a row',
    longestLabel: es ? 'tu sesión más larga' : 'your longest session',
    longestSub: (m: number, date: string) => (es ? `${n(m)} mensajes, el ${longDate('es', date)}` : `${n(m)} messages, on ${longDate('en', date)}`),
    archetypeTitle: es ? 'Tu personalidad Claude Code' : 'Your Claude Code personality',
    archetype: (a: Insights['archetype']) => ARCHETYPE[lang][a] as [string, string],
    thanks1: es ? 'Gracias por usar Claude Code' : 'Thanks for using Claude Code',
    thanks2: es ? 'y aitmpl.com' : 'and aitmpl.com',
    thanks3: (year: number) => (es ? `Nos vemos en ${year + 1}` : `See you in ${year + 1}`),
  }
}

export type Strings = ReturnType<typeof strings>
