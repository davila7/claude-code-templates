// How many lines of code the project holds. Git counts them, where the project is, and only
// the number of lines comes back: the mod never reads the files itself.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Project } from '../types'
import { CODE_FILES, languageOf } from './languages'
import { homeFolder } from './prompts/keep'

const project = atom({ plugin: 'info-plus', key: 'project' } as const, null as Project | null)

/** Drawn from `shown`, as every figure of the usage page is. */
export async function getProject($: EngineInterface): Promise<Project | null> {
  return read($, project)
}

const LONGEST = 20_000
/** The rest between two counts, and how many times as long as the count itself took. */
const REST = 5000
const SHARE = 20
/** Where git is missing, or a count takes too long, it is tried again after this. */
const LATER = 600_000

// What others wrote and the project only uses, and what is made from the code.
const NOT_OURS = [':(exclude,glob)**/node_modules/**', ':(exclude,icase)*.min.js', ':(exclude,icase)*.min.css']
// Without a repository nothing says what to leave out, so these go by their usual names.
const NOT_CODE = ['.*', 'venv', 'env', '__pycache__', 'site-packages', 'bower_components', 'vendor', 'dist', 'build', 'out', 'target'].map(name => `:(exclude,glob)**/${name}/**`)

const plain = (path: string): string => path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()

/** Whether a folder is the person's own home folder, or holds it: far more than a project. */
const isHome = (folder: string, home: string): boolean => home !== '' && `${plain(home)}/`.startsWith(`${plain(folder)}/`)

/** What git says of each file, as `path NUL lines`, one to a row. */
export function countIn(told: string): Project | null {
  const byLanguage = new Map<string, number>()
  let files = 0
  for (const row of told.split('\n')) {
    const [path = '', lines = ''] = row.split('\0')
    const language = languageOf(path)
    if (language === undefined || !/^\d+$/.test(lines)) continue
    files++
    byLanguage.set(language, (byLanguage.get(language) ?? 0) + Number(lines))
  }
  const [most] = [...byLanguage].sort((a, b) => b[1] - a[1])
  return most ? { lines: [...byLanguage.values()].reduce((a, b) => a + b, 0), files, language: most[0] } : null
}

async function count($: EngineInterface): Promise<Project | null> {
  const folder = await $.session.root()
  const home = await homeFolder($)
  const copy = await $.vcs.detect({ path: folder })
  const isGit = copy?.vcs === 'git'
  const root = isGit ? copy.root : folder
  if (!isGit && isHome(root, home)) return null
  // In a repository, all but what it ignores. Of a home folder that is one, only what is in it.
  const which = isGit ? (isHome(root, home) ? [] : ['--untracked']) : ['--no-index', '--exclude-standard']
  const { exitCode, stdout } = await $.process.run(
    // Every line of every file that is text. Nothing the repository's settings name is run.
    ['git', '-c', 'core.fsmonitor=false', 'grep', ...which, '--no-textconv', '--no-color', '-I', '-c', '-z', '-e', '', '--', ...CODE_FILES, ...NOT_OURS, ...(isGit ? [] : NOT_CODE)],
    { cwd: root, timeoutMs: LONGEST },
  )
  // 1 is for nothing found.
  if (exitCode > 1) throw new Error(`git could not count the lines (${exitCode})`)
  return countIn(stdout)
}

let isDue = true
let isCounting = false
let nextAt = 0

/** The project changed, or may have: it is counted again. `isNew` where there is no count any more. */
export function touchProject(isNew = false): void {
  isDue = true
  if (isNew) nextAt = 0
}

/** Counts the project's lines where that is due, and never so often that it would be felt. */
export async function countProject($: EngineInterface): Promise<void> {
  const from = await $.clock.now()
  if (!isDue || isCounting || from < nextAt) return
  isCounting = true
  isDue = false
  try {
    const counted = await count($)
    await update($, project, () => counted)
    const to = await $.clock.now()
    nextAt = to + Math.max(REST, (to - from) * SHARE)
  } catch {
    // No git, or a project too large: the page goes without.
    isDue = true
    nextAt = (await $.clock.now()) + LATER
  } finally {
    isCounting = false
  }
}
