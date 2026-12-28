'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { compressText, buildPrompt } = require('../src/compress');
const { makePipeline, route } = require('../src/pipeline');
const { cosine } = require('../src/store');

test('compression removes duplicates, keeps instruction cues (softened v2)', () => {
  const out = compressText('Please note that Paris is in France. Please note that Paris is in France.');
  assert.strictEqual(out, 'Note that Paris is in France.');
  const verbose = compressText('Please note that the answer should be short. Please note that the answer should be short. Explain what an API is.');
  assert.strictEqual(verbose, 'Note that the answer should be short. Explain what an API is.');
});
test('history trimming keeps last 4 turns', () => {
  const history = Array.from({ length: 8 }, (_, i) => ({ role: 'user', content: `turn ${i}` }));
  const { compressed, tokensBefore, tokensAfter } = buildPrompt({ prompt: 'hi', history });
  assert.ok(compressed.includes('4 turns omitted'));
  assert.ok(tokensAfter < tokensBefore);
});
test('router: simple to groq, complex to gemini', () => {
  assert.strictEqual(route('What is the capital of France?').provider, 'groq');
  assert.strictEqual(route('Explain why caching helps and compare strategies').provider, 'gemini');
});
test('cosine similarity', () => {
  assert.ok(Math.abs(cosine([1, 0], [1, 0]) - 1) < 1e-9);
  assert.ok(Math.abs(cosine([1, 0], [0, 1])) < 1e-9);
});
test('pipeline: cache hit on second identical question', async () => {
  const mem = { logs: [], cache: [], save() {},
    addLog(l) { this.logs.push(l); },
    cacheAdd(e) { this.cache.push(e); },
    cacheLookup(emb, th) { const e = this.cache[0]; return e && cosine(emb, e.embedding) >= th ? { entry: e, similarity: 1 } : null; } };
  const p = makePipeline({ store: mem,
    geminiEmbed: async () => [1, 0],
    groqGenerate: async (prompt, opts) => { assert.strictEqual(opts.maxOutputTokens, 96); return { answer: 'Paris', model: 'mock-groq', provider: 'groq', tokensIn: 10, tokensOut: 2, latencyMs: 5 }; },
    geminiGenerate: async () => { throw new Error('should not be called'); } });
  const first = await p.ask({ prompt: 'What is the capital of France?' });
  const second = await p.ask({ prompt: 'What is the capital of France?' });
  assert.strictEqual(first.cacheHit, false);
  assert.strictEqual(second.cacheHit, true);
  assert.strictEqual(second.costUsd, 0);
  assert.strictEqual(first.latencyMs, 5); // provider time only, no pacing
  assert.strictEqual(mem.logs.length, 2);
});
