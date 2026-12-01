/**
 * Unit Tests for SessionAnalyzer
 * A conversation's tokenUsage is its total, so it must be counted once per
 * conversation, not once per estimated message (issue #1820).
 */

const SessionAnalyzer = require('../../src/analytics/core/SessionAnalyzer');

const TOKEN_USAGE = {
  input_tokens: 1000,
  output_tokens: 2000,
  cache_creation_input_tokens: 3000,
  cache_read_input_tokens: 4000
};
const TOKEN_TOTAL = 10000;

function makeConversation(overrides = {}) {
  const lastModified = new Date(Date.now() - 60 * 60 * 1000); // 1 hour ago
  const created = new Date(lastModified.getTime() - 60 * 60 * 1000); // 2 hours ago
  return {
    id: 'conv-1',
    messageCount: 40,
    created,
    lastModified,
    tokenUsage: { ...TOKEN_USAGE },
    ...overrides
  };
}

describe('SessionAnalyzer', () => {
  let analyzer;

  beforeEach(() => {
    analyzer = new SessionAnalyzer();
  });

  describe('generateEstimatedMessages', () => {
    it('attaches the conversation tokenUsage to the last estimated message only', () => {
      const messages = analyzer.generateEstimatedMessages(makeConversation());

      expect(messages).toHaveLength(40);
      const withUsage = messages.filter(msg => msg.usage);
      expect(withUsage).toHaveLength(1);
      expect(messages[39].usage).toEqual(TOKEN_USAGE);
    });

    it('keeps usage null when the conversation has no tokenUsage', () => {
      const messages = analyzer.generateEstimatedMessages(makeConversation({ tokenUsage: undefined }));

      expect(messages).toHaveLength(40);
      expect(messages.every(msg => msg.usage === null)).toBe(true);
    });
  });

  describe('extractSessions', () => {
    it('counts a 40-message conversation tokenUsage exactly once in its session window', () => {
      const sessions = analyzer.extractSessions([makeConversation()]);

      expect(sessions).toHaveLength(1);
      expect(sessions[0].tokenUsage).toEqual({
        input: 1000,
        output: 2000,
        cacheCreation: 3000,
        cacheRead: 4000,
        total: TOKEN_TOTAL
      });
    });

    it('counts each conversation once when several share a window', () => {
      const sessions = analyzer.extractSessions([
        makeConversation({ id: 'conv-1' }),
        makeConversation({ id: 'conv-2', messageCount: 7 })
      ]);

      expect(sessions).toHaveLength(1);
      expect(sessions[0].tokenUsage.total).toBe(2 * TOKEN_TOTAL);
    });
  });

  describe('extractSessionsFromClaudeInfo', () => {
    function makeClaudeSessionInfo(startTime) {
      return {
        sessionId: 'abcdef1234567890',
        startTime,
        lastUpdate: Date.now(),
        sessionLimit: { nextResetTime: Date.now() + 60 * 60 * 1000, ms: 5 * 60 * 60 * 1000 },
        estimatedTimeRemaining: { ms: 60 * 60 * 1000, isExpired: false },
        sessionDuration: { ms: 4 * 60 * 60 * 1000 }
      };
    }

    it('counts a 40-message conversation tokenUsage exactly once in the current session', () => {
      const conversation = makeConversation();
      const info = makeClaudeSessionInfo(conversation.created.getTime() - 60 * 1000);

      const [session] = analyzer.extractSessionsFromClaudeInfo([conversation], info);

      expect(session.tokenUsage.total).toBe(TOKEN_TOTAL);
      expect(session.tokenUsage.cacheRead).toBe(4000);
    });

    it('counts it once on the recent-activity fallback path too', () => {
      // Estimated messages fall before the session start, so the builder
      // re-creates messages for recently modified conversations.
      const now = Date.now();
      const conversation = makeConversation({
        created: new Date(now - 3 * 60 * 60 * 1000),
        lastModified: new Date(now - 60 * 1000)
      });
      const info = makeClaudeSessionInfo(now - 30 * 1000);
      // lastModified must be after the session start for the fallback to pick it up
      info.startTime = now - 2 * 60 * 1000;

      const [session] = analyzer.extractSessionsFromClaudeInfo([conversation], info);

      expect(session.messages).toHaveLength(40);
      expect(session.tokenUsage.total).toBe(TOKEN_TOTAL);
    });
  });
});
