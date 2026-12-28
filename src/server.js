'use strict';
const path = require('path');
const express = require('express');
const config = require('./config');
const store = require('./store');
const { makePipeline } = require('./pipeline');

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));
const pipeline = makePipeline();

app.post('/api/ask', async (req, res) => {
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
app.get('/api/logs', async (req, res) => { try { const logs = await store.getLogs(100); res.json(logs.slice().reverse()
  .map(({ prompt, modelUsed, provider, tokensIn, tokensOut, costUsd, latencyMs, cacheHit, tokensSaved, routeReason, createdAt }) =>
    ({ prompt: prompt.slice(0, 120), modelUsed, provider, tokensIn, tokensOut, costUsd, latencyMs, cacheHit, tokensSaved, routeReason, createdAt }))); } catch (e) { res.status(502).json({ error: String(e.message || e) }); } });
app.get('/api/eval/latest', async (req, res) => {
  const runs = await store.getEvalRuns().catch(() => []);
  const run = runs[runs.length - 1];
  if (!run) return res.status(404).json({ error: 'no eval run yet — run: npm run eval' });
  res.json(run);
});
app.put('/api/budget', async (req, res) => {
  const budgetUsd = await store.setBudget(Number(req.body?.budgetUsd));
  res.json({ budgetUsd });
});
if (require.main === module) app.listen(config.port, () =>
  console.log(`TokenSentry on http://localhost:${config.port}`));
module.exports = { app, stats };
