const { test } = require('node:test');
const assert = require('node:assert/strict');
const { searchLyrics } = require('../src/lyrics-providers');

const SYNCED = '[00:01.00]hi';

// spec: name -> [delayMs, lyrics|null]
function fakeRun(spec, calls) {
  return async (name) => {
    calls.push(name);
    const [delay, lyrics] = spec[name];
    await new Promise((resolve) => setTimeout(resolve, delay));
    return { result: lyrics && { lyrics, source: name }, attempt: { provider: name, found: !!lyrics } };
  };
}

test('a fast synced hit does not contact the other providers', async () => {
  const calls = [];
  const { result } = await searchLyrics(['a', 'b'], fakeRun({ a: [1, SYNCED], b: [1, SYNCED] }, calls), 200);
  assert.equal(result.source, 'a');
  assert.deepEqual(calls, ['a']);
});

test('slow providers overlap instead of adding up', async () => {
  const start = Date.now();
  const spec = { a: [300, null], b: [300, null], c: [300, null], d: [300, SYNCED] };
  const { result, attempts } = await searchLyrics(Object.keys(spec), fakeRun(spec, []), 20);
  assert.equal(result.source, 'd');
  assert.deepEqual(attempts.map((a) => a.provider), ['a', 'b', 'c', 'd']);
  assert.ok(Date.now() - start < 800, 'sequential waiting would take 1200ms');
});

test('priority order is kept even when a later provider answers first', async () => {
  const spec = { a: [80, SYNCED], b: [1, SYNCED] };
  const { result } = await searchLyrics(['a', 'b'], fakeRun(spec, []), 10);
  assert.equal(result.source, 'a');
});

test('plain lyrics are used only when nobody has synced ones', async () => {
  const run = (spec) => searchLyrics(Object.keys(spec), fakeRun(spec, []), 200);
  assert.equal((await run({ a: [1, 'plain'], b: [1, SYNCED] })).result.source, 'b');
  assert.equal((await run({ a: [1, 'plain'], b: [1, null] })).result.source, 'a');
  assert.equal((await run({ a: [1, null] })).result, null);
});
