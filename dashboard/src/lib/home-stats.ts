// Hero counters for the home page (src/pages/index.astro), read at build time.
//
// Every number is a measured value, never an extrapolation: the page is
// prerendered and the catalog and trending workflows dispatch a deploy after
// each daily regeneration, so the counters move once a day with the data.
// A source that fails (no network at build, rate limit) drops its counter
// instead of showing a guess.
//
//   downloads    trending-data.json globalStats.totalDownloads (Supabase,
//                same figure as /trending)
//   mergedPrs    GitHub search: merged pull requests in the repository
//   npmInstalls  api.npmjs.org downloads of the package, summed per year
//                (one point query may span at most 18 months)

export interface HomeStat {
  key: string;
  label: string;
  value: number;
  href?: string;
  title: string;
}

export const REPO = 'davila7/claude-code-templates';
export const NPM_PACKAGE = 'claude-code-templates';
/** First day counted for npm; the package was first published in 2025. */
export const NPM_FROM = '2025-01-01';

const TIMEOUT_MS = 5000;

/** Year-long [start, end] ranges from `from` to `to` (YYYY-MM-DD), inclusive. */
export function yearRanges(from: string, to: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  let year = Number(from.slice(0, 4));
  const last = Number(to.slice(0, 4));
  for (; year <= last; year++) {
    const start = year === Number(from.slice(0, 4)) ? from : `${year}-01-01`;
    const end = year === last ? to : `${year}-12-31`;
    if (start <= end) out.push([start, end]);
  }
  return out;
}

function positive(n: unknown): number | null {
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
}

async function getJson(url: string, headers: Record<string, string> = {}): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers: { accept: 'application/json', ...headers }, signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function npmDownloads(today: string): Promise<number | null> {
  try {
    const parts = await Promise.all(
      yearRanges(NPM_FROM, today).map(([a, b]) =>
        getJson(`https://api.npmjs.org/downloads/point/${a}:${b}/${NPM_PACKAGE}`).then((j) => positive(j?.downloads) ?? 0),
      ),
    );
    return positive(parts.reduce((s, n) => s + n, 0));
  } catch {
    return null;
  }
}

export async function mergedPrs(token = process.env.GITHUB_TOKEN): Promise<number | null> {
  try {
    const q = encodeURIComponent(`repo:${REPO} is:pr is:merged`);
    const headers: Record<string, string> = { 'user-agent': 'aitmpl-dashboard-build' };
    if (token) headers.authorization = `Bearer ${token}`;
    const j = await getJson(`https://api.github.com/search/issues?q=${q}&per_page=1`, headers);
    return positive(j?.total_count);
  } catch {
    return null;
  }
}

/** The counters with a value, in display order. */
export function buildHomeStats(values: { downloads: number | null; mergedPrs: number | null; npmInstalls: number | null }): HomeStat[] {
  const stats: Array<HomeStat | null> = [
    values.downloads ? {
      key: 'downloads',
      label: 'Downloads',
      value: values.downloads,
      href: '/trending',
      title: 'Components installed through the CLI, all time',
    } : null,
    values.mergedPrs ? {
      key: 'mergedPrs',
      label: 'Merged PRs',
      value: values.mergedPrs,
      href: `https://github.com/${REPO}/pulls?q=is%3Apr+is%3Amerged`,
      title: 'Pull requests merged into the repository',
    } : null,
    values.npmInstalls ? {
      key: 'npmInstalls',
      label: 'npm Installs',
      value: values.npmInstalls,
      href: `https://www.npmjs.com/package/${NPM_PACKAGE}`,
      title: `Downloads of the ${NPM_PACKAGE} package on npm since ${NPM_FROM.slice(0, 4)}`,
    } : null,
  ];
  return stats.filter((s): s is HomeStat => Boolean(s));
}
