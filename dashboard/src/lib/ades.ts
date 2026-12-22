// Agentic development environments listed in the sidebar's "ADE plugins" section.
// `live` ones have catalog components (type `ade`, category = slug); the others
// get a page that says what their extension model is until we package plugins.
export interface AdeEntry {
  slug: string;
  name: string;
  href: string;
  status: 'live' | 'soon';
  site: string;
  summary: string;
  extensions: string;
}

export const ADES: AdeEntry[] = [
  {
    slug: 'rex',
    name: 'Rex',
    href: '/ade',
    status: 'live',
    site: 'https://www.superlogical.com/rex',
    summary: 'Terminal workspace for coding agents, on Mac and iPhone.',
    extensions: 'Custom blocks written in Lua (Rex Server 1.1+).',
  },
  {
    slug: 'orca',
    name: 'Orca',
    href: '/ade/orca',
    status: 'soon',
    site: 'https://www.onorca.dev',
    summary: 'Open-source agent IDE that runs Claude Code, Codex and other CLI agents in parallel, each in its own git worktree.',
    extensions: 'Plugins: themes, editors, languages and panels, installed from Orca.',
  },
  {
    slug: 't3',
    name: 'T3 Code',
    href: '/ade/t3',
    status: 'soon',
    site: 'https://t3.codes',
    summary: 'Open-source app to manage local coding agents such as Claude Code and Codex.',
    extensions: 'No public plugin API yet.',
  },
  {
    slug: 'herdr',
    name: 'Herdr',
    href: '/ade/herdr',
    status: 'soon',
    site: 'https://herdr.dev',
    summary: 'Open-source app for running coding agents on any machine you reach over SSH; agents keep running when it closes.',
    extensions: 'Mods and layouts that your agent writes, shared from GitHub repos.',
  },
];

export function adeBySlug(slug: string): AdeEntry | undefined {
  return ADES.find((a) => a.slug === slug);
}
