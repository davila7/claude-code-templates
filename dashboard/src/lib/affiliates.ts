// Affiliate links: aitmpl.com earns a commission when someone subscribes through
// one of these. Each link is shown labeled ("Affiliate link"), with rel="sponsored",
// only on the company's page and the pages of the components listed here. It never
// changes which components appear, search, ranking, ordering or install commands.

export interface AffiliateLink {
  /** Company slug, as in scripts/companies/{slug}.json. */
  company: string;
  /** Display name of the product. */
  name: string;
  /** The tracked link (https only). */
  url: string;
  /** Call to action shown on the link. */
  label: string;
  /** Catalog ids ('{type}/{path without .md/.json}') whose pages show the link. */
  components: string[];
}

export const AFFILIATE_LINKS: AffiliateLink[] = [
  {
    company: 'firecrawl',
    name: 'Firecrawl',
    url: 'https://firecrawl.link/daniel-avila-arias',
    label: 'Get a Firecrawl API key',
    components: [
      'mcps/devtools/firecrawl',
      'skills/web-data/firecrawl',
      'skills/web-development/firecrawl-scraper',
    ],
  },
];

export const AFFILIATE_REL = 'sponsored noopener noreferrer';

export function affiliateNote(name: string): string {
  return `aitmpl.com earns a commission if you subscribe to ${name} through this link. It does not change which components appear on the site or their order.`;
}

function isHttps(url: string): boolean {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

export function isValidAffiliate(l: AffiliateLink): boolean {
  return isHttps(l.url) && l.label.trim() !== '' && l.name.trim() !== '';
}

// tests/affiliates.test.ts fails CI if an entry of AFFILIATE_LINKS is invalid, so this filter never hides a configured link.
function valid(links: AffiliateLink[]): AffiliateLink[] {
  return links.filter(isValidAffiliate);
}

export function affiliateForCompany(slug: string, links: AffiliateLink[] = AFFILIATE_LINKS): AffiliateLink | null {
  return valid(links).find((l) => l.company === slug) ?? null;
}

/** typePlural = 'mcps', path = 'devtools/firecrawl.json' or 'devtools/firecrawl'. */
export function affiliateForComponent(typePlural: string, path: string, links: AffiliateLink[] = AFFILIATE_LINKS): AffiliateLink | null {
  const id = `${typePlural}/${(path ?? '').replace(/^\/+|\/+$/g, '').replace(/\.(md|json)$/, '')}`;
  return valid(links).find((l) => l.components.includes(id)) ?? null;
}
