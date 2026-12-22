const { test } = require('node:test');
const assert = require('node:assert/strict');

test('seek only when the room recorded time changes', async () => {
  const { shouldSeekToRoomTime } = await import('../public/js/sync.js');
  assert.equal(shouldSeekToRoomTime(0, 12), true);
  assert.equal(shouldSeekToRoomTime(12, 12), false);
  assert.equal(shouldSeekToRoomTime(12, 12.2), false);
  assert.equal(shouldSeekToRoomTime(undefined, 0), false);
});

test('clearing the current song requires stopping host playback', async () => {
  const { shouldStopHostPlayback } = await import('../public/js/sync.js');
  assert.equal(shouldStopHostPlayback({ id: 'abc' }, null, false), true);
  assert.equal(shouldStopHostPlayback({ id: 'abc' }, null, true), false);
  assert.equal(shouldStopHostPlayback({ id: 'abc' }, { id: 'abc' }, false), false);
});
