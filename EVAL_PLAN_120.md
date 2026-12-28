# TokenSentry — 120-question Atlas Vector Search eval (plan, not results)

No results yet. This is the exact run Deepankar executes on his laptop, where
the MongoDB Atlas password lives in his own `.env`. Never paste the URI,
password, or API keys in chat.

## What changed
- `scripts/questions-120.json`: q001–q050 = original 50 unchanged
  (15 simple / 15 complex / 10 verbose / 10 repeat, for comparability with
  `EVAL_REPORT.md`); q051–q100 = 50 new (20 simple + 30 complex across
  student / office / coding, tagged `domain`); q101–q120 = 20 Hindi/Hinglish
  repeat/paraphrase questions, each tagged `cat:"repeat"` + `repeat_of`
  pointing at the earlier question, placed last so the cache is warm.
- `scripts/eval.js`: `--questions=50|120`, `--file=...`, `--require-atlas`,
  `--resume`, `--arm=both|baseline|pipeline`, `--out=...`. Reports overall +
  per-category + per-domain + per-source cost / tokens / cache hits /
  latency / quality to `EVAL_REPORT_120.md` (50-question report untouched).
- Backend proof: with `--require-atlas` the eval pings Atlas, checks the
  `cache_vector_index` search index exists and is queryable, and aborts
  before any API spend if not. During the run `$vectorSearch` errors abort
  instead of silently falling back to a linear/JSON scan; the report logs
  backend, index name/status, `$vectorSearch` calls/hits and fallbacks.
- `src/env.js`: loads repo-root `.env` (existing env vars win), so the
  commands below work as written. `.env` is gitignored.

## Groq limit — honest note
Groq free tier is ~100 requests/day; the code self-caps at 90/day and paces
≤10/min. A naive 120-question pipeline could exceed that, so the set is
designed with only 20 new simple (Groq-routed) questions and 30 complex
(Gemini-routed): worst case (every repeat misses the cache) is **56 Groq
calls**, under the cap — the eval prints this estimate before starting.
Baseline never uses Groq. If a run still stops (rate limit, laptop sleep),
rerun with `--resume`: completed rows come from
`data/eval-checkpoint-120.json` and the Atlas cache is **not** cleared, so
it can finish the next day. Arms can also be split:
`--arm=baseline` one day, `--arm=pipeline --require-atlas --resume` later.

## Run it (laptop)
```bash
cd tokensentry
npm install
cp .env.example .env
# Edit .env locally: GEMINI_API_KEY, GROQ_API_KEY, and
# MONGODB_URI=mongodb+srv://tokensentry_app:<your-password>@tokensentry.phcnmvd.mongodb.net/?retryWrites=true&w=majority
# (Atlas: Network Access must allow your laptop IP, or 0.0.0.0/0 as set up.)
npm test
npm run setup:mongo     # creates/verifies cache_vector_index; wait ~1 min
npm run eval -- --questions=120 --require-atlas
```
Expected first lines:
```
Questions: 120 from questions-120.json | arm=both | worst-case Groq calls ...: 56 ...
Cache backend: mongodb-atlas | vector index: cache_vector_index (...) | db: tokensentry
Cache cleared for a clean pipeline run.
```
If it stops midway: `npm run eval -- --questions=120 --require-atlas --resume`

## Send back
`EVAL_REPORT_120.md` (or paste its tables) plus the terminal "Cache backend"
line. Do **not** send `.env`. Until that report exists, do not claim Atlas
Vector Search numbers — only that the code path is ready and verified to
fail loudly without Atlas.
