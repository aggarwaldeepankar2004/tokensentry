'use strict';
// Eval: Baseline = raw prompt -> Gemini. With = TokenSentry pipeline.
// Usage: npm run eval | npm run eval -- --questions=120 --require-atlas
//        npm run eval -- --file=scripts/questions-120.json --require-atlas
//        ... --resume (checkpoint, cache not cleared) | --arm=baseline|pipeline
// Groq free ~100/day, self-cap 90/day in providers.js. 120 set worst-case
// Groq routing is designed under cap; checkpoint/resume finishes next day.
require('../src/env');
const fs = require('fs');
const path = require('path');
const providers = require('../src/providers');
const store = require('../src/store');
const { makePipeline, route } = require('../src/pipeline');

function parseArgs(argv) {
  const args = { questions: 50, file: null, requireAtlas: false, resume: false, arm: 'both', out: null };
  for (const a of argv) {
    if (a.startsWith('--questions=')) args.questions = parseInt(a.split('=')[1], 10);
    else if (a.startsWith('--file=')) args.file = a.split('=').slice(1).join('=');
    else if (a === '--require-atlas') args.requireAtlas = true;
    else if (a === '--resume') args.resume = true;
    else if (a.startsWith('--arm=')) args.arm = a.split('=')[1];
    else if (a.startsWith('--out=')) args.out = a.split('=').slice(1).join('=');
    else throw new Error(`unknown arg: ${a}`);
  }
  if (!['both','baseline','pipeline'].includes(args.arm)) throw new Error('--arm must be both|baseline|pipeline');
  if (!args.file && ![50,120].includes(args.questions)) throw new Error('--questions must be 50 or 120 (or --file=...)');
  return args;
}
function loadQuestions(args) {
  const file = args.file ? path.resolve(process.cwd(), args.file)
    : path.join(__dirname, args.questions === 120 ? 'questions-120.json' : 'questions.json');
  const questions = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!args.file && questions.length !== args.questions) throw new Error(`expected ${args.questions} questions, got ${questions.length}`);
  return { file, questions };
}
const estimateGroqCalls = (qs) => qs.filter((q) => route(q.q).provider === 'groq').length;
const score = (a, kw) => kw.filter((k) => (a||'').toLowerCase().includes(k.toLowerCase())).length / kw.length;
const sum = (rows, f) => rows.reduce((s, r) => s + f(r), 0);
const avg = (rows, f) => rows.length ? Math.round(sum(rows, f) / rows.length) : 0;
function armMetrics(rows) {
  return { n: rows.length, tokens: sum(rows,r=>r.tokens), tokensIn: sum(rows,r=>r.tokensIn),
    tokensOut: sum(rows,r=>r.tokensOut), costUsd: +sum(rows,r=>r.costUsd).toFixed(6),
    avgLatencyMs: avg(rows,r=>r.latencyMs),
    quality: rows.length ? +(sum(rows,r=>r.quality)/rows.length).toFixed(3) : 0,
    cacheHits: rows.filter(r=>r.cacheHit).length };
}
function groupMetrics(baseline, withTs, key) {
  return [...new Set([...baseline,...withTs].map(r=>r[key]||'general'))].map((g)=>({
    group: g,
    baseline: armMetrics(baseline.filter(r=>(r[key]||'general')===g)),
    with: armMetrics(withTs.filter(r=>(r[key]||'general')===g)) }));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.requireAtlas) process.env.TOKENSENTRY_REQUIRE_ATLAS = '1';
  const { file, questions } = loadQuestions(args);
  const total = questions.length;
  const groqWorst = estimateGroqCalls(questions);
  console.log(`Questions: ${total} from ${path.basename(file)} | arm=${args.arm} | worst-case Groq calls (all cache misses): ${groqWorst} (self-cap 90/day, free ~100/day)`);
  const backend = await store.verifyBackend(); // fails loudly, no silent JSON
  console.log(`Cache backend: ${backend.backend}` + (backend.vectorIndex
    ? ` | vector index: ${backend.vectorIndex} (${backend.indexStatus}) | db: ${backend.database}` : ' | local JSON store'));
  if (args.requireAtlas && backend.backend !== 'mongodb-atlas') throw new Error('Atlas required but backend is not mongodb-atlas. Aborting.');

  const checkpointFile = path.join(__dirname, '..', 'data', `eval-checkpoint-${total}.json`);
  let checkpoint = { baseline: {}, with: {} };
  if (args.resume && fs.existsSync(checkpointFile)) {
    checkpoint = JSON.parse(fs.readFileSync(checkpointFile, 'utf8'));
    console.log(`Resuming: ${Object.keys(checkpoint.baseline).length} baseline + ${Object.keys(checkpoint.with).length} pipeline rows done. Cache NOT cleared.`);
  } else if (args.arm !== 'baseline') {
    await store.clearCache(); console.log('Cache cleared for a clean pipeline run.');
  }
  const saveCheckpoint = () => { fs.mkdirSync(path.dirname(checkpointFile), { recursive: true });
    fs.writeFileSync(checkpointFile, JSON.stringify(checkpoint, null, 2)); };

  const pipeline = makePipeline();
  const baseline = [], withTs = [];
  for (let i = 0; i < total; i++) {
    const item = questions[i];
    const id = item.id || `q${String(i+1).padStart(3,'0')}`;
    const meta = { id, cat: item.cat, domain: item.domain||'general', source: item.source||'original50', repeatOf: item.repeat_of||null, q: item.q };
    if (args.arm !== 'pipeline') {
      if (checkpoint.baseline[id]) baseline.push(checkpoint.baseline[id]);
      else {
        console.log(`[${i+1}/${total}] baseline (${item.cat}/${meta.domain})`);
        const b = await providers.geminiGenerate(item.q);
        const row = { ...meta, tokens: b.tokensIn+b.tokensOut, tokensIn: b.tokensIn, tokensOut: b.tokensOut,
          costUsd: providers.costUsd('gemini', b.tokensIn, b.tokensOut), latencyMs: b.latencyMs,
          quality: score(b.answer, item.keywords), cacheHit: false };
        baseline.push(row); checkpoint.baseline[id] = row; saveCheckpoint();
      }
    }
    if (args.arm !== 'baseline') {
      if (checkpoint.with[id]) withTs.push(checkpoint.with[id]);
      else {
        console.log(`[${i+1}/${total}] tokensentry (${item.cat}/${meta.domain})`);
        const w = await pipeline.ask({ prompt: item.q }, { source: 'eval' });
        const row = { ...meta, provider: w.provider, cacheHit: w.cacheHit,
          tokens: w.tokensIn+w.tokensOut, tokensIn: w.tokensIn, tokensOut: w.tokensOut,
          costUsd: w.costUsd, latencyMs: w.latencyMs, tokensSaved: w.tokensSaved,
          quality: score(w.answer, item.keywords) };
        withTs.push(row); checkpoint.with[id] = row; saveCheckpoint();
      }
    }
  }
  if (args.arm !== 'both') {
    console.log(`Arm "${args.arm}" done (${total} rows), checkpoint saved. Run other arm with --resume for combined report.`);
    return;
  }
  const metrics = { baseline: armMetrics(baseline),
    with: { ...armMetrics(withTs),
      routedGroq: withTs.filter(r=>r.provider==='groq').length,
      routedGemini: withTs.filter(r=>r.provider==='gemini').length,
      routedCache: withTs.filter(r=>r.provider==='cache').length } };
  metrics.tokenSavingPct = +((1-metrics.with.tokens/metrics.baseline.tokens)*100).toFixed(1);
  metrics.costSavingPct = +((1-metrics.with.costUsd/metrics.baseline.costUsd)*100).toFixed(1);
  const byCategory = groupMetrics(baseline, withTs, 'cat');
  const byDomain = groupMetrics(baseline, withTs, 'domain');
  const bySource = groupMetrics(baseline, withTs, 'source');
  const evalRuns = await store.getEvalRuns().catch(()=>[]);
  const sameSize = evalRuns.filter(r=>r.questionsTotal===total);
  const previous = sameSize[sameSize.length-1] || null;
  const run = { date: new Date().toISOString(), questionsTotal: total, backend,
    cacheStats: { ...store.cacheStats }, groqWorstCaseEstimate: groqWorst,
    metrics, byCategory, byDomain, bySource,
    iteration: previous ? (previous.iteration||1)+1 : 1,
    changes: total===120
      ? '120-question Atlas eval: original 50 (comparable) + 50 new student/office/coding + 20 repeat/paraphrase. Backend verified; $vectorSearch required with --require-atlas.'
      : '50-question eval (original set).',
    limits: 'Free tiers only. Groq <=10/min, 90/day self-cap (free ~100/day); Gemini paced 4.5s. List-price estimates; actual spend $0.',
    rows: { baseline, with: withTs } };
  await store.addEvalRun(run);
  const table = (m) =>
    `| Metric | Baseline (raw -> Gemini) | With TokenSentry |\n|---|---|---|\n` +
    `| Tokens (in+out) | ${m.baseline.tokens} (${m.baseline.tokensIn} in / ${m.baseline.tokensOut} out) | ${m.with.tokens} (${m.with.tokensIn} in / ${m.with.tokensOut} out) |\n` +
    `| Estimated cost (list price) | $${m.baseline.costUsd} | $${m.with.costUsd} |\n` +
    `| Avg latency (provider call time) | ${m.baseline.avgLatencyMs} ms | ${m.with.avgLatencyMs} ms |\n` +
    `| Quality (keyword rubric, 0-1) | ${m.baseline.quality} | ${m.with.quality} |\n\n` +
    `**Token saving: ${m.tokenSavingPct}% | Cost saving: ${m.costSavingPct}% | Cache hits: ${m.with.cacheHits}/${total} | Groq: ${m.with.routedGroq} | Gemini: ${m.with.routedGemini} | Cache: ${m.with.routedCache}**\n`;
  const groupTable = (title, groups) =>
    `\n${title}:\n\n| Group | n | Baseline cost | TokenSentry cost | Cost saving | Baseline tokens | TokenSentry tokens | Cache hits | Baseline latency | TokenSentry latency | Baseline quality | TokenSentry quality |\n|---|---|---|---|---|---|---|---|---|---|---|---|\n` +
    groups.map(({group,baseline:b,with:w}) =>
      `| ${group} | ${b.n} | $${b.costUsd} | $${w.costUsd} | ${b.costUsd?((1-w.costUsd/b.costUsd)*100).toFixed(1):'0.0'}% | ${b.tokens} | ${w.tokens} | ${w.cacheHits} | ${b.avgLatencyMs} ms | ${w.avgLatencyMs} ms | ${b.quality} | ${w.quality} |`).join('\n') + '\n';
  let report = `# TokenSentry - ${total}-question eval report\n\n## Iteration ${run.iteration} - ${run.date}\n\n${run.changes}\n\n${run.limits}\n\n` +
    `Backend: **${backend.backend}**` + (backend.vectorIndex
      ? ` | vector index \`${backend.vectorIndex}\` (${backend.indexStatus}) | $vectorSearch calls: ${store.cacheStats.vectorSearchCalls}, hits: ${store.cacheStats.vectorSearchHits}, linear fallbacks: ${store.cacheStats.linearFallbacks}` : ' | local JSON store (no Atlas)') +
    `\n\n` + table(metrics) + groupTable('Per-category', byCategory) +
    groupTable('Per-domain', byDomain) + groupTable('Per-source (original50 vs new50 vs repeat20)', bySource);
  if (previous && previous.metrics) report += `\n## Previous ${total}-question iteration ${previous.iteration||1} - ${previous.date}\n\n` + table(previous.metrics);
  report += `\nMethod: ${total} fixed questions. Baseline raw prompt -> Gemini. TokenSentry compresses, checks semantic cache (Gemini embeddings, cosine >= 0.92${backend.backend==='mongodb-atlas'?', Atlas $vectorSearch':', local JSON scan'}), routes simple/short to Groq (96-token cap), complex to Gemini. Keyword rubric quality, not human grading. List-price estimates; actual free-tier spend $0.\n`;
  const outFile = args.out ? path.resolve(process.cwd(), args.out)
    : path.join(__dirname, '..', total===120 ? 'EVAL_REPORT_120.md' : 'EVAL_REPORT.md');
  fs.writeFileSync(outFile, report);
  console.log(JSON.stringify({ backend, cacheStats: store.cacheStats, metrics }, null, 2));
  console.log(`Report written to ${outFile}`);
}
if (require.main === module) main().catch((e)=>{ console.error(`\nEVAL FAILED: ${e.message}`); process.exit(1); });
module.exports = { parseArgs, loadQuestions, estimateGroqCalls, armMetrics, groupMetrics, score };
