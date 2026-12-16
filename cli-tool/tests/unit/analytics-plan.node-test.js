const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const SessionAnalyzer = require('../../src/analytics/core/SessionAnalyzer');
const PerformanceMonitor = require('../../src/analytics/utils/PerformanceMonitor');
const { ClaudeAnalytics } = require('../../src/analytics');

const timestamp = new Date().toISOString();
const conversations = [{
  id: 'example',
  messageCount: 1,
  created: timestamp,
  lastModified: timestamp,
  parsedMessages: [{ timestamp, usage: { service_tier: 'standard' } }]
}];

test('transcript service tiers and missing metadata leave the subscription unknown', () => {
  const analyzer = new SessionAnalyzer();
  for (const tier of ['standard', 'premium', undefined]) {
    const data = analyzer.analyzeSessionData([{
      ...conversations[0],
      parsedMessages: [{ timestamp, usage: { service_tier: tier } }]
    }]);
    const timer = analyzer.getSessionTimerData(data);
    assert.equal(data.userPlan.planType, 'unknown');
    assert.equal(data.userPlan.tier, tier ?? null);
    assert.equal(data.userPlan.confidence, 'low');
    assert.equal(data.limits, null);
    assert.equal(timer.hasActiveSession, true);
    assert.equal(timer.planName, 'Unknown');
    assert.equal(timer.messagesEstimate, null);
    assert.equal(timer.monthlySessionsLimit, null);
  }

  const empty = analyzer.analyzeSessionData([]);
  assert.equal(analyzer.getSessionTimerData(empty).planName, 'Unknown');
});

test('manual selections control plan details even if all transcripts say standard', () => {
  const analyzer = new SessionAnalyzer();
  for (const [plan, name] of [
    ['free', 'Free Plan'],
    ['standard', 'Pro Plan'],
    ['max', 'Max Plan (5x)'],
    ['premium', 'Max Plan (20x)']
  ]) {
    const data = analyzer.analyzeSessionData(conversations, null, plan);
    assert.equal(data.userPlan.planType, plan);
    assert.equal(data.userPlan.tier, 'standard');
    assert.equal(analyzer.getSessionTimerData(data).planName, name);
  }
});

test('local analytics API saves, reloads, validates and clears plan selections', async t => {
  t.mock.method(PerformanceMonitor.prototype, 'startMonitoring', () => {});
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cct-analytics-plan-'));
  const settingsPath = path.join(directory, 'analytics-plan.json');
  t.after(async () => {
    await fs.rm(settingsPath, { force: true });
    await fs.rmdir(directory);
  });

  async function startDashboard() {
    const dashboard = new ClaudeAnalytics();
    t.after(() => dashboard.dataCache.cleanup());
    dashboard.subscriptionPlanPath = settingsPath;
    dashboard.data.conversations = conversations;
    dashboard.getClaudeSessionInfo = async () => null;
    await dashboard.loadSubscriptionPlan();

    const server = dashboard.app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    dashboard.port = server.address().port;
    dashboard.setupWebServer();
    t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));

    const url = 'http://127.0.0.1:' + dashboard.port;
    return {
      request: resource => fetch(url + resource),
      getPlan: async () => (await fetch(url + '/api/session/plan')).json(),
      getSession: async () => (await fetch(url + '/api/session/data')).json(),
      setPlan: (planType) => fetch(url + '/api/session/plan', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ planType })
      })
    };
  }

  const first = await startDashboard();
  assert.equal((await first.getPlan()).planType, 'unknown');
  assert.equal((await first.getSession()).timer.planName, 'Unknown');

  const page = await first.request('/');
  assert.equal(page.status, 200);
  const dashboardAsset = (await page.text()).match(/component-url="(\/_astro\/Dashboard\.[^"]+\.js)"/);
  assert.ok(dashboardAsset, 'the served page references the built dashboard');
  const bundle = await first.request(dashboardAsset[1]);
  assert.equal(bundle.status, 200);
  assert.match(await bundle.text(), /Subscription plan/);

  const selection = await first.setPlan('premium');
  assert.equal(selection.status, 200);
  const selectedPlan = await selection.json();
  assert.equal(selectedPlan.planType, 'premium');
  assert.match(selectedPlan.description, /^20x Pro/);
  assert.equal((await first.getSession()).timer.planName, 'Max Plan (20x)');

  for (const invalid of ['team', '__proto__', ['premium'], null]) {
    const response = await first.setPlan(invalid);
    assert.equal(response.status, 400);
    await response.json();
  }
  assert.equal((await first.getPlan()).planType, 'premium');

  const restarted = await startDashboard();
  assert.equal((await restarted.getPlan()).planType, 'premium');
  assert.equal((await restarted.getSession()).timer.planName, 'Max Plan (20x)');
  const cleared = await restarted.setPlan('unknown');
  assert.equal(cleared.status, 200);
  assert.equal((await cleared.json()).planType, 'unknown');
  assert.equal((await restarted.getSession()).limits, null);
  assert.equal(JSON.parse(await fs.readFile(settingsPath, 'utf8')).planType, 'unknown');
});
