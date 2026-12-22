const express = require('express');
const qrcode = require('qrcode');
const path = require('path');
const https = require('https');
const fs = require('fs');
const { spawn } = require('child_process');
const Database = require('better-sqlite3');

const app = express();
app.use(express.json({ limit: '10mb' }));

const INVIDIOUS_INSTANCE = process.env.INVIDIOUS_INSTANCE || 'https://yt.chocolatemoo53.com';
const PORT = process.env.PORT || 80;
const LYRICS_PROVIDERS = (process.env.LYRICS_PROVIDERS || 'netease,unison,lrclib,lyricsovh,lyrist,textyl')
  .split(',')
  .map(s => s.trim().toLowerCase())
  .filter(Boolean);

const ROOM_TTL_MS = Number(process.env.ROOM_TTL_MS) || 7 * 24 * 60 * 60 * 1000;

// --- Database ---
const db = new Database(path.join(__dirname, 'rooms.db'));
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

// --- Room helpers ---
function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = '';
    for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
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
    db.prepare('DELETE FROM rooms WHERE code = ?').run(code);
    return null;
  }
  return {
    code: row.code,
    queue: JSON.parse(row.queue),
    currentIndex: row.current_index,
    currentSong: row.current_song ? JSON.parse(row.current_song) : null,
    isPlaying: !!row.is_playing,
    currentTime: row.current_time,
    createdAt: row.created_at,
    expiresAt: row.expires_at
  };
}

function saveRoom(room) {
  db.prepare(`
    UPDATE rooms
    SET queue = ?, current_index = ?, current_song = ?, is_playing = ?, current_time = ?
    WHERE code = ?
  `).run(
    JSON.stringify(room.queue),
    room.currentIndex,
    room.currentSong ? JSON.stringify(room.currentSong) : null,
    room.isPlaying ? 1 : 0,
    room.currentTime,
    room.code
  );
}

function deleteRoom(code) {
  db.prepare('DELETE FROM rooms WHERE code = ?').run(code);
}

function touchRoom(room) {
  room.lastUpdate = Date.now();
  saveRoom(room);
  broadcastRoom(room);
}

// --- SSE per room ---
const roomClients = new Map(); // code -> Set<res>

function broadcastRoom(room) {
  const clients = roomClients.get(room.code);
  if (!clients) return;
  const payload = `data: ${JSON.stringify(room)}\n\n`;
  for (const client of clients) {
    try {
      client.write(payload);
    } catch (e) {
      clients.delete(client);
    }
  }
}

// --- API ---
app.post('/api/rooms', (req, res) => {
  const room = createRoom();
  res.json({ code: room.code, expiresAt: room.expiresAt });
});

app.get('/api/rooms/:code', (req, res) => {
  const room = getRoom(req.params.code.toUpperCase());
  if (!room) return res.status(404).json({ error: 'room not found or expired' });
  res.json(room);
});

app.get('/api/rooms/:code/events', (req, res) => {
  const code = req.params.code.toUpperCase();
  const room = getRoom(code);
  if (!room) return res.status(404).json({ error: 'room not found or expired' });

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive'
  });
  res.write(`data: ${JSON.stringify(room)}\n\n`);

  if (!roomClients.has(code)) roomClients.set(code, new Set());
  const clients = roomClients.get(code);
  clients.add(res);
  req.on('close', () => clients.delete(res));
});

app.post('/api/rooms/:code/queue/add', (req, res) => {
  const room = getRoom(req.params.code.toUpperCase());
  if (!room) return res.status(404).json({ error: 'room not found or expired' });
  const song = req.body;
  if (!song || !song.id) return res.status(400).json({ error: 'invalid song' });
  room.queue.push(song);
  touchRoom(room);
  res.json(room);
});

app.post('/api/rooms/:code/queue/remove', (req, res) => {
  const room = getRoom(req.params.code.toUpperCase());
  if (!room) return res.status(404).json({ error: 'room not found or expired' });
  const idx = Number(req.body.index);
  if (!Number.isFinite(idx) || idx < 0 || idx >= room.queue.length) {
    return res.status(400).json({ error: 'invalid index' });
  }
  room.queue.splice(idx, 1);
  if (room.currentIndex === idx) {
    room.currentIndex = -1;
    room.currentSong = null;
    room.isPlaying = false;
  } else if (room.currentIndex > idx) {
    room.currentIndex--;
  }
  touchRoom(room);
  res.json(room);
});

app.post('/api/rooms/:code/queue/clear', (req, res) => {
  const room = getRoom(req.params.code.toUpperCase());
  if (!room) return res.status(404).json({ error: 'room not found or expired' });
  room.queue = [];
  room.currentIndex = -1;
  room.currentSong = null;
  room.isPlaying = false;
  touchRoom(room);
  res.json(room);
});

