const fs = require('fs-extra');
const { HealthChecker } = require('../../src/health-check');

describe('MCP configuration syntax', () => {
  function check(mcpServers) {
    jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    jest.spyOn(fs, 'readFileSync').mockReturnValue(JSON.stringify({ mcpServers }));
    return new HealthChecker().checkMCPConfigurationSyntax();
  }

  afterEach(() => jest.restoreAllMocks());

  it.each([
    { type: 'http', url: 'https://example.com/mcp' },
    { type: 'streamable-http', url: '${MCP_URL}' },
    { type: 'sse', url: 'http://localhost:3000/sse' },
    { type: 'ws', url: 'wss://example.com/socket' },
    { type: 'stdio', command: 'node', args: ['server.js'] },
    { command: 'npx', env: { DEBUG: '1' } }
  ])('accepts %j', server => {
    expect(check({ server }).status).toBe('pass');
  });

  it.each([
    { type: 'http', command: 'node' },
    { type: 'sse', url: '  ' },
    { type: 'http', url: 42 },
    { url: 'https://example.com/mcp' },
    { type: 'stdio', url: 'https://example.com/mcp' },
    { command: '   ' },
    { command: 42 },
    { command: 'node', args: 'server.js' },
    { command: 'node', env: 'DEBUG=1' }
  ])('rejects %j', server => {
    expect(check({ server }).status).toBe('fail');
  });

  it('counts local and remote servers together in a partial failure', () => {
    expect(check({
      local: { command: 'node' },
      remote: { type: 'http', url: 'https://example.com/mcp' },
      broken: { type: 'sse' }
    })).toEqual({
      status: 'warn',
      message: expect.stringContaining('2/3 MCP servers valid')
    });
  });
});
