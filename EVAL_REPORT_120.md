# TokenSentry - 120-question eval report

## Iteration 1 - 2026-12-28T08:36:39.747Z

120-question Atlas eval: original 50 (comparable) + 50 new student/office/coding + 20 repeat/paraphrase. Backend verified; $vectorSearch required with --require-atlas.

Free tiers only. Groq <=10/min, 90/day self-cap (free ~100/day); Gemini paced 4.5s. List-price estimates; actual spend $0.

Backend: **mongodb-atlas** | vector index `cache_vector_index` (READY) | $vectorSearch calls: 120, hits: 8, linear fallbacks: 0

| Metric | Baseline (raw -> Gemini) | With TokenSentry |
|---|---|---|
| Tokens (in+out) | 34590 (1614 in / 32976 out) | 36858 (4979 in / 31879 out) |
| Estimated cost (list price) | $0.082924 | $0.076143 |
| Avg latency (provider call time) | 1631 ms | 1934 ms |
| Quality (keyword rubric, 0-1) | 0.913 | 0.897 |

**Token saving: -6.6% | Cost saving: 8.2% | Cache hits: 8/120 | Groq: 51 | Gemini: 61 | Cache: 8**

Per-category:

| Group | n | Baseline cost | TokenSentry cost | Cost saving | Baseline tokens | TokenSentry tokens | Cache hits | Baseline latency | TokenSentry latency | Baseline quality | TokenSentry quality |
|---|---|---|---|---|---|---|---|---|---|---|---|
| simple | 35 | $0.002984 | $0.000958 | 67.9% | 1453 | 4125 | 0 | 858 ms | 960 ms | 0.914 | 0.9 |
| complex | 45 | $0.057339 | $0.057289 | 0.1% | 23491 | 23471 | 0 | 2320 ms | 3033 ms | 0.889 | 0.926 |
| verbose | 10 | $0.009352 | $0.009761 | -4.4% | 4078 | 4098 | 0 | 2025 ms | 2452 ms | 0.9 | 0.9 |
| repeat | 30 | $0.013249 | $0.008135 | 38.6% | 5568 | 5164 | 8 | 1366 ms | 1248 ms | 0.95 | 0.85 |

Per-domain:

| Group | n | Baseline cost | TokenSentry cost | Cost saving | Baseline tokens | TokenSentry tokens | Cache hits | Baseline latency | TokenSentry latency | Baseline quality | TokenSentry quality |
|---|---|---|---|---|---|---|---|---|---|---|---|
| general | 59 | $0.03583 | $0.032042 | 10.6% | 15140 | 15861 | 7 | 1546 ms | 1725 ms | 0.932 | 0.89 |
| student | 21 | $0.016421 | $0.015603 | 5.0% | 6784 | 7509 | 0 | 1664 ms | 2328 ms | 0.929 | 0.929 |
| office | 18 | $0.014722 | $0.014211 | 3.5% | 6077 | 6579 | 0 | 1891 ms | 2209 ms | 0.852 | 0.87 |
| coding | 22 | $0.015951 | $0.014287 | 10.4% | 6589 | 6909 | 1 | 1614 ms | 1894 ms | 0.894 | 0.909 |

Per-source (original50 vs new50 vs repeat20):

| Group | n | Baseline cost | TokenSentry cost | Cost saving | Baseline tokens | TokenSentry tokens | Cache hits | Baseline latency | TokenSentry latency | Baseline quality | TokenSentry quality |
|---|---|---|---|---|---|---|---|---|---|---|---|
| original50 | 50 | $0.030117 | $0.029326 | 2.6% | 12764 | 14141 | 5 | 1506 ms | 1789 ms | 0.927 | 0.93 |
| new50 | 50 | $0.040226 | $0.038801 | 3.5% | 16600 | 18091 | 0 | 1736 ms | 2242 ms | 0.893 | 0.913 |
| repeat20 | 20 | $0.012581 | $0.008016 | 36.3% | 5226 | 4626 | 3 | 1680 ms | 1525 ms | 0.925 | 0.775 |

Method: 120 fixed questions. Baseline raw prompt -> Gemini. TokenSentry compresses, checks semantic cache (Gemini embeddings, cosine >= 0.92, Atlas $vectorSearch), routes simple/short to Groq (96-token cap), complex to Gemini. Keyword rubric quality, not human grading. List-price estimates; actual free-tier spend $0.
