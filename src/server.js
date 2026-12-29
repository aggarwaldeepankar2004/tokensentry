'use strict';
const path = require('path');
const express = require('express');
const config = require('./config');
const store = require('./store');
const { makePipeline } = require('./pipeline');

const app = express();
app.set('trust proxy', 1); // Render/hosting proxy: req.ip is the real client
app.use(express.json({ limit: '1mb' }));

// --- Public-demo protection ---------------------------------------------
// TOKENSENTRY_API_KEY (optional): when set, /api/logs and PUT /api/budget
// require header `x-api-key`, and key holders skip the demo rate limits.
// Without a key, /api/ask is rate-limited per IP and globally per day so a
// public link cannot burn the owner's free-tier quota.
const askHits = new Map(); // ip -> [timestamps]
let askDay = { date: '', count: 0 };
function hasValidKey(req) {
  const key = process.env.TOKENSENTRY_API_KEY;
  return Boolean(key) && req.get('x-api-key') === key;
}
function requireKey(req, res, next) {
  if (!process.env.TOKENSENTRY_API_KEY) return next(); // local dev: open
  if (hasValidKey(req)) return next();
  return res.status(401).json({ error: 'x-api-key header required' });
}
function askRateLimit(req, res, next) {
  if (hasValidKey(req)) return next();
  const perHour = parseInt(process.env.DEMO_ASKS_PER_IP_PER_HOUR || '10', 10);
  const perDay = parseInt(process.env.DEMO_ASKS_PER_DAY || '50', 10);
  const today = new Date().toISOString().slice(0, 10);
  if (askDay.date !== today) askDay = { date: today, count: 0 };
  if (askDay.count >= perDay) {
    return res.status(429).json({ error: 'Daily demo limit reached. Try again tomorrow, or run TokenSentry locally from GitHub.' });
  }
  const now = Date.now();
  const hits = (askHits.get(req.ip) || []).filter((t) => now - t < 3600_000);
  if (hits.length >= perHour) {
    return res.status(429).json({ error: `Demo rate limit: ${perHour} questions per hour per visitor. Please wait a bit.` });
  }
  hits.push(now); askHits.set(req.ip, hits); askDay.count += 1;
  return next();
}
app.get('/health', (req, res) => res.json({ ok: true, backend: store.usingMongo() ? 'mongodb' : 'json' }));
app.use(express.static(path.join(__dirname, '..', 'public')));
const pipeline = makePipeline();

app.post('/api/ask', askRateLimit, async (req, res) => {
  const { prompt, history, context } = req.body || {};
  if (!prompt) return res.status(400).json({ error: 'prompt is required' });
  try { res.json(await pipeline.ask({ prompt, history, context })); }
  catch (e) { res.status(502).json({ error: String(e.message || e) }); }
});

function stats(logs, budgetUsd) {
  const by = {};
  for (const l of logs) {
    const k = l.cacheHit ? 'cache' : l.provider;
    by[k] = by[k] || { requests: 0, tokensIn: 0, tokensOut: 0, costUsd: 0, latencyMs: 0, tokensSaved: 0 };
    by[k].requests++; by[k].tokensIn += l.tokensIn; by[k].tokensOut += l.tokensOut;
    by[k].costUsd += l.costUsd; by[k].latencyMs += l.latencyMs; by[k].tokensSaved += l.tokensSaved;
  }
  for (const k of Object.keys(by)) by[k].avgLatencyMs = Math.round(by[k].latencyMs / by[k].requests);
  const total = logs.length;
  const hits = logs.filter((l) => l.cacheHit).length;
  return { totalRequests: total, cacheHits: hits,
    cacheHitRate: total ? +(hits / total).toFixed(3) : 0,
    totalCostUsd: +logs.reduce((s, l) => s + l.costUsd, 0).toFixed(6),
    totalTokensSaved: logs.reduce((s, l) => s + l.tokensSaved, 0),
    avgLatencyMs: total ? Math.round(logs.reduce((s, l) => s + l.latencyMs, 0) / total) : 0,
    budgetUsd: budgetUsd ?? config.dailyBudgetUsd,
    byProvider: by };
}
app.get('/api/stats', async (req, res) => { try { res.json({ backend: store.usingMongo() ? 'mongodb' : 'json', ...stats(await store.getLogs(), await store.getBudget()) }); } catch (e) { res.status(502).json({ error: String(e.message || e) }); } });
app.get('/api/logs', requireKey, async (req, res) => { try { const logs = await store.getLogs(100); res.json(logs.slice().reverse()
  .map(({ prompt, modelUsed, provider, tokensIn, tokensOut, costUsd, latencyMs, cacheHit, tokensSaved, routeReason, createdAt }) =>
    ({ prompt: prompt.slice(0, 120), modelUsed, provider, tokensIn, tokensOut, costUsd, latencyMs, cacheHit, tokensSaved, routeReason, createdAt }))); } catch (e) { res.status(502).json({ error: String(e.message || e) }); } });
app.get('/api/eval/latest', async (req, res) => {
  const runs = await store.getEvalRuns().catch(() => []);
  const run = runs[runs.length - 1];
  if (!run) return res.status(404).json({ error: 'no eval run yet — run: npm run eval' });
  res.json(run);
});
app.put('/api/budget', requireKey, async (req, res) => {
  const budgetUsd = await store.setBudget(Number(req.body?.budgetUsd));
  res.json({ budgetUsd });
});
if (require.main === module) app.listen(config.port, () =>
  console.log(`TokenSentry on http://localhost:${config.port}`));
module.exports = { app, stats, hasValidKey, requireKey, askRateLimit };