app.post('/api/rooms/:code/queue/reorder', (req, res) => {
  const room = getRoom(req.params.code.toUpperCase());
  if (!room) return res.status(404).json({ error: 'room not found or expired' });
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

app.post('/api/rooms/:code/control/play', (req, res) => {
  const room = getRoom(req.params.code.toUpperCase());
  if (!room) return res.status(404).json({ error: 'room not found or expired' });
  const idx = Number(req.body.index);
  if (idx >= 0 && idx < room.queue.length) {
    room.currentIndex = idx;
    room.currentSong = room.queue[idx];
    room.isPlaying = true;
    touchRoom(room);
  }
  res.json(room);
});

app.post('/api/rooms/:code/control/pause', (req, res) => {
  const room = getRoom(req.params.code.toUpperCase());
  if (!room) return res.status(404).json({ error: 'room not found or expired' });
  room.isPlaying = false;
  touchRoom(room);
  res.json(room);
});

app.post('/api/rooms/:code/control/next', (req, res) => {
  const room = getRoom(req.params.code.toUpperCase());
  if (!room) return res.status(404).json({ error: 'room not found or expired' });
  if (room.queue.length) {
    room.currentIndex = room.currentIndex + 1 >= room.queue.length ? 0 : room.currentIndex + 1;
    room.currentSong = room.queue[room.currentIndex];
    room.isPlaying = true;
    touchRoom(room);
  }
  res.json(room);
});

app.post('/api/rooms/:code/control/prev', (req, res) => {
  const room = getRoom(req.params.code.toUpperCase());
  if (!room) return res.status(404).json({ error: 'room not found or expired' });
  if (room.queue.length) {
    room.currentIndex = room.currentIndex <= 0 ? room.queue.length - 1 : room.currentIndex - 1;
    room.currentSong = room.queue[room.currentIndex];
    room.isPlaying = true;
    touchRoom(room);
  }
  res.json(room);
});

app.post('/api/rooms/:code/control/seek', (req, res) => {
  const room = getRoom(req.params.code.toUpperCase());
  if (!room) return res.status(404).json({ error: 'room not found or expired' });
  room.currentTime = Number(req.body.time) || 0;
  touchRoom(room);
  res.json(room);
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

// --- Vocal removal (ffmpeg center-channel extraction) ---
const VOCALLESS_DIR = path.join(__dirname, 'cache', 'vocalless');
fs.mkdirSync(VOCALLESS_DIR, { recursive: true });
const vocallessJobs = new Map(); // videoId -> 'processing' | 'ready' | 'error'

function vocallessPath(id) {
  return path.join(VOCALLESS_DIR, `${id}.mp3`);
}

function isValidVideoId(id) {
  return /^[\w-]{6,20}$/.test(id);
}

app.post('/api/vocalless/:videoId/prepare', (req, res) => {
  const id = req.params.videoId;
  if (!isValidVideoId(id)) return res.status(400).json({ error: 'invalid video id' });
  if (fs.existsSync(vocallessPath(id))) {
    vocallessJobs.set(id, 'ready');
    return res.json({ status: 'ready' });
  }
  if (vocallessJobs.get(id) === 'processing') {
    return res.json({ status: 'processing' });
  }
  vocallessJobs.set(id, 'processing');
  const url = `https://www.youtube.com/watch?v=${id}`;
  const out = vocallessPath(id);
  // OOPS (out-of-phase stereo): subtract channels to remove center-panned vocals
  const cmd = `yt-dlp -f bestaudio --no-playlist --no-warnings -o - "${url}" | ffmpeg -y -loglevel error -i pipe:0 -af "pan=stereo|c0=c0-c1|c1=c1-c0" -b:a 128k -f mp3 "${out}.tmp" && mv "${out}.tmp" "${out}"`;
  const job = spawn('sh', ['-c', cmd]);
  let errLog = '';
  job.stderr.on('data', (d) => { errLog += d.toString(); });
  job.on('close', (code) => {
    fs.unlink(`${out}.tmp`, () => {});
    if (code === 0 && fs.existsSync(out)) {
      vocallessJobs.set(id, 'ready');
      console.log(`vocalless ready: ${id}`);
    } else {
      vocallessJobs.set(id, 'error');
      console.warn(`vocalless failed: ${id} (exit ${code})`, errLog.slice(-500));
    }
  });
  res.json({ status: 'processing' });
});

app.get('/api/vocalless/:videoId/status', (req, res) => {
  const id = req.params.videoId;
  if (!isValidVideoId(id)) return res.status(400).json({ error: 'invalid video id' });
  if (fs.existsSync(vocallessPath(id))) return res.json({ status: 'ready' });
  res.json({ status: vocallessJobs.get(id) || 'none' });
});

app.get('/api/vocalless/:videoId/stream', (req, res) => {
  const id = req.params.videoId;
  if (!isValidVideoId(id)) return res.status(400).json({ error: 'invalid video id' });
  const p = vocallessPath(id);
  if (!fs.existsSync(p)) return res.status(404).json({ error: 'not ready' });
  res.sendFile(p);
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
