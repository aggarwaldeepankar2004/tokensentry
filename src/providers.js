'use strict';
const config = require('./config');
const { apiKey } = require('./credentials');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Simple pacing queues so free-tier rate limits are respected.
const lastCall = { gemini: 0, groq: 0, embed: 0 };
const groqDay = { date: '', count: 0 };
async function pace(kind, minIntervalMs) {
  const wait = lastCall[kind] + minIntervalMs - Date.now();
  if (wait > 0) await sleep(wait);
  lastCall[kind] = Date.now();
}
async function fetchJson(url, options, retries = 4) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { ...options, redirect: 'error' });
    const text = await res.text();
    let data; try { data = JSON.parse(text); } catch { data = { raw: text }; }
    if (res.ok) return data;
    if ((res.status === 429 || res.status >= 500) && attempt < retries) {
      await sleep(Math.min(60000, 5000 * 2 ** attempt));
      continue;
    }
    throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
}

async function geminiGenerate(prompt) {
  await pace('gemini', config.geminiMinIntervalMs);
  const key = await apiKey('gemini');
  const started = Date.now();
  const data = await fetchJson(
    `https://generativelanguage.googleapis.com/v1beta/models/${config.geminiModel}:generateContent`,
    { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 512 } }) });
  const answer = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
  const u = data.usageMetadata || {};
  return { answer, model: config.geminiModel, provider: 'gemini',
    tokensIn: u.promptTokenCount || 0, tokensOut: u.candidatesTokenCount || 0,
    latencyMs: Date.now() - started };
}

async function geminiEmbed(text) {
  await pace('embed', config.embedMinIntervalMs);
  const key = await apiKey('gemini');
  const started = Date.now(); // after pacing: provider call time only
  const data = await fetchJson(
    `https://generativelanguage.googleapis.com/v1beta/models/${config.geminiEmbedModel}:embedContent`,
    { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ content: { parts: [{ text }] } }) });
  const values = data.embedding.values;
  values.latencyMs = Date.now() - started; // excludes pacing wait
  return values;
}

async function groqGenerate(prompt, opts = {}) {
  const today = new Date().toISOString().slice(0, 10);
  if (groqDay.date !== today) { groqDay.date = today; groqDay.count = 0; }
  if (groqDay.count >= config.groqDailyCap) throw new Error('Groq daily self-cap reached');
  await pace('groq', config.groqMinIntervalMs);
  groqDay.count += 1;
  const key = await apiKey('groq');
  const started = Date.now();
  const data = await fetchJson('https://api.groq.com/openai/v1/chat/completions',
    { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'tokensentry/0.1', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: config.groqModel, temperature: 0.2, max_tokens: opts.maxOutputTokens || 512, reasoning_effort: 'low',
        messages: [{ role: 'user', content: prompt }] }) });
  const u = data.usage || {};
  return { answer: data.choices?.[0]?.message?.content || '', model: config.groqModel,
    provider: 'groq', tokensIn: u.prompt_tokens || 0, tokensOut: u.completion_tokens || 0,
    latencyMs: Date.now() - started };
}

function costUsd(provider, tokensIn, tokensOut) {
  const p = config.pricingPerMillion[provider];
  return (tokensIn * p.input + tokensOut * p.output) / 1e6;
}
module.exports = { geminiGenerate, geminiEmbed, groqGenerate, costUsd, groqDay };
