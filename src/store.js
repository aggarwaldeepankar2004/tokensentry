'use strict';
// Storage layer with two backends behind one async interface:
//  - MongoDB (Atlas) when MONGODB_URI is set: cache entries live in the
//    `cache` collection and similarity search uses Atlas $vectorSearch
//    (index `cache_vector_index`, cosine). Logs/eval runs/budget are
//    collections too.
//  - JSON file fallback (data/store.json) with linear cosine scan, so the
//    project runs with zero setup for demos/tests.
// The pipeline only sees cacheLookup/cacheAdd/addLog, so swapping backends
// changes nothing upstream.
require('./env');
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'data', 'store.json');
const VECTOR_INDEX = process.env.MONGO_VECTOR_INDEX || 'cache_vector_index';

let state = { logs: [], cache: [], evalRuns: [], budgetUsd: null };
try { state = { ...state, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch { /* fresh */ }
function save() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(state, null, 2));
}

function cosine(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) { dot += a[i] * b[i]; na += a[i] ** 2; nb += b[i] ** 2; }
  return na && nb ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
}

// --- Mongo backend (lazy connect, only if MONGODB_URI present) ---
let mongoDbPromise = null;
function mongoDb() {
  if (!process.env.MONGODB_URI) return null;
  if (!mongoDbPromise) {
    const { MongoClient } = require('mongodb');
    const client = new MongoClient(process.env.MONGODB_URI);
    mongoDbPromise = client.connect()
      .then(() => client.db(process.env.MONGODB_DB || 'tokensentry'))
      .catch((err) => { mongoDbPromise = null; throw err; });
  }
  return mongoDbPromise;
}
const usingMongo = () => Boolean(process.env.MONGODB_URI);
const requireAtlas = () => process.env.TOKENSENTRY_REQUIRE_ATLAS === '1';
// Counters so an eval can prove which backend actually served cache lookups.
const cacheStats = { vectorSearchCalls: 0, vectorSearchHits: 0, linearFallbacks: 0, jsonLookups: 0 };

async function verifyBackend() {
  if (!usingMongo()) {
    if (requireAtlas()) throw new Error('MONGODB_URI is not set but Atlas is required (--require-atlas). Refusing JSON fallback.');
    return { backend: 'json', vectorIndex: null };
  }
  const db = await mongoDb(); // throws loudly on bad URI / auth / network
  await db.command({ ping: 1 });
  const indexes = await db.collection('cache').listSearchIndexes().toArray().catch((e) => {
    throw new Error(`Atlas connected but cannot list search indexes: ${e.message}`);
  });
  const idx = indexes.find((i) => i.name === VECTOR_INDEX);
  if (!idx) throw new Error(`Atlas vector index "${VECTOR_INDEX}" not found. Run: npm run setup:mongo (then wait ~1 min).`);
  const status = idx.status || (idx.queryable ? 'READY' : 'unknown');
  if (idx.queryable === false) throw new Error(`Atlas vector index "${VECTOR_INDEX}" exists but is not queryable yet (status: ${status}). Wait ~1 minute and retry.`);
  return { backend: 'mongodb-atlas', database: db.databaseName, vectorIndex: VECTOR_INDEX, indexStatus: status };
}

async function ensureVectorIndex(dimensions) {
  const db = await mongoDb();
  if (!db) return { backend: 'json' };
  // Atlas search indexes need the collection to exist first (fresh cluster).
  await db.createCollection('cache').catch((e) => { if (e.codeName !== 'NamespaceExists') throw e; });
  const existing = await db.collection('cache').listSearchIndexes().toArray().catch(() => []);
  if (existing.some((i) => i.name === VECTOR_INDEX)) return { backend: 'mongodb', index: VECTOR_INDEX, existed: true };
  await db.collection('cache').createSearchIndex({
    name: VECTOR_INDEX,
    type: 'vectorSearch',
    definition: { fields: [{ type: 'vector', path: 'embedding', numDimensions: dimensions, similarity: 'cosine' }] },
  });
  return { backend: 'mongodb', index: VECTOR_INDEX, created: true };
}

