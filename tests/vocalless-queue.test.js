const { test } = require('node:test');
const assert = require('node:assert/strict');

test('vocalless queue runs at most the configured number of jobs at once', async () => {
  const { createVocallessQueue } = require('../src/vocalless-queue');
  let running = 0;
  let maxRunning = 0;
  const started = [];
  const queue = createVocallessQueue({
    concurrency: 2,
    runJob: async (id) => {
      started.push(id);
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      await new Promise((resolve) => setTimeout(resolve, 40));
      running -= 1;
      return { ok: true };
    },
  });

  const results = await Promise.all([
    queue.enqueue('aaaaaaaaaaa'),
    queue.enqueue('bbbbbbbbbbb'),
    queue.enqueue('ccccccccccc'),
    queue.enqueue('ddddddddddd'),
  ]);

  assert.equal(maxRunning, 2);
  assert.equal(started.length, 4);
  assert.deepEqual(results.map((r) => r.ok), [true, true, true, true]);
});

test('vocalless queue retries a previously failed id', async () => {
  const { createVocallessQueue } = require('../src/vocalless-queue');
  let attempts = 0;
  const queue = createVocallessQueue({
    concurrency: 1,
    runJob: async () => {
      attempts += 1;
      if (attempts === 1) return { ok: false, error: 'bot check' };
      return { ok: true };
    },
  });

  const first = await queue.enqueue('eeeeeeeeeee');
  assert.equal(first.ok, false);
  assert.equal(queue.getStatus('eeeeeeeeeee').status, 'error');

  const second = await queue.enqueue('eeeeeeeeeee');
  assert.equal(second.ok, true);
  assert.equal(attempts, 2);
  assert.equal(queue.getStatus('eeeeeeeeeee').status, 'ready');
});

test('duplicate enqueue while processing does not start a second job', async () => {
  const { createVocallessQueue } = require('../src/vocalless-queue');
  let starts = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const queue = createVocallessQueue({
    concurrency: 1,
    runJob: async () => {
      starts += 1;
      await gate;
      return { ok: true };
    },
  });

  const first = queue.enqueue('fffffffffff');
  await new Promise((resolve) => setTimeout(resolve, 10));
  const second = queue.enqueue('fffffffffff');
  assert.equal(queue.getStatus('fffffffffff').status, 'processing');
  release();
  await Promise.all([first, second]);
  assert.equal(starts, 1);
});
