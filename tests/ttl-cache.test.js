const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createTtlCache } = require('../src/ttl-cache');

test('overlapping and repeated lookups share one load until the entry expires', async () => {
  let clock = 0;
  let loads = 0;
  const cache = createTtlCache({ max: 10, ttlMs: 100, now: () => clock });
  const load = async () => ++loads;
  assert.deepEqual(await Promise.all([cache.fetch('a', load), cache.fetch('a', load)]), [1, 1]);
  clock = 99;
  assert.equal(await cache.fetch('a', load), 1);
  clock = 100;
  assert.equal(await cache.fetch('a', load), 2);
});

test('failures and rejected values are loaded again', async () => {
  const cache = createTtlCache({ max: 10, ttlMs: 100 });
  await assert.rejects(cache.fetch('a', async () => { throw new Error('down'); }), /down/);
  assert.equal(await cache.fetch('a', async () => null, (v) => v !== null), null);
  assert.equal(await cache.fetch('a', async () => 'ok', (v) => v !== null), 'ok');
});

test('the least recently used entry is evicted first', async () => {
  const cache = createTtlCache({ max: 2, ttlMs: 1000 });
  await cache.fetch('a', () => 1);
  await cache.fetch('b', () => 1);
  await cache.fetch('a', () => 2);
  await cache.fetch('c', () => 1);
  assert.equal(await cache.fetch('a', () => 2), 1);
  assert.equal(await cache.fetch('b', () => 2), 2);
});