async function cacheLookup(embedding, threshold) {
  const db = await mongoDb();
  if (!db) {
    if (requireAtlas()) throw new Error('Atlas required but MONGODB_URI unset: refusing JSON cache fallback.');
    cacheStats.jsonLookups += 1;
    let best = null;
    for (const entry of state.cache) {
      const sim = cosine(embedding, entry.embedding);
      if (!best || sim > best.similarity) best = { entry, similarity: sim };
    }
    return best && best.similarity >= threshold ? best : null;
  }
  try {
    cacheStats.vectorSearchCalls += 1;
    const [hit] = await db.collection('cache').aggregate([
      { $vectorSearch: { index: VECTOR_INDEX, path: 'embedding', queryVector: Array.from(embedding), numCandidates: 50, limit: 1 } },
      { $project: { question: 1, answer: 1, modelUsed: 1, hitCount: 1, createdAt: 1, score: { $meta: 'vectorSearchScore' } } },
    ]).toArray();
    // Atlas cosine score is normalised to (1+cos)/2, so convert back.
    if (!hit) return null;
    const similarity = hit.score * 2 - 1;
    if (similarity >= threshold) cacheStats.vectorSearchHits += 1;
    return similarity >= threshold ? { entry: hit, similarity } : null;
  } catch (err) {
    if (requireAtlas()) throw new Error(`Atlas $vectorSearch (index ${VECTOR_INDEX}) failed, refusing silent linear fallback: ${err.message}`);
    cacheStats.linearFallbacks += 1;
    const entries = await db.collection('cache').find({}).toArray();
    let best = null;
    for (const entry of entries) {
      const sim = cosine(embedding, entry.embedding);
      if (!best || sim > best.similarity) best = { entry, similarity: sim };
    }
    return best && best.similarity >= threshold ? best : null;
  }
}

async function cacheAdd(entry) {
  const db = await mongoDb();
  const doc = { ...entry, embedding: Array.from(entry.embedding) };
  if (!db) { state.cache.push(doc); save(); return; }
  await db.collection('cache').insertOne(doc);
}

async function cacheHit(entry) {
  const db = await mongoDb();
  if (!db) { entry.hitCount = (entry.hitCount || 0) + 1; save(); return; }
  if (entry._id) await db.collection('cache').updateOne({ _id: entry._id }, { $inc: { hitCount: 1 } });
}

async function clearCache() {
  const db = await mongoDb();
  if (!db) { state.cache = []; save(); return; }
  await db.collection('cache').deleteMany({});
}

async function addLog(log) {
  const db = await mongoDb();
  if (!db) { state.logs.push(log); save(); return; }
  await db.collection('logs').insertOne({ ...log });
}

async function getLogs(limit = 1000) {
  const db = await mongoDb();
  if (!db) return state.logs.slice(-limit);
  const rows = await db.collection('logs').find({}).sort({ _id: -1 }).limit(limit).toArray();
  return rows.reverse();
}

async function addEvalRun(run) {
  const db = await mongoDb();
  if (!db) { state.evalRuns.push(run); save(); return; }
  await db.collection('evalRuns').insertOne({ ...run });
}

async function getEvalRuns() {
  const db = await mongoDb();
  if (!db) return state.evalRuns;
  return db.collection('evalRuns').find({}).sort({ _id: 1 }).toArray();
}

async function getBudget() {
  const db = await mongoDb();
  if (!db) return state.budgetUsd;
  const doc = await db.collection('settings').findOne({ _id: 'budget' });
  return doc ? doc.budgetUsd : null;
}

async function setBudget(budgetUsd) {
  const db = await mongoDb();
  if (!db) { state.budgetUsd = budgetUsd; save(); return budgetUsd; }
  await db.collection('settings').updateOne({ _id: 'budget' }, { $set: { budgetUsd } }, { upsert: true });
  return budgetUsd;
}

module.exports = {
  state, save, cosine, usingMongo, ensureVectorIndex, verifyBackend, cacheStats, VECTOR_INDEX,
  cacheLookup, cacheAdd, cacheHit, clearCache,
  addLog, getLogs, addEvalRun, getEvalRuns, getBudget, setBudget,
};
