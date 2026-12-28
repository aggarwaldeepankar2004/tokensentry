'use strict';
// All models are free-tier. Prices below are published list prices used ONLY
// to estimate what the same traffic would cost on paid tiers; actual spend on
// the free tiers used here is $0. The dashboard and eval report label this.
module.exports = {
  port: process.env.PORT || 3000,
  // gemini-2.5-flash retired for new users (API 404, 23 Dec 2026); API suggested this.
  geminiModel: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  geminiEmbedModel: process.env.GEMINI_EMBED_MODEL || 'gemini-embedding-001',
  // Verified in account model list 23 Dec 2026; llama-3.1-8b-instant no longer listed.
  groqModel: process.env.GROQ_MODEL || 'openai/gpt-oss-20b',
  // Iteration 2: cap output on simple (Groq-routed) questions. Iter-1 Groq
  // outputs were <=74 tokens; 96 prevents outliers without truncating normal answers.
  simpleMaxOutputTokens: parseInt(process.env.SIMPLE_MAX_OUTPUT_TOKENS || '96', 10),
  cacheThreshold: parseFloat(process.env.CACHE_THRESHOLD || '0.92'),
  // Groq free-tier guardrails: stay under 10 req/min and 100 req/day.
  groqMinIntervalMs: 6500,
  groqDailyCap: 90,
  geminiMinIntervalMs: 4500,
  embedMinIntervalMs: 1000,
  dailyBudgetUsd: parseFloat(process.env.DAILY_BUDGET_USD || '1'),
  pricingPerMillion: {
    // input / output USD per 1M tokens (list price, for savings estimates)
    gemini: { input: 0.30, output: 2.50 },
    groq: { input: 0.17, output: 0.36 }, // gpt-oss-20b list, Dec 2026
  },
};
