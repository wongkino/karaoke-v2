const express = require('express');
const qrcode = require('qrcode');
const path = require('path');
const https = require('https');

const app = express();
app.use(express.json({ limit: '10mb' }));

const INVIDIOUS_INSTANCE = process.env.INVIDIOUS_INSTANCE || 'https://yt.chocolatemoo53.com';
const PORT = process.env.PORT || 80;
const LYRICS_PROVIDERS = (process.env.LYRICS_PROVIDERS || 'netease,unison,lrclib,lyricsovh,lyrist,textyl')
  .split(',')
  .map(s => s.trim().toLowerCase())
  .filter(Boolean);

// Shared jukebox state
const state = {
  queue: [],
  currentIndex: -1,
  currentSong: null,
  isPlaying: false,
  currentTime: 0,
  lastUpdate: Date.now()
};

const clients = new Set();

function broadcast() {
  const payload = `data: ${JSON.stringify(state)}\n\n`;
  for (const client of clients) {
    try {
      client.write(payload);
    } catch (e) {
      clients.delete(client);
    }
  }
}

function touch() {
  state.lastUpdate = Date.now();
  broadcast();
}

// SSE endpoint for real-time queue updates
app.get('/api/events', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive'
  });
  res.write(`data: ${JSON.stringify(state)}\n\n`);
  clients.add(res);
  req.on('close', () => clients.delete(res));
});

app.get('/api/state', (req, res) => res.json(state));

// Queue management
app.post('/api/queue/add', (req, res) => {
  const song = req.body;
  if (!song || !song.id) return res.status(400).json({ error: 'invalid song' });
  state.queue.push(song);
  touch();
  res.json(state);
});

app.post('/api/queue/remove', (req, res) => {
  const idx = Number(req.body.index);
  if (!Number.isFinite(idx) || idx < 0 || idx >= state.queue.length) {
    return res.status(400).json({ error: 'invalid index' });
  }
  state.queue.splice(idx, 1);
  if (state.currentIndex === idx) {
    state.currentIndex = -1;
    state.currentSong = null;
    state.isPlaying = false;
  } else if (state.currentIndex > idx) {
    state.currentIndex--;
  }
  touch();
  res.json(state);
});

app.post('/api/queue/clear', (req, res) => {
  state.queue = [];
  state.currentIndex = -1;
  state.currentSong = null;
  state.isPlaying = false;
  touch();
  res.json(state);
});

// Reorder queue by dragging
app.post('/api/queue/reorder', (req, res) => {
  const from = Number(req.body.from);
  const to = Number(req.body.to);
  if (!Number.isFinite(from) || !Number.isFinite(to)) {
    return res.status(400).json({ error: 'invalid indices' });
  }
  if (from < 0 || from >= state.queue.length || to < 0 || to >= state.queue.length) {
    return res.status(400).json({ error: 'index out of range' });
  }
  if (from === to) return res.json(state);

  const [moved] = state.queue.splice(from, 1);
  state.queue.splice(to, 0, moved);

  if (state.currentIndex === from) {
    state.currentIndex = to;
  } else if (from < state.currentIndex && to >= state.currentIndex) {
    state.currentIndex--;
  } else if (from > state.currentIndex && to <= state.currentIndex) {
    state.currentIndex++;
  }

  touch();
  res.json(state);
});

// Playback control
app.post('/api/control/play', (req, res) => {
  const idx = Number(req.body.index);
  if (idx >= 0 && idx < state.queue.length) {
    state.currentIndex = idx;
    state.currentSong = state.queue[idx];
    state.isPlaying = true;
    touch();
  }
  res.json(state);
});

app.post('/api/control/pause', (req, res) => {
  state.isPlaying = false;
  touch();
  res.json(state);
});

app.post('/api/control/next', (req, res) => {
  if (state.queue.length) {
    state.currentIndex = state.currentIndex + 1 >= state.queue.length ? 0 : state.currentIndex + 1;
    state.currentSong = state.queue[state.currentIndex];
    state.isPlaying = true;
    touch();
  }
  res.json(state);
});

app.post('/api/control/prev', (req, res) => {
  if (state.queue.length) {
    state.currentIndex = state.currentIndex <= 0 ? state.queue.length - 1 : state.currentIndex - 1;
    state.currentSong = state.queue[state.currentIndex];
    state.isPlaying = true;
    touch();
  }
  res.json(state);
});

app.post('/api/control/seek', (req, res) => {
  state.currentTime = Number(req.body.time) || 0;
  touch();
  res.json(state);
});

// YouTube search proxy via Invidious (no API key required)
app.get('/api/youtube/search', async (req, res) => {
  const q = req.query.q;
  if (!q) return res.status(400).json({ error: 'missing query' });
  const target = new URL(`${INVIDIOUS_INSTANCE}/api/v1/search`);
  target.searchParams.set('q', q);
  target.searchParams.set('type', 'video');
  try {
    const ivRes = await fetch(target.toString(), {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      }
    });
    if (!ivRes.ok) throw new Error(`Invidious HTTP ${ivRes.status}`);
    const data = await ivRes.json();
    const items = (Array.isArray(data) ? data : [])
      .filter(item => item.type === 'video')
      .map(item => ({
        id: { videoId: item.videoId },
        snippet: {
          title: item.title,
          channelTitle: item.author,
          duration: item.lengthSeconds || 0,
          thumbnails: {
            default: { url: item.videoThumbnails?.[item.videoThumbnails.length - 1]?.url || `${INVIDIOUS_INSTANCE}/vi/${item.videoId}` },
            high: { url: item.videoThumbnails?.[0]?.url || `${INVIDIOUS_INSTANCE}/vi/${item.videoId}` }
          }
        }
      }));
    res.json({ items });
  } catch (err) {
    console.error('Invidious search error', err);
    res.status(502).json({ error: err.message });
  }
});

