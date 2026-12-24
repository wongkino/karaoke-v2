// SQLite persistence for karaoke rooms
const path = require('path');
const Database = require('better-sqlite3');
const fs = require('fs');
const { ROOM_TTL_MS, DATA_DIR } = require('./config');

fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'rooms.db'));
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS rooms (
    code TEXT PRIMARY KEY,
    queue TEXT NOT NULL DEFAULT '[]',
    current_index INTEGER NOT NULL DEFAULT -1,
    current_song TEXT,
    is_playing INTEGER NOT NULL DEFAULT 0,
    current_time REAL NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
`);

try {
  db.exec('ALTER TABLE rooms ADD COLUMN seek_seq INTEGER NOT NULL DEFAULT 0');
} catch (e) {}
try {
  db.exec('ALTER TABLE rooms ADD COLUMN duration REAL NOT NULL DEFAULT 0');
} catch (e) {}

const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I

function generateRoomCode() {
  let code;
  do {
    code = '';
    for (let i = 0; i < 4; i++) code += ROOM_CODE_CHARS[Math.floor(Math.random() * ROOM_CODE_CHARS.length)];
  } while (db.prepare('SELECT 1 FROM rooms WHERE code = ?').get(code));
  return code;
}

function createRoom() {
  const code = generateRoomCode();
  const now = Date.now();
  const expiresAt = now + ROOM_TTL_MS;
  db.prepare(`
    INSERT INTO rooms (code, queue, current_index, current_song, is_playing, current_time, created_at, expires_at)
    VALUES (?, '[]', -1, NULL, 0, 0, ?, ?)
  `).run(code, now, expiresAt);
  return getRoom(code);
}

function getRoom(code) {
  const row = db.prepare('SELECT * FROM rooms WHERE code = ?').get(code);
  if (!row) return null;
  if (Date.now() > row.expires_at) {
    deleteRoom(code);
    return null;
  }
  return {
    code: row.code,
    queue: JSON.parse(row.queue),
    currentIndex: row.current_index,
    currentSong: row.current_song ? JSON.parse(row.current_song) : null,
    isPlaying: !!row.is_playing,
    currentTime: row.current_time,
    duration: row.duration || 0,
    seekSeq: row.seek_seq || 0,
    createdAt: row.created_at,
    expiresAt: row.expires_at
  };
}

function saveRoom(room) {
  db.prepare(`
    UPDATE rooms
    SET queue = ?, current_index = ?, current_song = ?, is_playing = ?, current_time = ?, seek_seq = ?, duration = ?
    WHERE code = ?
  `).run(
    JSON.stringify(room.queue),
    room.currentIndex,
    room.currentSong ? JSON.stringify(room.currentSong) : null,
    room.isPlaying ? 1 : 0,
    room.currentTime,
    Number(room.seekSeq) || 0,
    Number(room.duration) || 0,
    room.code
  );
}

function saveProgress(room) {
  db.prepare('UPDATE rooms SET current_time = ?, duration = ? WHERE code = ?')
    .run(room.currentTime, Number(room.duration) || 0, room.code);
}

// Expired rooms were only removed when someone asked for them
function purgeExpiredRooms() {
  db.prepare('DELETE FROM rooms WHERE expires_at < ?').run(Date.now());
}
purgeExpiredRooms();
setInterval(purgeExpiredRooms, 60 * 60 * 1000).unref();

function deleteRoom(code) {
  db.prepare('DELETE FROM rooms WHERE code = ?').run(code);
}

module.exports = { createRoom, getRoom, saveRoom, saveProgress, deleteRoom };
