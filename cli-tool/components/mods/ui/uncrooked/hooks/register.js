// Record: one row above the line you write in, and /record.
//
// Press it, point at your page in your browser, talk, press Done. What you said and what you pointed at comes into this chat.
// The recording is made by Uncrooked, a Mac app. This file draws the row and asks the app's helper, a program on this Mac:
//   connect row           how the row should look here
//   connect record        begin a recording for this chat, and tell how it goes until it has arrived
//   connect record done   end that one
//   connect record away   end it and throw it away, and `undo` for some seconds
//   connect record back   this chat could not take the note from the row: the app brings it by its own way
// Your sentences are put into this chat as your own message. That is all it ever says here. It sees no prompt, no answer and no tool call,
// and it sends nothing anywhere.

const YOU = '#FFCB14', INK = '#141517' // the yellow is always you
const PAGE = 'https://uncrooked.app/?from=claude-code'
const HINT = 'point at your page and talk'
const HERE = 'A recording begins only by your own hand, at this Mac: press Record or type /record.'

// One chat, one row. state: rest, starting, recording, said (a few words for a moment), missing (the app is not on this Mac)
const row = { state: 'rest', words: '', since: 0, things: 0, take: '', ending: '', turn: 0, round: 0, tick: null,
  command: '', folder: '', site: false, server: false, on: true, used: true, busy: false, looked: false, asked: false }

export function register(on) {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await name($)
    return started
  })

  // Only the one that is ours. A /record that somebody else has goes its own way.
  on('command.run', { command: 'record' }, ran).catch(failed)
  on('command.run', { command: 'record-page' }, ran).catch(failed)

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    // Looked at when the chat opens, and again whenever it has finished a piece of work: it may have made a page by then.
    if (!row.looked || (row.busy && !e.props.isWorking)) { row.looked = true; void look($); again($, row.busy ? [4, 8, 16, 32] : []) }
    row.busy = e.props.isWorking
    const others = await next(e)
    if (e.props.hasSurvey || !stands()) return others
    const { Box, Text, Button } = $.ui.resolve(e)
    const press = { record: () => void record($), done: () => void done($), away: () => void done($, 'away'), undo: () => void undo($), get: () => void get($) }
    const mine = Box({ key: 'uncrooked', children: draw(await $.clock.now(), Text, Button, press) })
    return Box({ flexDirection: 'column', children: [mine, others] })
  })
}

async function ran($, e, next) { return row.command === e.command ? typed($, e) : next(e) }
async function failed($, e, next) { return row.command === e.command ? { text: 'That did not work. Try again.' } : next(e) }

// ---- What it looks like

function stands() { return row.on && (row.site || row.server || row.state !== 'rest') }
function count(n) { return n === 1 ? '1 thing' : `${n} things` }
function time(ms) { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }

function draw(now, Text, Button, press) {
  const dot = Text({ color: YOU, children: '● ' })
  const plain = (words) => Text({ wrap: 'truncate-end', children: words })
  const dim = (words) => Text({ dimColor: true, wrap: 'truncate-end', children: words })
  switch (row.state) {
    case 'starting': return [dot, dim('Record')]
    case 'recording': return row.ending ? [dot, plain(row.ending)] : [dot, plain(`${time(now - row.since)}  ${count(row.things).padEnd(9)}  `),
      Button({ key: 'done', label: 'Done', plain: true, onPress: press.done, children: [Text({ backgroundColor: YOU, color: INK, bold: true, children: ' Done ' })] }), plain('     '),
      Button({ key: 'away', label: 'Throw this recording away', plain: true, onPress: press.away, children: [dim(' ✕ ')] })]
    case 'thrown': return [dot, plain('Thrown away   '),
      Button({ key: 'undo', label: 'Undo', plain: true, onPress: press.undo, children: [Text({ bold: true, underline: true, children: 'Undo' })] })]
    case 'said': return [dot, plain(row.words)]
    case 'missing': return [dot, plain('Uncrooked is a Mac app.  '),
      Button({ key: 'get', label: 'Get it', plain: true, onPress: press.get, children: [Text({ bold: true, underline: true, children: 'Get it' })] })]
    default: return [Button({ key: 'record', label: 'Record', plain: true, onPress: press.record, children: [dot, Text({ bold: true, children: 'Record' })] }),
      ...(row.used ? [] : [dim(`  ${HINT}`)])]
  }
}

