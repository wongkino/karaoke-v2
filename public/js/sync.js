export function shouldSeekToRoomTime(prevServerTime, nextServerTime) {
  const prev = Number(prevServerTime) || 0;
  const next = Number(nextServerTime) || 0;
  return Math.abs(next - prev) >= 0.75;
}

export function shouldStopHostPlayback(prevSong, nextSong, isController) {
  return !isController && !!prevSong && !nextSong;
}
