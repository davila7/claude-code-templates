// What this mod, or one it was before, saved under another name. Claude Code keeps what a mod
// stores under the mod's name, so a new name starts empty.
import type { EngineInterface } from 'claude-code'

export type Saved = Record<string, unknown>

/** The files of Claude Code's plugin store that fit one of the names, in the order of those. */
export async function savedAs($: EngineInterface, names: readonly RegExp[]): Promise<Saved[]> {
  // Windows can have a HOME too, that is not where Claude Code keeps its folder.
  const homes = [await $.env.get('USERPROFILE'), await $.env.get('HOME')].filter(Boolean).map(home => `${home}/.claude`)
  const set = await $.env.get('CLAUDE_CONFIG_DIR')
  const found: Saved[] = []
  for (const folder of new Set(set ? [set] : homes)) {
    const store = `${folder}/plugins/store`
    let files: string[] = []
    try {
      files = (await $.fs.list(store)).map(file => file.name)
    } catch {}
    for (const name of names.flatMap(one => files.filter(file => one.test(file)))) {
      try {
        const saved: unknown = JSON.parse(await $.fs.read(`${store}/${name}`))
        if (typeof saved === 'object' && saved !== null) found.push(saved as Saved)
      } catch {}
    }
  }
  return found
}
