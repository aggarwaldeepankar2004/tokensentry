'use strict';
// One-time: create the Atlas vector search index for the cache collection.
// Usage: MONGODB_URI=... GEMINI_API_KEY=... npm run setup:mongo
// Embedding dimensions are probed from Gemini so the index always matches.
require('../src/env');
const providers = require('../src/providers');
const store = require('../src/store');
(async () => {
  if (!store.usingMongo()) throw new Error('Set MONGODB_URI first (Atlas free cluster connection string)');
  const embedding = await providers.geminiEmbed('dimension probe');
  console.log('embedding dimensions:', embedding.length);
  console.log(await store.ensureVectorIndex(embedding.length));
  console.log(await store.verifyBackend().catch((e)=>`Index created/exists but not queryable yet: ${e.message}`));
  console.log('Index may take ~1 minute to become queryable on Atlas.');
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
