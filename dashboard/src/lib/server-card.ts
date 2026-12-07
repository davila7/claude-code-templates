// MCP Server Card (SEP-2127) of a remote MCP server, as scripts/mcp_server_cards.py
// stores it in the component's content file: fetched from <endpoint>/server-card
// when the catalog is generated, validated against the extension's schema and
// compared with the component's endpoint. The page shows it as a seal in the
// About column. Display-only.

export const SERVER_CARD_SPEC_URL = 'https://modelcontextprotocol.io/seps/2127-mcp-server-cards';

export interface ServerCardResult {
  url: string;
  checkedAt: string;
  valid: boolean;
  errors: string[];
  endpointMatches: boolean;
  name: string | null;
  version: string | null;
  title: string | null;
  websiteUrl: string | null;
  repository: string | null;
  protocolVersions: string[];
}

export interface ServerCardSeal {
  /** Valid card whose remotes include the component's endpoint. */
  verified: boolean;
  label: string;
  /** Short facts for the second line: version, newest protocol revision. */
  facts: string[];
}

/** The newest protocol revision (YYYY-MM-DD sorts as text). */
export function newestProtocol(versions: string[]): string | null {
  const dated = versions.filter((v) => /^\d{4}-\d{2}-\d{2}$/.test(v)).sort();
  return dated.length ? dated[dated.length - 1] : null;
}

export function serverCardSeal(card: ServerCardResult): ServerCardSeal {
  const verified = card.valid && card.endpointMatches;
  const label = verified
    ? 'Server Card verified'
    : !card.valid
      ? 'Server Card does not match the spec'
      : 'Server Card points to another endpoint';
  const facts: string[] = [];
  if (card.version) facts.push(`v${card.version.replace(/^v/i, '')}`);
  const proto = newestProtocol(card.protocolVersions ?? []);
  if (proto) facts.push(`MCP ${proto}`);
  return { verified, label, facts };
}

/** Only https card URLs are linked (the generator stores nothing else). */
export function isServerCardResult(v: unknown): v is ServerCardResult {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return typeof o.url === 'string' && o.url.startsWith('https://') && typeof o.valid === 'boolean'
    && typeof o.endpointMatches === 'boolean' && typeof o.checkedAt === 'string';
}
