# TokenSentry — 50-question eval report

## Iteration 2 — 2026-12-23T04:16:30.489Z

Iteration 2 fixes: (1) output capped at 96 tokens on simple Groq-routed questions; (2) softened compression (duplicate-sentence removal + politeness filler only, instruction cues kept); (3) latency = provider call time only (embed + generation), pacing waits excluded, like-for-like both arms.

Free tiers only. Groq paced to <=10 req/min with 90/day self-cap; Gemini paced 4.5s between generations. Costs are list-price estimates; actual free-tier spend $0.

| Metric | Baseline (raw → Gemini) | With TokenSentry |
|---|---|---|
| Tokens (in+out) | 12626 (815 in / 11811 out) | 14160 (2021 in / 12139 out) |
| Estimated cost (list price) | $0.029772 | $0.029408 |
| Avg latency (provider call time) | 1257 ms | 1748 ms |
| Quality (keyword rubric, 0–1) | 0.94 | 0.923 |

**Token saving: -12.1% · Cost saving: 1.2% · Cache hits: 5/50 · Routed to Groq: 20 · Routed to Gemini: 25**

Per-category (iteration 2):

| Category | Baseline cost | TokenSentry cost | Baseline quality | TokenSentry quality |
|---|---|---|---|---|
| simple | $0.000934 | $0.000375 | 0.933 | 0.900 |
| complex | $0.018987 | $0.019030 | 0.889 | 0.933 |
| verbose | $0.009142 | $0.009883 | 0.967 | 0.867 |
| repeat | $0.000708 | $0.000120 | 1.000 | 1.000 |

## Iteration 1 — 2026-12-23T04:00:26.102Z (for comparison)

Note: iteration 1 latency included free-tier pacing waits in the TokenSentry arm, so its latency row is not like-for-like; iteration 2 latency excludes pacing in both arms.

| Metric | Baseline (raw → Gemini) | With TokenSentry |
|---|---|---|
| Tokens (in+out) | 12874 (815 in / 12059 out) | 14103 (2046 in / 12057 out) |
| Estimated cost (list price) | $0.030392 | $0.029187 |
| Avg latency (provider call time) | 1379 ms | 4343 ms |
| Quality (keyword rubric, 0–1) | 0.953 | 0.93 |

**Token saving: -9.5% · Cost saving: 4% · Cache hits: 5/50 · Routed to Groq: 20 · Routed to Gemini: 25**

Method: 50 fixed questions (15 simple, 15 complex, 10 verbose, 10 repeat/paraphrase). Baseline sends each raw prompt to Gemini. TokenSentry compresses, checks the semantic cache (Gemini embeddings, cosine ≥ 0.92), routes simple/short questions to Groq (output capped at 96 tokens) and complex ones to Gemini. Models: Gemini gemini-3.5-flash-lite, embeddings gemini-embedding-001, Groq openai/gpt-oss-20b (reasoning_effort low). Token counts come from provider usage metadata. Quality is a fixed expected-keyword rubric, not human grading. Costs are list-price estimates; actual free-tier spend $0.

## Iteration 2 interpretation (added after run, 23 Dec 2026)

- The three fixes were applied, but headline saving did not improve:
  cost saving 1.2% (iteration 1: 4.0%), token saving -12.1% (iteration 1: -9.5%).
  Run-to-run output-length variance in the complex/verbose Gemini categories
  dominates the total; both arms use the same Gemini model there, so small
  differences are mostly sampling noise, not a compression effect.
- Output cap: Groq outputs were 23-74 tokens, all under the 96 cap, so the cap
  bound nothing this run (it is a guardrail against outliers, not a saving here).
  Simple-category cost still fell ~60% vs baseline ($0.000934 -> $0.000375)
  from routing to the cheaper model, despite Groq's ~70 extra input
  tokens/request of provider overhead (simple input: 1,193 via Groq vs 131 via Gemini).
- Softened compression cut verbose input tokens 383 -> 220 (-43%) but verbose
  quality stayed 0.867 vs 0.967 baseline (same as iteration 1), and verbose
  output tokens rose (3,611 -> 3,927), so verbose cost rose slightly.
  The quality dip is therefore not explained by the stripped phrases alone;
  keyword-rubric variance is likely. Quality overall 0.923 vs 0.940 baseline.
- Latency now like-for-like (provider call time only, pacing excluded):
  1,748 ms with TokenSentry vs 1,257 ms baseline. The gap is the extra
  embedding call per question (cache hits averaged ~476 ms, embedding only)
  plus Groq generation time on simple questions.
- Cache: 5/50 hits (5/10 repeat category), repeat-category cost
  $0.000708 -> $0.000120 (-83%).
- Groq usage this eval: 20 requests, paced <=10/min, within 100/day.
  This was the final planned iteration; no further tuning was done.
