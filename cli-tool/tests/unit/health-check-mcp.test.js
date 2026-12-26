const fs = require('fs-extra');
const { HealthChecker } = require('../../src/health-check');
const { mcpServers: hosted } = require('../../components/mcps/devtools/safecli.json');

describe('MCP configuration syntax', () => {
  function check(mcpServers) {
    jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    jest.spyOn(fs, 'readFileSync').mockReturnValue(JSON.stringify({ mcpServers }));
    return new HealthChecker().checkMCPConfigurationSyntax();
  }

  afterEach(() => jest.restoreAllMocks());

  it('accepts a hosted HTTP template without a local command', () => {
    expect(check(hosted).status).toBe('pass');
  });

  it('accepts HTTP, SSE and local servers together', () => {
    const result = check({
      ...hosted,
      events: { type: 'sse', url: 'http://localhost:9000/sse' },
      local: { command: 'node', args: ['server.js'] }
    });
    expect(result.status).toBe('pass');
    expect(result.message).toContain('All 3');
  });

  it.each([
    { type: 'http' },
    { type: 'sse', url: '   ' },
    { type: 'http', url: 42 },
    { type: 'http', url: 'not a URL' },
    { type: 'http', url: 'file:///tmp/test' },
    { type: 'stdio', url: 'https://example.com/mcp' },
    { url: 'https://example.com/mcp' },
    { command: 'node', args: 'server.js' }
  ])('rejects malformed configuration %j', server => {
    expect(check({ bad: server }).status).toBe('fail');
  });

  it('counts only the invalid server in a mixed project', () => {
    const result = check({ ...hosted, broken: { type: 'stdio' } });
    expect(result.status).toBe('warn');
    expect(result.message).toContain('1/2 MCP servers valid');
  });
});
