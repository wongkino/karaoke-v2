const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sanitizeSong } = require('../src/song');

test('LRC offset tag shifts lyrics earlier when positive', async () => {
  const { parseLrc } = await import('../public/js/lrc.js');
  const { lines } = parseLrc('[offset:500]\n[00:10.00]hello');
  assert.deepEqual(lines, [{ time: 9500, text: 'hello' }]);
});

test('queued songs keep only known fields and reject bad ids', () => {
  const song = sanitizeSong({ id: 'dQw4w9WgXcQ', title: 'a'.repeat(999), extra: 'x' });
  assert.equal(song.title.length, 300);
  assert.equal('extra' in song, false);
  assert.equal(sanitizeSong({ id: '../etc' }), null);
  assert.equal(sanitizeSong(null), null);
});

test('cache pruning removes the least recently used files but keeps the new one', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { pruneCache } = require('../src/cache-limit');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'prune-'));
  ['old', 'mid', 'new'].forEach((id, i) => {
    const file = path.join(dir, `${id}.mp3`);
    fs.writeFileSync(file, Buffer.alloc(10));
    fs.utimesSync(file, 1000 + i, 1000 + i);
  });
  assert.deepEqual(pruneCache(dir, 20, 'old'), ['mid']);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['new.mp3', 'old.mp3']);
  fs.rmSync(dir, { recursive: true, force: true });
});
