'use strict';
// 50-question eval: Baseline = raw prompt -> Gemini only.
// With = TokenSentry pipeline (compression + semantic cache + routing).
// Quality = fixed keyword rubric (fraction of expected keywords present).
// Groq pacing/caps are enforced in providers.js (<=10/min, <=90/day self-cap).
const fs = require('fs');
const path = require('path');
const questions = require('./questions.json');
const providers = require('../src/providers');
const store = require('../src/store');
const { makePipeline } = require('../src/pipeline');

const score = (answer, keywords) => {
  const a = (answer || '').toLowerCase();
  return keywords.filter((k) => a.includes(k)).length / keywords.length;
};
const sum = (rows, f) => rows.reduce((s, r) => s + f(r), 0);
const avg = (rows, f) => Math.round(sum(rows, f) / rows.length);

async function main() {
  if (questions.length !== 50) throw new Error(`expected 50 questions, got ${questions.length}`);
  await store.clearCache();
  const pipeline = makePipeline();
  const baseline = [], withTs = [];
  for (let i = 0; i < questions.length; i++) {
    const { cat, q, keywords } = questions[i];
    console.log(`[${i + 1}/50] baseline (${cat})`);
    const b = await providers.geminiGenerate(q);
    baseline.push({ cat, q, tokens: b.tokensIn + b.tokensOut, tokensIn: b.tokensIn, tokensOut: b.tokensOut,
      costUsd: providers.costUsd('gemini', b.tokensIn, b.tokensOut), latencyMs: b.latencyMs,
      quality: score(b.answer, keywords) });
    console.log(`[${i + 1}/50] tokensentry (${cat})`);
    const w = await pipeline.ask({ prompt: q }, { source: 'eval' });
    withTs.push({ cat, q, provider: w.provider, cacheHit: w.cacheHit,
      tokens: w.tokensIn + w.tokensOut, tokensIn: w.tokensIn, tokensOut: w.tokensOut,
      costUsd: w.costUsd, latencyMs: w.latencyMs, tokensSaved: w.tokensSaved,
      quality: score(w.answer, keywords) });
  }
  const metrics = {
    baseline: { tokens: sum(baseline, r => r.tokens), tokensIn: sum(baseline, r => r.tokensIn),
      tokensOut: sum(baseline, r => r.tokensOut), costUsd: +sum(baseline, r => r.costUsd).toFixed(6),
      avgLatencyMs: avg(baseline, r => r.latencyMs), quality: +(sum(baseline, r => r.quality) / 50).toFixed(3) },
    with: { tokens: sum(withTs, r => r.tokens), tokensIn: sum(withTs, r => r.tokensIn),
      tokensOut: sum(withTs, r => r.tokensOut), costUsd: +sum(withTs, r => r.costUsd).toFixed(6),
      avgLatencyMs: avg(withTs, r => r.latencyMs), quality: +(sum(withTs, r => r.quality) / 50).toFixed(3),
      cacheHits: withTs.filter(r => r.cacheHit).length,
      routedGroq: withTs.filter(r => r.provider === 'groq').length,
      routedGemini: withTs.filter(r => r.provider === 'gemini').length },
  };
  metrics.tokenSavingPct = +((1 - metrics.with.tokens / metrics.baseline.tokens) * 100).toFixed(1);
  metrics.costSavingPct = +((1 - metrics.with.costUsd / metrics.baseline.costUsd) * 100).toFixed(1);
  const evalRuns = await store.getEvalRuns(); const previous = evalRuns[evalRuns.length - 1] || null;
  const run = { date: new Date().toISOString(), questionsTotal: 50, metrics,
    iteration: previous ? (previous.iteration || 1) + 1 : 1,
    changes: 'Iteration 2 fixes: (1) output capped at 96 tokens on simple Groq-routed questions; ' +
      '(2) softened compression (duplicate-sentence removal + politeness filler only, instruction cues kept); ' +
      '(3) latency = provider call time only (embed + generation), pacing waits excluded, like-for-like both arms.',
    limits: 'Free tiers only. Groq paced to <=10 req/min with 90/day self-cap; Gemini paced 4.5s between generations. Costs are list-price estimates; actual free-tier spend $0.',
    rows: { baseline, with: withTs } };
  await store.addEvalRun(run);
  const table = (m) =>
    `| Metric | Baseline (raw \u2192 Gemini) | With TokenSentry |\n|---|---|---|\n` +
    `| Tokens (in+out) | ${m.baseline.tokens} (${m.baseline.tokensIn} in / ${m.baseline.tokensOut} out) | ${m.with.tokens} (${m.with.tokensIn} in / ${m.with.tokensOut} out) |\n` +
    `| Estimated cost (list price) | $${m.baseline.costUsd} | $${m.with.costUsd} |\n` +
    `| Avg latency (provider call time) | ${m.baseline.avgLatencyMs} ms | ${m.with.avgLatencyMs} ms |\n` +
    `| Quality (keyword rubric, 0\u20131) | ${m.baseline.quality} | ${m.with.quality} |\n\n` +
    `**Token saving: ${m.tokenSavingPct}% \u00b7 Cost saving: ${m.costSavingPct}% \u00b7 ` +
    `Cache hits: ${m.with.cacheHits}/50 \u00b7 Routed to Groq: ${m.with.routedGroq} \u00b7 ` +
    `Routed to Gemini: ${m.with.routedGemini}**\n`;
  const catRows = ['simple', 'complex', 'verbose', 'repeat'].map((cat) => {
    const b = baseline.filter(r => r.cat === cat), w = withTs.filter(r => r.cat === cat);
    const q = (rows) => (sum(rows, r => r.quality) / rows.length).toFixed(3);
    return `| ${cat} | $${sum(b, r => r.costUsd).toFixed(6)} | $${sum(w, r => r.costUsd).toFixed(6)} | ${q(b)} | ${q(w)} |`;
  }).join('\n');
  let report = `# TokenSentry \u2014 50-question eval report\n\n` +
    `## Iteration ${run.iteration} \u2014 ${run.date}\n\n${run.changes}\n\n${run.limits}\n\n` +
    table(metrics) +
    `\nPer-category (iteration ${run.iteration}):\n\n` +
    `| Category | Baseline cost | TokenSentry cost | Baseline quality | TokenSentry quality |\n|---|---|---|---|---|\n${catRows}\n`;
  if (previous) {
    report += `\n## Iteration ${previous.iteration || 1} \u2014 ${previous.date} (for comparison)\n\n` +
      `Note: iteration 1 latency included free-tier pacing waits in the TokenSentry arm, so its ` +
      `latency row is not like-for-like; iteration ${run.iteration} latency excludes pacing in both arms.\n\n` +
      table(previous.metrics);
  }
  report += `\nMethod: 50 fixed questions (15 simple, 15 complex, 10 verbose, 10 repeat/paraphrase). ` +
    `Baseline sends each raw prompt to Gemini. TokenSentry compresses, checks the semantic cache ` +
    `(Gemini embeddings, cosine \u2265 0.92), routes simple/short questions to Groq (output capped at 96 tokens) ` +
    `and complex ones to Gemini. Models: Gemini gemini-3.5-flash-lite, embeddings gemini-embedding-001, ` +
    `Groq openai/gpt-oss-20b (reasoning_effort low). Token counts come from provider usage metadata. ` +
    `Quality is a fixed expected-keyword rubric, not human grading. Costs are list-price estimates; ` +
    `actual free-tier spend $0.\n`;
  fs.writeFileSync(path.join(__dirname, '..', 'EVAL_REPORT.md'), report);
  console.log(JSON.stringify(metrics, null, 2));
}
main().catch((e) => { console.error(e); process.exit(1); });
