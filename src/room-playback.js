function bumpSeekSeq(room) {
  room.seekSeq = (Number(room.seekSeq) || 0) + 1;
}

function playAt(room, idx) {
  const nextSong = room.queue[idx];
  const songChanged = !room.currentSong || room.currentIndex !== idx || room.currentSong.id !== nextSong?.id;
  room.currentIndex = idx;
  room.currentSong = nextSong;
  room.isPlaying = true;
  if (songChanged) {
    room.currentTime = 0;
    room.duration = Number(nextSong?.duration) || 0;
    bumpSeekSeq(room);
  }
}

function applySeek(room, time) {
  room.currentTime = Number(time) || 0;
  bumpSeekSeq(room);
}

function applyTimeReport(room, time, duration) {
  const nextTime = Number(time);
  if (Number.isFinite(nextTime) && nextTime >= 0) room.currentTime = nextTime;
  const nextDuration = Number(duration);
  if (Number.isFinite(nextDuration) && nextDuration > 0) room.duration = nextDuration;
}

function resetPlayback(room) {
  room.currentTime = 0;
  room.duration = 0;
  bumpSeekSeq(room);
}

module.exports = { playAt, applySeek, applyTimeReport, resetPlayback };
