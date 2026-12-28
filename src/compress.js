'use strict';
// Rule-based prompt compression v2 (iteration 2, softened): whitespace
// normalisation, exact duplicate sentence/line removal, politeness-only
// filler stripping, history trimming. Iteration 1 stripped instruction
// phrases ("please note that", "it is important to note that", ...) and
// verbose-category quality dipped (0.867 vs 0.967 baseline), so v2 keeps
// every instruction/context cue (beginner, short, examples, ...) and only
// removes true redundancy. Explainable and measurable; no LLM call needed.
const FILLER = [
  /\bcould you please\b/gi,
  /\bkindly\b/gi,
  /\bplease\b/gi,
];
function estimateTokens(text) { return Math.ceil((text || '').length / 4); }
function compressText(text) {
  let out = String(text || '').replace(/\r\n/g, '\n');
  for (const re of FILLER) out = out.replace(re, '');
  const seen = new Set(); const lines = [];
  for (const line of out.split('\n')) {
    // Split into sentences so repeated sentences on one line (the verbose
    // eval pattern) dedupe too, keeping the first occurrence verbatim.
    const sentences = line.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) || [];
    const kept = [];
    for (const sentence of sentences) {
      let clean = sentence.replace(/[ \t]+/g, ' ').trim().replace(/^[,;:\s]+/, '');
      if (clean) clean = clean[0].toUpperCase() + clean.slice(1);
      if (!clean) continue;
      const key = clean.toLowerCase().replace(/[^a-z0-9 ]/g, '');
      if (seen.has(key)) continue;
      seen.add(key); kept.push(clean);
    }
    if (kept.length) lines.push(kept.join(' '));
  }
  out = lines.join('\n').replace(/\s+([.,!?;:])/g, '$1').replace(/ {2,}/g, ' ').trim();
  if (out) out = out[0].toUpperCase() + out.slice(1);
  return out;
}
function buildPrompt({ prompt, history = [], context = '' }) {
  const rawParts = [];
  if (context) rawParts.push(context);
  for (const turn of history) rawParts.push(`${turn.role}: ${turn.content}`);
  rawParts.push(prompt);
  const raw = rawParts.join('\n');
  const kept = history.slice(-4);
  const dropped = history.length - kept.length;
  const parts = [];
  if (context) parts.push(compressText(context));
  if (dropped > 0) parts.push(`[Earlier conversation: ${dropped} turns omitted]`);
  for (const turn of kept) parts.push(`${turn.role}: ${compressText(turn.content)}`);
  parts.push(compressText(prompt));
  const compressed = parts.filter(Boolean).join('\n');
  return { raw, compressed,
    tokensBefore: estimateTokens(raw), tokensAfter: estimateTokens(compressed) };
}
module.exports = { compressText, buildPrompt, estimateTokens };