function show($, what) {
  Object.assign(row, what)
  if (row.state === 'recording' && !row.tick) row.tick = $.clock.every(500, () => $.ui.invalidate('ui.render'))
  if (row.state !== 'recording' && row.tick) { row.tick.cancel(); row.tick = null }
  $.ui.invalidate('ui.render')
}
// A few words for a moment, then the row is as it always is.
function say($, words, ms, state = 'said') {
  const turn = row.turn
  show($, { state, words })
  $.clock.after(ms, () => { if (row.turn === turn && row.state === state && row.words === words) show($, { state: 'rest' }) })
}

// ---- What it does

// The app's helper. It is there as soon as Uncrooked is on this Mac.
async function helper($) {
  const home = await $.env.get('HOME')
  const own = `${home}/Library/Application Support/Uncrooked`, inside = 'Contents/Helpers/connect'
  let app = '/Applications/Uncrooked.app'
  try { app = JSON.parse(await $.fs.read(`${own}/row/app.json`)).app || app } catch {} // where it was opened last
  const places = [`${own}/connect/connect`, `${app}/${inside}`, '/Applications/Uncrooked.app/' + inside, `${home}/Applications/Uncrooked.app/${inside}`]
  for (const p of places) if (await $.fs.exists(p)) return p
  return ''
}

// Asks for a recording and follows it. `first` hears the first thing that is said about it.
async function record($, first = () => {}) {
  if (row.asked || row.state === 'starting' || row.state === 'recording') return first({ state: row.asked ? 'starting' : row.state })
  const turn = ++row.turn
  let program = ''
  row.asked = true // a second press while the helper is looked for begins nothing
  try { program = await helper($) } finally { row.asked = false }
  if (!program) {
    const mac = await $.fs.exists('/System/Library/CoreServices/SystemVersion.plist')
    if (mac) say($, '', 30000, 'missing')
    else say($, 'Uncrooked is a Mac app, and this is not a Mac', 9000)
    return first({ state: 'said', words: mac ? `Uncrooked is a Mac app. Get it: ${PAGE}` : 'Uncrooked is a Mac app, and this is not a Mac.' })
  }
  show($, { state: 'starting', things: 0, ending: '' })
  let part = '', last = ''
  try {
    for await (const { stream, text } of $.process.spawn({ argv: [program, 'record'] })) {
      if (stream !== 'stdout') continue
      const lines = (part + text).split('\n')
      part = lines.pop()
      for (const l of lines) {
        const said = JSON.parse(l)
        if (said.state === 'note') void hand($, program, said)
        else if (turn === row.turn) { last = said.state; hear($, said); first(said) } // else a newer one has the row
      }
    }
  } catch { last = '' }
  if (turn !== row.turn || ['sent', 'said', 'rest'].includes(last)) return
  say($, 'That did not work. Try again', 8000)
  first({ state: 'said', words: 'That did not work. Try again.' })
}

function hear($, said) {
  switch (said.state) {
    case 'recording': return show($, { state: 'recording', since: said.start * 1000, things: said.things, take: said.take, used: true })
    case 'thrown': return show($, { state: 'thrown', take: said.take })
    case 'coming': return say($, 'On its way', 12000)
    case 'sent': return say($, said.things ? `Sent, ${count(said.things)}` : 'Sent', 7000)
    case 'said': return say($, said.words, 9000)
    case 'rest': return show($, { state: 'rest' })
  }
}

// Your sentences, as your own message. All of the note lies beside it, for Claude, by a hook of the app's. If this chat is at work, or was stopped and waits for you, it is given back, and the app's own way brings it.
async function hand($, program, { take, chat, text }) {
  let taken = false
  if (!row.busy) try { taken = !(await $.prompt.submit({ text, asUser: true })).drop } catch {}
  if (!taken) await $.process.run([program, 'record', 'back', take, chat])
}

async function done($, how = 'done') {
  if (row.state !== 'recording' || row.ending) return row.state === 'recording'
  // Said at once: the recorder takes a moment to close its film. If it did not hear, it still records, and the buttons come back.
  show($, { ending: how === 'done' ? 'On its way' : 'Thrown away' })
  const { stdout } = await $.process.run([await helper($), 'record', how, row.take])
  if (!stdout.includes('"ok":true') && row.state === 'recording') show($, { ending: '' })
  return true
}

async function undo($) {
  if (row.state === 'thrown') await $.process.run([await helper($), 'record', 'undo', row.take])
}

async function get($) {
  show($, { state: 'rest' })
  await $.process.run(['/usr/bin/open', PAGE])
}

