import test from 'node:test';
import assert from 'node:assert/strict';
import { isServerCardResult, newestProtocol, serverCardSeal, type ServerCardResult } from '../src/lib/server-card.ts';

const card: ServerCardResult = {
  url: 'https://mcp.aitmpl.com/mcp/server-card', checkedAt: '2026-11-28T21:00:00Z', valid: true, errors: [],
  endpointMatches: true, name: 'com.aitmpl/aitmpl', version: '1.1.0', title: 'aitmpl.com', websiteUrl: null,
  repository: null, protocolVersions: ['2025-11-25', '2026-07-28', '2024-11-05'],
};

test('a valid card on the component endpoint is verified', () => {
  assert.deepEqual(serverCardSeal(card), { verified: true, label: 'Server Card verified', facts: ['v1.1.0', 'MCP 2026-07-28'] });
});

test('an invalid card or another endpoint is not verified', () => {
  assert.equal(serverCardSeal({ ...card, valid: false }).verified, false);
  assert.match(serverCardSeal({ ...card, valid: false }).label, /does not match the spec/);
  assert.match(serverCardSeal({ ...card, endpointMatches: false }).label, /another endpoint/);
});

test('facts skip what the card leaves out', () => {
  assert.deepEqual(serverCardSeal({ ...card, version: null, protocolVersions: [] }).facts, []);
  assert.equal(newestProtocol(['draft', '2025-06-18']), '2025-06-18');
});

test('only well-formed https results are accepted', () => {
  assert.equal(isServerCardResult(card), true);
  assert.equal(isServerCardResult({ ...card, url: 'javascript:alert(1)' }), false);
  assert.equal(isServerCardResult(null), false);
});
