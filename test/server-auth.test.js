'use strict';
const test = require('node:test');
const assert = require('node:assert');

process.env.TOKENSENTRY_API_KEY = 'test-owner-key';
process.env.DEMO_ASKS_PER_IP_PER_HOUR = '2';
const { app } = require('../src/server');

async function withServer(fn) {
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await fn(base); } finally { server.close(); }
}

test('health endpoint responds', async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/health`);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).ok, true);
  });
});

test('logs require owner key when TOKENSENTRY_API_KEY is set', async () => {
  await withServer(async (base) => {
    assert.equal((await fetch(`${base}/api/logs`)).status, 401);
    const ok = await fetch(`${base}/api/logs`, { headers: { 'x-api-key': 'test-owner-key' } });
    assert.equal(ok.status, 200);
  });
});

test('demo ask rate limit kicks in per IP', async () => {
  await withServer(async (base) => {
    // Empty prompt -> 400, but still counts toward the demo limit.
    const ask = () => fetch(`${base}/api/ask`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    });
    assert.equal((await ask()).status, 400);
    assert.equal((await ask()).status, 400);
    assert.equal((await ask()).status, 429);
    // Owner key bypasses the limit.
    const owner = await fetch(`${base}/api/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': 'test-owner-key' },
      body: '{}',
    });
    assert.equal(owner.status, 400);
  });
});