function hasTimestamp(text) {
  return /\[\d{1,2}:\d{1,2}/.test(text);
}

async function lyricsLrclib(artist, title) {
  const q = encodeURIComponent(`${artist} ${title}`.trim());
  const lrclibUrl = `https://lrclib.net/api/search?q=${q}`;
  const lrclibRes = await fetch(lrclibUrl);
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
  const res = await fetch(url);
  if (!res.ok) return null;
  const data = await res.json();
  if (!data.lyrics) return null;
  return { lyrics: data.lyrics, source: 'lyricsovh' };
}

async function lyricsNetease(artist, title) {
  const query = encodeURIComponent(`${artist} ${title}`.trim());
  const searchUrl = `https://music.163.com/api/search/get?s=${query}&type=1&offset=0&total=true&limit=10`;
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Referer': 'https://music.163.com/'
  };
  const searchRes = await fetch(searchUrl, { headers });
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
  const lyricRes = await fetch(lyricUrl, { headers });
  if (!lyricRes.ok) throw new Error(`NetEase lyric HTTP ${lyricRes.status}`);
  const lyricData = await lyricRes.json();
  const text = lyricData?.lrc?.lyric || lyricData?.tlyric?.lyric || '';
  if (!text) return null;
  return { lyrics: text, source: 'netease' };
}

function fetchTextIgnoreTls(url, opts = {}) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: opts.headers, rejectUnauthorized: false }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks).toString()));
    }).on('error', reject);
  });
}

async function lyricsTextyl(artist, title) {
  const q = encodeURIComponent(`${artist} ${title}`.trim());
  const url = `https://api.textyl.co/api/lyrics?q=${q}`;
  try {
    const text = await fetchTextIgnoreTls(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      }
    });
    const data = JSON.parse(text);
    if (!Array.isArray(data) || !data.length) return null;
    const lines = data.map(line => {
      const sec = Number(line.seconds) || 0;
      const mm = Math.floor(sec / 60);
      const ss = (sec % 60).toFixed(2).padStart(5, '0');
      return `[${mm}:${ss}] ${line.lyrics || ''}`;
    });
    return { lyrics: lines.join('\n'), source: 'textyl' };
  } catch (err) {
    console.warn('Textyl fetch failed', err.message);
    return null;
  }
}

async function lyricsLyrist(artist, title) {
  const url = `https://lyrist.vercel.app/lyrics/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`;
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
    }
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
  const s = t.trim();
  const parts = s.split(':').map(Number);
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

  const res = await fetch(url.toString(), {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
    }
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
    textyl: 'Textyl.co',
    lyrist: 'Lyrist',
    unison: 'Unison'
  };
  return labels[name] || name;
}

const lyricsProviders = {
  lrclib: lyricsLrclib,
  lyricsovh: lyricsLyricsOvh,
  netease: lyricsNetease,
  textyl: lyricsTextyl,
  lyrist: lyricsLyrist,
  unison: lyricsUnison,
};

async function runLyricsProvider(name, artist, title, duration = 0) {
  const provider = lyricsProviders[name];
  if (!provider) return { result: null, attempt: { provider: name, label: providerLabel(name), found: false, error: 'unknown provider' } };
  try {
    const result = await provider(artist, title, duration);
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

// Lyrics search: try configured providers (prefer synced lyrics)
// Optional query param `source` forces a single provider.
app.get('/api/lyrics/search', async (req, res) => {
  const artist = req.query.artist || '';
  const title = req.query.title || '';
  if (!artist && !title) return res.status(400).json({ error: 'missing artist or title' });

  const source = (req.query.source || '').trim().toLowerCase();
  const duration = Number(req.query.duration) || 0;
  const attempts = [];

  if (source) {
    const { result, attempt } = await runLyricsProvider(source, artist, title, duration);
    attempts.push(attempt);
    if (result?.lyrics) {
      return res.json({ lyrics: result.lyrics, source: result.source, attempts });
    }
    return res.status(404).json({ error: 'lyrics not found', attempts });
  }

  let plainResult = null;
  for (const name of LYRICS_PROVIDERS) {
    const { result, attempt } = await runLyricsProvider(name, artist, title, duration);
    attempts.push(attempt);
    if (result?.lyrics) {
      if (hasTimestamp(result.lyrics)) {
        return res.json({ lyrics: result.lyrics, source: result.source, attempts });
      }
      if (!plainResult) plainResult = result;
    }
  }

  if (plainResult) {
    return res.json({ lyrics: plainResult.lyrics, source: plainResult.source, attempts });
  }

  res.status(404).json({ error: 'lyrics not found', attempts });
});

// QR code for the current host URL
app.get('/api/qr', async (req, res) => {
  const host = req.headers.host || `localhost:${PORT}`;
  const protocol = req.headers['x-forwarded-proto'] || 'http';
  const url = req.query.url || `${protocol}://${host}`;
  try {
    const svg = await qrcode.toString(url, {
      type: 'svg',
      margin: 2,
      width: 300,
      color: { dark: '#f59e0b', light: '#00000000' }
    });
    res.setHeader('Content-Type', 'image/svg+xml');
    res.send(svg);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Static files
app.use(express.static(path.join(__dirname, 'public')));

app.listen(PORT, '0.0.0.0', () => {
  console.log(`YouTube 卡拉ok server listening on port ${PORT}`);
});
