const { test } = require('node:test');
const assert = require('node:assert/strict');

test('host seeks only for late join or an explicit remote seek', async () => {
  const { shouldHostSeek } = await import('../public/js/sync.js');
  assert.equal(shouldHostSeek({
    prevSongId: null,
    nextSongId: 'abc',
    prevSeekSeq: 0,
    nextSeekSeq: 0,
    currentTime: 12,
  }), true);
  assert.equal(shouldHostSeek({
    prevSongId: 'abc',
    nextSongId: 'abc',
    prevSeekSeq: 1,
    nextSeekSeq: 2,
    currentTime: 30,
  }), true);
  assert.equal(shouldHostSeek({
    prevSongId: 'abc',
    nextSongId: 'abc',
    prevSeekSeq: 2,
    nextSeekSeq: 2,
    currentTime: 31,
  }), false);
});

test('controller progress follows room time and interpolates while playing', async () => {
  const { controllerDisplayTime } = await import('../public/js/sync.js');
  assert.equal(controllerDisplayTime({
    currentTime: 10,
    isPlaying: false,
    reportedAt: 1000,
    now: 4000,
  }), 10);
  assert.equal(controllerDisplayTime({
    currentTime: 10,
    isPlaying: true,
    reportedAt: 1000,
    now: 3500,
  }), 12.5);
});

test('changing songs resets room playback position and bumps seek sequence', () => {
  const { playAt } = require('../src/room-playback');
  const room = {
    queue: [{ id: 'a', duration: 19 }, { id: 'b', duration: 40 }],
    currentIndex: 0,
    currentSong: { id: 'a', duration: 19 },
    isPlaying: true,
    currentTime: 14,
    seekSeq: 3,
  };
  playAt(room, 1);
  assert.equal(room.currentIndex, 1);
  assert.equal(room.currentSong.id, 'b');
  assert.equal(room.currentTime, 0);
  assert.equal(room.seekSeq, 4);
  assert.equal(room.isPlaying, true);
});

test('resuming the same song keeps the room playback position', () => {
  const { playAt } = require('../src/room-playback');
  const room = {
    queue: [{ id: 'a', duration: 19 }],
    currentIndex: 0,
    currentSong: { id: 'a', duration: 19 },
    isPlaying: false,
    currentTime: 8,
    seekSeq: 2,
  };
  playAt(room, 0);
  assert.equal(room.currentTime, 8);
  assert.equal(room.seekSeq, 2);
  assert.equal(room.isPlaying, true);
});

test('time reports update position without looking like a seek', () => {
  const { applyTimeReport, applySeek } = require('../src/room-playback');
  const room = { currentTime: 4, seekSeq: 1, duration: 0 };
  applyTimeReport(room, 9.5, 19);
  assert.equal(room.currentTime, 9.5);
  assert.equal(room.duration, 19);
  assert.equal(room.seekSeq, 1);
  applySeek(room, 3);
  assert.equal(room.currentTime, 3);
  assert.equal(room.seekSeq, 2);
});
