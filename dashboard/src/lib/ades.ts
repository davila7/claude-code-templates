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
  /** Inner SVG (24x24, stroke currentColor), drawn in the site's line style after the ADE's own logo. */
  icon: string;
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
    icon: `<path d="M8.5 19.5c-2.5-.6-4-2.9-4-5.6 0-.5 0-1 .1-1.5L3.4 11.6l1.6-.7-.8-1.5 1.7-.3-.2-1.7 1.6.3.5-1.6 1.3 1c1.2-1.4 3-2.1 5-2.1 3.9 0 7 2.3 7 5.3 0 2-1.6 3.4-3.9 3.4h-3.6c-.8 0-1.4.6-1.4 1.4v.8"/><path d="M14.6 13.3h2.4"/><circle cx="10.8" cy="10.6" r="1"/>`,
  },
  {
    slug: 'orca',
    name: 'Orca',
    href: '/ade/orca',
    status: 'soon',
    site: 'https://www.onorca.dev',
    summary: 'Open-source agent IDE that runs Claude Code, Codex and other CLI agents in parallel, each in its own git worktree.',
    extensions: 'Plugins: themes, editors, languages and panels, installed from Orca.',
    icon: `<path d="M3 13.5c2.6 3.2 7.6 4 11.4 1.9L21 11.5c-2.6-1.4-5.6-1.3-8 .1L9.4 13.7C7.3 14.9 4.8 14.8 3 13.5z"/><path d="M10.3 13.2 11.5 6l2.3 5.4"/><path d="M5.8 15.6l1.6 1.9"/>`,
  },
  {
    slug: 't3',
    name: 'T3 Code',
    href: '/ade/t3',
    status: 'soon',
    site: 'https://t3.codes',
    summary: 'Open-source app to manage local coding agents such as Claude Code and Codex.',
    extensions: 'No public plugin API yet.',
    icon: `<path d="M3.5 6.5h8M7.5 6.5v11"/><path d="M13.5 6.5h6l-3.5 4.3c2.2 0 3.7 1.4 3.7 3.4 0 2-1.7 3.5-3.9 3.5-1.5 0-2.8-.7-3.4-1.8"/>`,
  },
  {
    slug: 'herdr',
    name: 'Herdr',
    href: '/ade/herdr',
    status: 'soon',
    site: 'https://herdr.dev',
    summary: 'Open-source app for running coding agents on any machine you reach over SSH; agents keep running when it closes.',
    extensions: 'Mods and layouts that your agent writes, shared from GitHub repos.',
    icon: `<path d="M12.5 5.2a5 5 0 1 1 1.6 9.6 3 3 0 1 1 .4-5.9"/><path d="M12 5.5C8 5.5 4.5 8.2 3.5 12l-.5 3.5c-.2 1.6.8 3 2.3 3h3.2c1.6 0 2.9-1 3.4-2.5"/><path d="M6 12.5l1.5 1-1.5 1M9 14.6h1.5"/>`,
  },
];

export function adeBySlug(slug: string): AdeEntry | undefined {
  return ADES.find((a) => a.slug === slug);
}

export function adeIconSvg(ade: AdeEntry): string {
  return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ade.icon}</svg>`;
}
