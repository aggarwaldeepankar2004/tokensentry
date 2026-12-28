'use strict';
const test = require('node:test');
const assert = require('node:assert');
const orig = require('../scripts/questions.json');
const q120 = require('../scripts/questions-120.json');
const { parseArgs, loadQuestions, estimateGroqCalls } = require('../scripts/eval');

test('120 set: original 50 first, unchanged, then 50 new + 20 repeats', () => {
  assert.strictEqual(q120.length, 120);
  q120.slice(0, 50).forEach((q, i) => {
    assert.strictEqual(q.q, orig[i].q); assert.strictEqual(q.cat, orig[i].cat);
    assert.deepStrictEqual(q.keywords, orig[i].keywords); assert.strictEqual(q.source, 'original50');
  });
  assert.strictEqual(q120.filter(q=>q.source==='new50').length, 50);
  assert.strictEqual(q120.filter(q=>q.source==='repeat20').length, 20);
  const domains = new Set(q120.slice(50,100).map(q=>q.domain));
  assert.deepStrictEqual([...domains].sort(), ['coding','office','student']);
});
test('repeats are tagged and point at an earlier question', () => {
  const ids = new Set();
  for (const q of q120) {
    if (q.cat === 'repeat') { assert.ok(q.repeat_of, q.id); assert.ok(ids.has(q.repeat_of), `${q.id} -> ${q.repeat_of}`); }
    assert.ok(q.keywords.length >= 1); ids.add(q.id);
  }
  assert.strictEqual(ids.size, 120);
});
test('worst-case Groq routing for 120 stays under 90/day self-cap', () => {
  const worst = estimateGroqCalls(q120);
  assert.ok(worst <= 90, `worst-case Groq ${worst} > 90`);
});
test('eval args: --questions=120 --require-atlas --resume', () => {
  const a = parseArgs(['--questions=120','--require-atlas','--resume']);
  assert.strictEqual(a.questions, 120); assert.strictEqual(a.requireAtlas, true); assert.strictEqual(a.resume, true);
  assert.strictEqual(loadQuestions(a).questions.length, 120);
  assert.throws(() => parseArgs(['--questions=99']));
});
