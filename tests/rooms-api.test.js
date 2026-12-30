const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'karaoke-api-'));
process.env.DATA_DIR = dataDir;

let server;
let base;

before(async () => {
  server = require('../server').listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.closeAllConnections();
  server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const post = async (url, body = {}) => (await fetch(base + url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})).json();

async function createPlayingRoom() {
  const { code } = await post('/api/rooms');
  await post(`/api/rooms/${code}/queue/add`, { id: 'dQw4w9WgXcQ', title: 'song', duration: 200 });
  const room = await post(`/api/rooms/${code}/control/play`, { index: 0 });
  return { code, room };
}

test('a time report sends a small progress event and is persisted', async () => {
  const { code, room } = await createPlayingRoom();
  const controller = new AbortController();
  const events = await fetch(`${base}/api/rooms/${code}/events`, { signal: controller.signal });
  const reader = events.body.pipeThrough(new TextDecoderStream()).getReader();
  assert.match((await reader.read()).value, /^data: .*"queue"/);

  await post(`/api/rooms/${code}/control/time`, { time: 42.5, duration: 199 });
  const { value } = await reader.read();
  controller.abort();
  assert.match(value, /^event: progress\n/);
  assert.deepEqual(JSON.parse(value.split('data: ')[1]), { currentTime: 42.5, duration: 199, version: room.version });

  const saved = await (await fetch(`${base}/api/rooms/${code}`)).json();
  assert.equal(saved.currentTime, 42.5);
  assert.equal(saved.duration, 199);
  assert.equal(saved.queue.length, 1);
});

test('the version grows with room changes but not with time reports', async () => {
  const { code, room } = await createPlayingRoom();
  await post(`/api/rooms/${code}/control/time`, { time: 5, duration: 200 });
  const paused = await post(`/api/rooms/${code}/control/pause`);
  assert.equal(paused.version, room.version + 1);
  assert.equal(paused.currentTime, 5);
});

test('time reports for unknown rooms return 404', async () => {
  const res = await fetch(`${base}/api/rooms/ZZZZ/control/time`, { method: 'POST' });
  assert.equal(res.status, 404);
});

test('a repeated query parameter does not crash the server', async () => {
  const res = await fetch(`${base}/api/lyrics/search?title=x&source=a&source=b`);
  assert.equal(res.status, 404);
  assert.equal((await fetch(`${base}/`)).status, 200);
});