// /record, and /record done. Another plugin, a schedule or a message from elsewhere cannot start one.
async function typed($, e) {
  if (e.origin.kind !== 'composer' && e.origin.kind !== 'sdk') return { text: HERE }
  if (e.args.trim() === 'done') return await done($) ? {} : { text: 'Nothing is being recorded for this chat.' }
  if (row.state === 'recording') return { text: `It is recording. /${row.command} done ends it.` }
  // The app may have to open first. This waits a moment for its answer, the row for all of it.
  const said = await new Promise((first) => { void record($, first); $.clock.after(8000, () => first({ state: 'starting' })) })
  if (row.on && row.looked) return {} // the row says it
  return { text: said.words ?? `Recording for this chat: ${HINT}. /${row.command} done ends it.` }
}

// /record, or the nearest that is free.
async function name($) {
  const description = 'Point at your page in your browser and talk. It lands in this chat', argumentHint = '[done]'
  try { await $.command.register({ name: 'record', description, argumentHint, immediate: true }); row.command = 'record'; return } catch {}
  try { await $.command.register({ name: 'record-page', description, argumentHint, immediate: true }); row.command = 'record-page' } catch {}
}

// ---- Where it stands: only where a page is built

// A server that this chat has just started takes a moment before it can be seen. So it is looked for a few times more, for a minute at most.
function again($, waits, round = ++row.round) {
  const over = () => row.site || row.server || round !== row.round
  if (waits.length && !over()) $.clock.after(waits[0] * 1000, () => { if (!over()) { void look($); again($, waits.slice(1), round) } })
}

async function look($) {
  const home = await $.env.get('HOME'), folder = await $.session.root(), program = await helper($)
  if (folder !== row.folder) Object.assign(row, { folder, site: false, server: false })
  if (!row.site) row.site = await isSite($, folder, home)
  row.used = !program ? false : row.used
  if (program) {
    try {
      const { stdout } = await $.process.run([program, 'row', ...(row.site ? [] : ['--server'])])
      const said = JSON.parse(stdout)
      Object.assign(row, { on: said.on !== false, used: said.used === true, server: said.server === true || row.server })
      if (!row.used && row.command === 'record-page') $.ui.toast('/record is taken here, so Uncrooked answers to /record-page') // until you know it
      if (said.recording && row.state === 'rest') void record($) // one is running: this chat was loaded again meanwhile
    } catch {}
  }
  $.ui.invalidate('ui.render')
}

const CONFIG = /^((vite|next|nuxt|astro|svelte|gatsby|remix|react-router|webpack|rspack|rsbuild|vue|quasar|docusaurus|electron\.vite|tailwind|\.?eleventy)\.config\.\w+|angular\.json|_config\.yml|hugo\.toml|index\.html?|index\.php|artisan|manage\.py|config\.ru|wp-config\.php|theme\.liquid)$/
const SCREEN = /^(react|react-dom|vue|svelte|preact|solid-js|lit|next|nuxt|astro|gatsby|vite|parcel|electron|@angular\/core|@remix-run\/.+|@sveltejs\/kit|@11ty\/eleventy|@docusaurus\/core|three|jquery|alpinejs|htmx\.org)$/
const INSIDE = ['app', 'client', 'dashboard', 'docs', 'frontend', 'landing', 'layout', 'public', 'site', 'src', 'static', 'storefront', 'templates', 'theme', 'ui', 'web', 'website', 'www']

// By the names of its files, and by what package.json builds on. Two folders deep, no further.
async function isSite($, folder, home) {
  if (folder === '/' || folder === home) return false
  const top = await names($, folder), dirs = top.filter((f) => f.kind === 'dir').map((f) => f.name)
  if (await has($, folder, top)) return true
  const next = dirs.filter((d) => INSIDE.includes(d)).map((d) => `${folder}/${d}`)
  for (const d of dirs.filter((d) => d === 'apps' || d === 'packages')) {
    for (const f of (await names($, `${folder}/${d}`)).filter((f) => f.kind === 'dir').slice(0, 12)) next.push(`${folder}/${d}/${f.name}`)
  }
  for (const d of next) if (await has($, d, await names($, d))) return true
  return false
}
async function names($, folder) { try { return await $.fs.list(folder) } catch { return [] } }
async function has($, folder, files) {
  if (files.some((f) => CONFIG.test(f.name))) return true
  if (!files.some((f) => f.name === 'package.json')) return false
  try {
    const { dependencies, devDependencies } = JSON.parse(await $.fs.read(`${folder}/package.json`))
    return Object.keys({ ...dependencies, ...devDependencies }).some((d) => SCREEN.test(d))
  } catch { return false }
}
