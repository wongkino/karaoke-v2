const express = require('express');
const qrcode = require('qrcode');
const path = require('path');
const { Readable } = require('stream');

const app = express();
app.use(express.json({ limit: '10mb' }));

const ND_SERVER_URL = process.env.ND_SERVER_URL;
const ND_API_KEY = process.env.ND_API_KEY;
const INVIDIOUS_INSTANCE = process.env.INVIDIOUS_INSTANCE || 'https://yt.chocolatemoo53.com';
const METUBE_URL = process.env.METUBE_URL || '';
const METUBE_FOLDER = process.env.METUBE_FOLDER || 'YouTube';
const ND_SCAN_TARGET = process.env.ND_SCAN_TARGET || '';
const PORT = process.env.PORT || 80;
const LYRICS_PROVIDERS = (process.env.LYRICS_PROVIDERS || 'navidrome,lrclib,lyricsovh,netease')
  .split(',')
  .map(s => s.trim().toLowerCase())
  .filter(Boolean);

function metubeUrl(path) {
  return new URL(path, METUBE_URL.replace(/\/$/, '') + '/').toString();
}

async function ndRequest(endpoint, query = {}, method = 'GET', body = undefined) {
  const target = new URL(`${ND_SERVER_URL}/rest/${endpoint}`);
  for (const [k, v] of Object.entries(query)) {
    if (Array.isArray(v)) {
      for (const item of v) target.searchParams.append(k, item);
    } else if (v !== undefined && v !== null) {
      target.searchParams.set(k, v);
    }
  }
  target.searchParams.set('apiKey', ND_API_KEY);
  target.searchParams.set('v', '1.16.0');
  target.searchParams.set('c', 'NavidromeKaraoke');
  target.searchParams.set('f', 'json');
  const res = await fetch(target.toString(), {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  return res.json();
}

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

// Trigger Navidrome library scan after a download lands
app.post('/api/navidrome/scan', async (req, res) => {
  if (!ND_SERVER_URL || !ND_API_KEY) {
    return res.status(503).json({ error: 'Navidrome not configured on server' });
  }
  try {
    const query = {};
    if (ND_SCAN_TARGET) query.target = ND_SCAN_TARGET;
    const data = await ndRequest('startScan', query);
    res.json(data);
  } catch (err) {
    console.error('Navidrome scan error', err);
    res.status(502).json({ error: err.message });
  }
});

app.get('/api/navidrome/scan-status', async (req, res) => {
  if (!ND_SERVER_URL || !ND_API_KEY) {
    return res.status(503).json({ error: 'Navidrome not configured on server' });
  }
  try {
    const data = await ndRequest('getScanStatus');
    res.json(data);
  } catch (err) {
    console.error('Navidrome scan status error', err);
    res.status(502).json({ error: err.message });
  }
});

// Proxy Navidrome API using backend credentials
app.all('/api/navidrome/*', async (req, res) => {
  if (!ND_SERVER_URL || !ND_API_KEY) {
    return res.status(503).json({ error: 'Navidrome not configured on server' });
  }
  const endpoint = req.params[0];
  const target = new URL(`${ND_SERVER_URL}/rest/${endpoint}`);
  for (const [k, v] of Object.entries(req.query)) {
    target.searchParams.set(k, v);
  }
  target.searchParams.set('apiKey', ND_API_KEY);
  target.searchParams.set('v', '1.16.0');
  target.searchParams.set('c', 'NavidromeKaraoke');
  target.searchParams.set('f', 'json');

  try {
    const proxyReqHeaders = {
      'Content-Type': req.headers['content-type'] || 'application/json'
    };
    if (req.headers['range']) proxyReqHeaders['Range'] = req.headers['range'];
    if (req.headers['accept']) proxyReqHeaders['Accept'] = req.headers['accept'];
    if (req.headers['user-agent']) proxyReqHeaders['User-Agent'] = req.headers['user-agent'];

    const proxyRes = await fetch(target.toString(), {
      method: req.method,
      headers: proxyReqHeaders,
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : JSON.stringify(req.body)
    });
    const contentType = proxyRes.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const json = await proxyRes.json();
      res.status(proxyRes.status).json(json);
    } else {
      // Stream binary responses (audio/video) and forward range-related headers
      res.status(proxyRes.status);
      const forwardHeaders = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'cache-control', 'etag', 'last-modified'];
      for (const h of forwardHeaders) {
        const v = proxyRes.headers.get(h);
        if (v) res.setHeader(h, v);
      }
      if (proxyRes.body) {
        Readable.fromWeb(proxyRes.body).pipe(res);
      } else {
        res.end();
      }
      return;
    }
  } catch (err) {
    console.error('Proxy error', err);
    res.status(502).json({ error: err.message });
  }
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
    // Normalize to the shape the frontend already expects
    const items = (Array.isArray(data) ? data : [])
      .filter(item => item.type === 'video')
      .map(item => ({
        id: { videoId: item.videoId },
        snippet: {
          title: item.title,
          channelTitle: item.author,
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

async function lyricsNavidrome(artist, title) {
  if (!ND_SERVER_URL || !ND_API_KEY) return null;
  const target = new URL(`${ND_SERVER_URL}/rest/getLyrics`);
  target.searchParams.set('apiKey', ND_API_KEY);
  target.searchParams.set('v', '1.16.0');
  target.searchParams.set('c', 'NavidromeKaraoke');
  target.searchParams.set('f', 'json');
  target.searchParams.set('artist', artist);
  target.searchParams.set('title', title);
  const ndRes = await fetch(target.toString());
  const data = await ndRes.json();
  const lyricsObj = data?.['subsonic-response']?.lyrics;
  const lyricsText = lyricsObj?.value || lyricsObj;
  if (!lyricsText) return null;
  return { lyrics: lyricsText, source: 'navidrome' };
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

function providerLabel(name) {
  const labels = {
    navidrome: 'Navidrome',
    lrclib: 'LRCLIB',
    lyricsovh: 'Lyrics.ovh',
    netease: '網易雲音樂'
  };
  return labels[name] || name;
}

// Lyrics search: try configured providers (prefer synced lyrics)
app.get('/api/lyrics/search', async (req, res) => {
  const artist = req.query.artist || '';
  const title = req.query.title || '';
  if (!artist && !title) return res.status(400).json({ error: 'missing artist or title' });

  const providers = {
    navidrome: lyricsNavidrome,
    lrclib: lyricsLrclib,
    lyricsovh: lyricsLyricsOvh,
    netease: lyricsNetease,
  };

  const attempts = [];
  let plainResult = null;

  for (const name of LYRICS_PROVIDERS) {
    const provider = providers[name];
    if (!provider) {
      console.warn(`Unknown lyrics provider: ${name}`);
      continue;
    }
    try {
      const result = await provider(artist, title);
      if (result?.lyrics) {
        attempts.push({ provider: name, label: providerLabel(name), found: true, source: result.source });
        if (hasTimestamp(result.lyrics)) {
          return res.json({ lyrics: result.lyrics, source: result.source, attempts });
        }
        if (!plainResult) plainResult = result;
      } else {
        attempts.push({ provider: name, label: providerLabel(name), found: false });
      }
    } catch (err) {
      attempts.push({ provider: name, label: providerLabel(name), found: false, error: err.message });
      console.warn(`Lyrics provider ${name} failed`, err.message);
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

// MeTube download integration
app.post('/api/metube/download', async (req, res) => {
  if (!METUBE_URL) return res.status(503).json({ error: 'MeTube not configured' });
  const { url, title, artist } = req.body || {};
  if (!url) return res.status(400).json({ error: 'missing url' });

  const payload = {
    url,
    download_type: 'audio',
    format: 'mp3',
    quality: 'best',
    folder: METUBE_FOLDER || '',
    auto_start: true
  };

  try {
    const mtRes = await fetch(metubeUrl('add'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await mtRes.json().catch(() => ({}));
    if (!mtRes.ok) {
      console.error('MeTube add error', data);
      return res.status(mtRes.status || 502).json({ error: data?.msg || data?.error || 'MeTube add failed', details: data });
    }
    res.json({ status: 'ok', url, title, artist, metube: data });
  } catch (err) {
    console.error('MeTube add exception', err);
    res.status(502).json({ error: err.message });
  }
});

app.get('/api/metube/status', async (req, res) => {
  if (!METUBE_URL) return res.status(503).json({ error: 'MeTube not configured' });
  const url = req.query.url;
  if (!url) return res.status(400).json({ error: 'missing url' });
  try {
    const mtRes = await fetch(metubeUrl('history'));
    if (!mtRes.ok) throw new Error(`MeTube HTTP ${mtRes.status}`);
    const data = await mtRes.json();
    const all = [
      ...(data.queue || []),
      ...(data.pending || []),
      ...(data.done || [])
    ];
    const item = all.find(i => i.url === url);
    if (!item) return res.status(404).json({ error: 'download not found' });
    res.json(item);
  } catch (err) {
    console.error('MeTube history error', err);
    res.status(502).json({ error: err.message });
  }
});

// Static files
app.use(express.static(path.join(__dirname, 'public')));

app.listen(PORT, '0.0.0.0', () => {
  console.log(`卡拉ok歌詞播放器 server listening on port ${PORT}`);
});
