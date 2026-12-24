// LRC parsing (no DOM, so it can be unit tested)
function isLyricsMetaLine(text) {
  const t = text.trim();
  // Skip common credit/metadata lines like "詞：黃偉文", "作曲：陳小霞", "演唱：王菲", etc.
  // Require the keyword to be at the start and followed by a colon, so real lyrics like "詞不達意" are not removed.
  return /^(词|詞|曲|編|编|監|监|演唱|歌手|专辑|專輯|album|artist|title|lyrics|composer|music|producer|arranged|mixed|mastered|製作|作词|作詞|作曲|编曲|編曲|监制|監製)\s*[:：]/i.test(t);
}

export function parseLrc(text) {
  const lines = [];
  let offset = 0;
  const timeRegex = /\[(\d{1,2}):(\d{1,2})(?:\.(\d{1,3}))?\]/g;
  const offsetRegex = /\[offset:([+-]?\d+)\]/;
  const offsetMatch = text.match(offsetRegex);
  if (offsetMatch) offset = parseInt(offsetMatch[1], 10);

  for (const rawLine of text.split(/\r?\n/)) {
    const tags = [];
    let m;
    while ((m = timeRegex.exec(rawLine)) !== null) tags.push(m);
    if (!tags.length) {
      const clean = rawLine.replace(/\[[^\]]*\]/g, '').trim();
      if (clean && !isLyricsMetaLine(clean)) lines.push({ time: null, text: clean });
      continue;
    }
    const textPart = rawLine.replace(timeRegex, '').trim();
    if (isLyricsMetaLine(textPart)) continue;
    for (const tag of tags) {
      const min = parseInt(tag[1], 10);
      const sec = parseInt(tag[2], 10);
      const msPart = tag[3] || '0';
      let ms = parseInt(msPart, 10);
      if (msPart.length === 2) ms *= 10;
      else if (msPart.length === 1) ms *= 100;
      const time = ((min * 60 + sec) * 1000 + ms) - offset; // LRC: positive = show earlier
      lines.push({ time, text: textPart });
    }
  }
  const synced = lines.some(l => l.time !== null);
  const sorted = lines
    .filter(l => synced ? l.time !== null : true)
    .sort((a, b) => {
      if (a.time === null) return 1;
      if (b.time === null) return -1;
      return a.time - b.time;
    });
  return { lines: sorted, synced };
}
