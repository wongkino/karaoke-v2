// Room lifecycle, queue management and playback control routes
const express = require('express');
const { createRoom, getRoom, getProgress } = require('../db');
const { addClient, touchRoom, touchProgress } = require('../sse');
const { sanitizeSong, MAX_QUEUE } = require('../song');
const { playAt, applySeek, applyTimeReport, resetPlayback } = require('../room-playback');

const router = express.Router();

// Middleware: load room by :code or 404
function loadRoom(req, res, next) {
  const room = getRoom(req.params.code.toUpperCase());
  if (!room) return res.status(404).json({ error: 'room not found or expired' });
  req.room = room;
  next();
}

router.post('/', (req, res) => {
  const room = createRoom();
  res.json({ code: room.code, expiresAt: room.expiresAt });
});

router.get('/:code', loadRoom, (req, res) => {
  res.json(req.room);
});

router.get('/:code/events', loadRoom, (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    // no-transform keeps the compression middleware from buffering the stream
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive'
  });
  res.write(`data: ${JSON.stringify(req.room)}\n\n`);
  addClient(req.room.code, res);
});

// --- Queue ---

router.post('/:code/queue/add', loadRoom, (req, res) => {
  const { room } = req;
  const song = sanitizeSong(req.body);
  if (!song) return res.status(400).json({ error: 'invalid song' });
  if (room.queue.length >= MAX_QUEUE) return res.status(400).json({ error: 'queue is full' });
  room.queue.push(song);
  touchRoom(room);
  res.json(room);
});

router.post('/:code/queue/remove', loadRoom, (req, res) => {
  const { room } = req;
  const idx = Number(req.body.index);
  if (!Number.isFinite(idx) || idx < 0 || idx >= room.queue.length) {
    return res.status(400).json({ error: 'invalid index' });
  }
  room.queue.splice(idx, 1);
  if (room.currentIndex === idx) {
    room.currentIndex = -1;
    room.currentSong = null;
    room.isPlaying = false;
    resetPlayback(room);
  } else if (room.currentIndex > idx) {
    room.currentIndex--;
  }
  touchRoom(room);
  res.json(room);
});

router.post('/:code/queue/clear', loadRoom, (req, res) => {
  const { room } = req;
  room.queue = [];
  room.currentIndex = -1;
  room.currentSong = null;
  room.isPlaying = false;
  resetPlayback(room);
  touchRoom(room);
  res.json(room);
});

router.post('/:code/queue/reorder', loadRoom, (req, res) => {
  const { room } = req;
  const from = Number(req.body.from);
  const to = Number(req.body.to);
  if (!Number.isFinite(from) || !Number.isFinite(to)) {
    return res.status(400).json({ error: 'invalid indices' });
  }
  if (from < 0 || from >= room.queue.length || to < 0 || to >= room.queue.length) {
    return res.status(400).json({ error: 'index out of range' });
  }
  if (from === to) return res.json(room);

  const [moved] = room.queue.splice(from, 1);
  room.queue.splice(to, 0, moved);

  if (room.currentIndex === from) {
    room.currentIndex = to;
  } else if (from < room.currentIndex && to >= room.currentIndex) {
    room.currentIndex--;
  } else if (from > room.currentIndex && to <= room.currentIndex) {
    room.currentIndex++;
  }

  touchRoom(room);
  res.json(room);
});

// --- Playback control ---

function startPlayback(room, idx) {
  playAt(room, idx);
  touchRoom(room);
}

router.post('/:code/control/play', loadRoom, (req, res) => {
  const { room } = req;
  const idx = Number(req.body.index);
  if (idx >= 0 && idx < room.queue.length) startPlayback(room, idx);
  res.json(room);
});

router.post('/:code/control/pause', loadRoom, (req, res) => {
  const { room } = req;
  room.isPlaying = false;
  touchRoom(room);
  res.json(room);
});

router.post('/:code/control/next', loadRoom, (req, res) => {
  const { room } = req;
  if (room.queue.length) {
    startPlayback(room, room.currentIndex + 1 >= room.queue.length ? 0 : room.currentIndex + 1);
  }
  res.json(room);
});

router.post('/:code/control/prev', loadRoom, (req, res) => {
  const { room } = req;
  if (room.queue.length) {
    startPlayback(room, room.currentIndex <= 0 ? room.queue.length - 1 : room.currentIndex - 1);
  }
  res.json(room);
});

router.post('/:code/control/seek', loadRoom, (req, res) => {
  const { room } = req;
  applySeek(room, req.body.time);
  touchRoom(room);
  res.json(room);
});

router.post('/:code/control/time', (req, res) => {
  const progress = getProgress(req.params.code.toUpperCase());
  if (!progress) return res.status(404).json({ error: 'room not found or expired' });
  applyTimeReport(progress, req.body.time, req.body.duration);
  touchProgress(progress);
  res.json({ ok: true });
});

module.exports = router;
