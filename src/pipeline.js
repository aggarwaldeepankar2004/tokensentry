'use strict';
const config = require('./config');
const { buildPrompt, estimateTokens } = require('./compress');
const providers = require('./providers');
const store = require('./store');

const COMPLEX = /\b(why|explain|analyse|analyze|compare|design|prove|derive|debug|optimise|optimize|architecture|trade-?off|step by step|reason)\b/i;
// Rule-based router: short + simple -> Groq (fast/cheap); else Gemini.
function route(prompt) {
  const words = prompt.trim().split(/\s+/).length;
  if (words <= 25 && !COMPLEX.test(prompt)) return { provider: 'groq', reason: `short (${words} words), simple` };
  return { provider: 'gemini', reason: COMPLEX.test(prompt) ? 'complexity keyword' : `long (${words} words)` };
}

function makePipeline(deps = {}) {
  const gemini = deps.geminiGenerate || providers.geminiGenerate;
  const groq = deps.groqGenerate || providers.groqGenerate;
  const embed = deps.geminiEmbed || providers.geminiEmbed;
  const st = deps.store || store;

  async function ask({ prompt, history = [], context = '' }, opts = {}) {
    const started = Date.now();
    const { raw, compressed, tokensBefore, tokensAfter } = buildPrompt({ prompt, history, context });
    let embedding = null; let embedLatencyMs = 0;
    if (!opts.skipCache) {
      embedding = await embed(compressed);
      embedLatencyMs = embedding.latencyMs || 0;
      const hit = await st.cacheLookup(embedding, config.cacheThreshold);
      if (hit) {
        if (st.cacheHit) await st.cacheHit(hit.entry);
        const log = { prompt, compressedPrompt: compressed, modelUsed: hit.entry.modelUsed,
          provider: 'cache', tokensIn: 0, tokensOut: 0, costUsd: 0,
          tokensSaved: tokensBefore + estimateTokens(hit.entry.answer),
          latencyMs: embedLatencyMs, cacheHit: true, // provider call time only, no pacing
          similarity: +hit.similarity.toFixed(4), routeReason: 'semantic cache hit',
          createdAt: new Date().toISOString(), source: opts.source || 'api' };
        await st.addLog(log);
        return { answer: hit.entry.answer, ...log };
      }
    }
    const decision = route(compressed);
    let result;
    try {
      result = decision.provider === 'groq'
        ? await groq(compressed, { maxOutputTokens: config.simpleMaxOutputTokens })
        : await gemini(compressed);
    } catch (err) {
      if (decision.provider !== 'groq') throw err;
      result = await gemini(compressed); // Groq limit/error -> fall back to Gemini
      decision.reason += '; Groq unavailable, fell back to Gemini';
    }
    const cost = providers.costUsd(result.provider, result.tokensIn, result.tokensOut);
    // Tokens saved vs sending the raw prompt to the strong model: compression
    // saving on input (measured estimate) — routing/cache savings show in cost.
    const tokensSaved = Math.max(0, tokensBefore - tokensAfter);
    const log = { prompt, compressedPrompt: compressed, modelUsed: result.model,
      provider: result.provider, tokensIn: result.tokensIn, tokensOut: result.tokensOut,
      costUsd: +cost.toFixed(8), tokensSaved,
      // Provider call time only (embed + generation), pacing waits excluded,
      // like-for-like with baseline geminiGenerate latencyMs.
      latencyMs: embedLatencyMs + (result.latencyMs || 0),
      cacheHit: false, similarity: null, routeReason: decision.reason,
      createdAt: new Date().toISOString(), source: opts.source || 'api' };
    await st.addLog(log);
    if (!opts.skipCache && embedding) {
      await st.cacheAdd({ question: compressed, embedding, answer: result.answer,
        modelUsed: result.model, hitCount: 0, createdAt: log.createdAt });
    }
    return { answer: result.answer, ...log };
  }
  return { ask, route };
}
module.exports = { makePipeline, route };
