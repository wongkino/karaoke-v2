export function shouldSeekToRoomTime(prevServerTime, nextServerTime) {
  const prev = Number(prevServerTime) || 0;
  const next = Number(nextServerTime) || 0;
  return Math.abs(next - prev) >= 0.75;
}

// Responses and events travel separately, so an older room state can arrive last
export function isStaleVersion(currentVersion, incomingVersion) {
  return (Number(incomingVersion) || 0) < (Number(currentVersion) || 0);
}

export function shouldStopHostPlayback(prevSong, nextSong, isController) {
  return !isController && !!prevSong && !nextSong;
}

export function shouldHostSeek({ prevSongId, nextSongId, prevSeekSeq, nextSeekSeq, currentTime }) {
  if (!nextSongId) return false;
  if (!prevSongId && Number(currentTime) > 0) return true;
  return (Number(nextSeekSeq) || 0) !== (Number(prevSeekSeq) || 0);
}

export function controllerDisplayTime({ currentTime, isPlaying, reportedAt, now }) {
  const base = Number(currentTime) || 0;
  if (!isPlaying) return base;
  const started = Number(reportedAt) || 0;
  const elapsed = Math.max(0, ((Number(now) || 0) - started) / 1000);
  return base + elapsed;
}
