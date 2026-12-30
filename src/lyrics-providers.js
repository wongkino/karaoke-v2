// Lyrics provider implementations and orchestration
const { BROWSER_UA } = require('./config');
const { createTtlCache } = require('./ttl-cache');

const TIMEOUT_MS = 6000;
const HEDGE_MS = 1200;
// One slow provider must not stall the whole fallback chain
const fetchWithTimeout = (url, opts = {}) => fetch(url, { ...opts, signal: AbortSignal.timeout(TIMEOUT_MS) });

function hasTimestamp(text) {
  return /\[\d{1,2}:\d{1,2}/.test(text);
}

async function lyricsLrclib(artist, title) {
  const q = encodeURIComponent(`${artist} ${title}`.trim());
  const lrclibUrl = `https://lrclib.net/api/search?q=${q}`;
  const lrclibRes = await fetchWithTimeout(lrclibUrl);
  if (!lrclibRes.ok) throw new Error(`LRCLIB HTTP ${lrclibRes.status}`);
  const results = await lrclibRes.json();
  if (!results || !results.length) return null;
  const best = results.find(r => r.syncedLyrics) || results[0];
  const text = best.syncedLyrics || best.plainLyrics || '';
  if (!text) return null;
  return { lyrics: text, source: 'lrclib' };
}

async function lyricsLyricsOvh(artist, title) {
  const url = `https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`;
  const res = await fetchWithTimeout(url);
  if (!res.ok) return null;
  const data = await res.json();
  if (!data.lyrics) return null;
  return { lyrics: data.lyrics, source: 'lyricsovh' };
}

async function lyricsNetease(artist, title) {
  const query = encodeURIComponent(`${artist} ${title}`.trim());
  const searchUrl = `https://music.163.com/api/search/get?s=${query}&type=1&offset=0&total=true&limit=10`;
  const headers = {
    'User-Agent': BROWSER_UA,
    'Referer': 'https://music.163.com/'
  };
  const searchRes = await fetchWithTimeout(searchUrl, { headers });
  if (!searchRes.ok) throw new Error(`NetEase search HTTP ${searchRes.status}`);
  const searchData = await searchRes.json();
  const songs = searchData?.result?.songs || [];
  if (!songs.length) return null;

  const lowerArtist = artist.toLowerCase();
  const lowerTitle = title.toLowerCase();
  const song = songs.find(s => {
    const sa = (s.artists?.[0]?.name || s.artist || '').toLowerCase();
    const st = (s.name || s.title || '').toLowerCase();
    if (!sa || !st) return false;
    return (sa.includes(lowerArtist) || lowerArtist.includes(sa)) &&
           (st.includes(lowerTitle) || lowerTitle.includes(st));
  }) || songs[0];

  const lyricUrl = `https://music.163.com/api/song/lyric?id=${song.id}&lv=1&kv=1&tv=-1`;
  const lyricRes = await fetchWithTimeout(lyricUrl, { headers });
  if (!lyricRes.ok) throw new Error(`NetEase lyric HTTP ${lyricRes.status}`);
  const lyricData = await lyricRes.json();
  const text = lyricData?.lrc?.lyric || lyricData?.tlyric?.lyric || '';
  if (!text) return null;
  return { lyrics: text, source: 'netease' };
}

async function lyricsLyrist(artist, title) {
  const url = `https://lyrist.vercel.app/lyrics/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`;
  const res = await fetchWithTimeout(url, {
    headers: { 'User-Agent': BROWSER_UA }
  });
  if (!res.ok) return null;
  const data = await res.json().catch(() => ({}));
  if (!data.lyrics) return null;
  return { lyrics: data.lyrics, source: 'lyrist' };
}

function decodeHtmlEntities(text) {
  const map = {
    '&lt;': '<', '&gt;': '>', '&amp;': '&', '&quot;': '"', '&apos;': "'",
    '&#39;': "'", '&#34;': '"'
  };
  return text.replace(/&(?:#[0-9]+|#x[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (m) => map[m] || m);
}

function parseTtmlTime(t) {
  if (!t) return null;
  const parts = t.trim().split(':').map(Number);
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 1) return parts[0];
  return null;
}

function ttmlToLrc(ttml) {
  if (!ttml) return null;
  const decoded = decodeHtmlEntities(ttml);
  const lines = [];
  const re = /<p[^>]*\bbegin=["']([^"']+)["'][^>]*>(.*?)<\/p>/gi;
  let m;
  while ((m = re.exec(decoded)) !== null) {
    const sec = parseTtmlTime(m[1]);
    if (sec === null) continue;
    const text = m[2].replace(/<[^>]+>/g, '').trim();
    if (!text) continue;
    const mm = Math.floor(sec / 60);
    const ss = (sec % 60).toFixed(2).padStart(5, '0');
    lines.push(`[${mm}:${ss}] ${text}`);
  }
  return lines.length ? lines.join('\n') : null;
}

async function lyricsUnison(artist, title, duration = 0) {
  const url = new URL('https://unison.boidu.dev/lyrics');
  url.searchParams.set('artist', artist);
  url.searchParams.set('song', title);
  if (duration > 0) url.searchParams.set('duration', String(duration));

  const res = await fetchWithTimeout(url.toString(), {
    headers: { 'User-Agent': BROWSER_UA }
  });
  if (!res.ok) return null;
  const data = await res.json().catch(() => ({}));
  if (data.error || !data.data?.lyrics) return null;

  const { format, lyrics } = data.data;
  if (format === 'ttml') {
    const lrc = ttmlToLrc(lyrics);
    if (lrc) return { lyrics: lrc, source: 'unison' };
    const plain = decodeHtmlEntities(lyrics).replace(/<[^>]+>/g, '').replace(/\s+/g, '\n').trim();
    return plain ? { lyrics: plain, source: 'unison' } : null;
  }
  return { lyrics, source: 'unison' };
}

function providerLabel(name) {
  const labels = {
    lrclib: 'LRCLIB',
    lyricsovh: 'Lyrics.ovh',
    netease: '網易雲音樂',
    lyrist: 'Lyrist',
    unison: 'Unison'
  };
  return labels[name] || name;
}

const lyricsProviders = {
  lrclib: lyricsLrclib,
  lyricsovh: lyricsLyricsOvh,
  netease: lyricsNetease,
  lyrist: lyricsLyrist,
  unison: lyricsUnison,
};

// Only hits are kept: a miss may just be a provider outage
const lyricsCache = createTtlCache({ max: 500, ttlMs: 24 * 60 * 60 * 1000 });

async function runLyricsProvider(name, artist, title, duration = 0) {
  const provider = lyricsProviders[name];
  if (!provider) {
    return { result: null, attempt: { provider: name, label: providerLabel(name), found: false, error: 'unknown provider' } };
  }
  try {
    const result = await lyricsCache.fetch(
      JSON.stringify([name, artist, title, duration]),
      () => provider(artist, title, duration),
      (found) => !!found?.lyrics
    );
    if (result?.lyrics) {
      return {
        result,
        attempt: { provider: name, label: providerLabel(name), found: true, source: result.source }
      };
    }
    return { result: null, attempt: { provider: name, label: providerLabel(name), found: false } };
  } catch (err) {
    console.warn(`Lyrics provider ${name} failed`, err.message);
    return { result: null, attempt: { provider: name, label: providerLabel(name), found: false, error: err.message } };
  }
}

// Try providers in priority order and return the first synced lyrics, else the first plain ones.
// When a provider is slow the next one starts in the background, so timeouts overlap instead of
// adding up, while a fast first hit still costs a single request.
async function searchLyrics(names, run, hedgeMs = HEDGE_MS) {
  const started = [];
  const startUpTo = (i) => {
    while (started.length <= i && started.length < names.length) started.push(run(names[started.length]));
  };
  const attempts = [];
  let plain = null;

  for (let i = 0; i < names.length; i++) {
    startUpTo(i);
    const hedge = setInterval(() => startUpTo(started.length), hedgeMs);
    let outcome;
    try {
      outcome = await started[i];
    } finally {
      clearInterval(hedge);
    }
    attempts.push(outcome.attempt);
    if (!outcome.result?.lyrics) continue;
    if (hasTimestamp(outcome.result.lyrics)) return { result: outcome.result, attempts };
    if (!plain) plain = outcome.result;
  }
  return { result: plain, attempts };
}

module.exports = { runLyricsProvider, searchLyrics };
