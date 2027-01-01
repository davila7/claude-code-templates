import { describe, expect, it } from 'vitest';
import server from '../server.json';
import { serverCard } from '../src/server-card';

describe('server.json (official MCP Registry)', () => {
  it('matches the Server Card', () => {
    const card = serverCard('https://mcp.aitmpl.com');
    for (const key of ['name', 'title', 'description', 'version', 'websiteUrl', 'repository', 'icons'] as const) {
      expect(server[key]).toEqual(card[key]);
    }
    expect(server.remotes).toEqual(card.remotes.map(({ type, url }) => ({ type, url })));
  });
});
