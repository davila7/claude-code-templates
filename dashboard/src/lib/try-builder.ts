// /try: pick skills, then run them in a Claude Managed Agents session from the
// CLI (`--try --web`) or export them for `ant apply`. The page never calls the
// Anthropic API: credentials stay on the person's computer.
// Keep MAX_SKILLS and PREBUILT_SKILLS in sync with cli-tool/src/managed-agents-try.js.

export const MAX_SKILLS = 20;

export const PREBUILT_SKILLS: Record<string, string> = {
  'document-processing/xlsx': 'xlsx',
  'document-processing/xlsx-official': 'xlsx',
  'document-processing/docx': 'docx',
  'document-processing/docx-official': 'docx',
  'document-processing/pptx': 'pptx',
  'document-processing/pptx-official': 'pptx',
  'document-processing/pdf': 'pdf',
  'document-processing/pdf-official': 'pdf',
};

export const EXPORT_DIR = 'aitmpl-agent';
const CLI = 'npx claude-code-templates@latest';
const PATH_RE = /^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)+$/i;

export interface SkillEntry {
  path: string;
  name: string;
  description: string;
  category: string;
}

/** Skill paths from `?skills=a,b`: valid catalog-looking paths, deduplicated, capped. */
export function parseSkillsParam(value: string | null | undefined): string[] {
  if (!value) return [];
  const out: string[] = [];
  for (const raw of value.split(',')) {
    const p = raw.trim().replace(/\.md$/, '');
    if (PATH_RE.test(p) && !out.includes(p)) out.push(p);
    if (out.length === MAX_SKILLS) break;
  }
  return out;
}

/** Comma list used in `?skills=` and after `--skill`. People paste it into a shell, so anything that is not a catalog-looking path is left out. */
export function skillsParam(paths: string[]): string {
  return paths.filter((p) => PATH_RE.test(p)).join(',');
}

export function webCommand(paths: string[]): string {
  return `${CLI} --try --web --skill ${skillsParam(paths)}`;
}

export function cmaCommand(paths: string[]): string {
  return `${CLI} --to-cma --skill ${skillsParam(paths)}`;
}

export function exportCommands(paths: string[]): string {
  return `${CLI} --try --export ./${EXPORT_DIR} --skill ${skillsParam(paths)}\ncd ${EXPORT_DIR} && ant apply .`;
}

/** Text search over the skill list, by name, then path, then description. Rows whose path the commands would drop are not returned. */
export function searchSkills(skills: SkillEntry[], query: string, limit = 30): SkillEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const scored: { s: SkillEntry; score: number }[] = [];
  for (const s of skills) {
    if (!PATH_RE.test(s.path)) continue;
    const name = s.name.toLowerCase();
    const path = s.path.toLowerCase();
    const desc = (s.description || '').toLowerCase();
    let score = 0;
    let all = true;
    for (const w of words) {
      if (name === w) score += 10;
      else if (name.includes(w)) score += 5;
      else if (path.includes(w)) score += 3;
      else if (desc.includes(w)) score += 1;
      else all = false;
    }
    if (all) scored.push({ s, score });
  }
  scored.sort((a, b) => b.score - a.score || a.s.path.localeCompare(b.s.path));
  return scored.slice(0, limit).map((x) => x.s);
}
