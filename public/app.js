/*
 * 卡拉ok歌詞播放器
 * 純 HTML/CSS/JS，直接呼叫 Navidrome 的 Subsonic / OpenSubsonic API。
 */

// --- MD5 (for Subsonic token auth) ---
function md5(str) {
  const bytes = new TextEncoder().encode(String(str));
  const len = bytes.length;
  const paddedLen = ((len + 9 + 63) >> 6) << 6;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[len] = 0x80;
  const totalBits = len * 8;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, totalBits >>> 0, true);
  view.setUint32(paddedLen - 4, Math.floor(totalBits / 0x100000000), true);

  const rotateLeft = (n, b) => ((n << b) | (n >>> (32 - b))) >>> 0;
  const F = (x, y, z) => (x & y) | (~x & z);
  const G = (x, y, z) => (x & z) | (y & ~z);
  const H = (x, y, z) => x ^ y ^ z;
  const I = (x, y, z) => y ^ (x | ~z);

  const K = new Uint32Array(64);
  for (let i = 0; i < 64; i++) {
    K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296);
  }
  const S = [
    [7, 12, 17, 22], [5, 9, 14, 20], [4, 11, 16, 23], [6, 10, 15, 21]
  ];

  let A = 0x67452301, B = 0xefcdab89, C = 0x98badcfe, D = 0x10325476;

  for (let off = 0; off < paddedLen; off += 64) {
    const M = new Uint32Array(16);
    for (let i = 0; i < 16; i++) {
      M[i] = view.getUint32(off + i * 4, true);
    }
    let a = A, b = B, c = C, d = D;
    for (let i = 0; i < 64; i++) {
      let f, g;
      if (i < 16) { f = F(b, c, d); g = i; }
      else if (i < 32) { f = G(b, c, d); g = (5 * i + 1) % 16; }
      else if (i < 48) { f = H(b, c, d); g = (3 * i + 5) % 16; }
      else { f = I(b, c, d); g = (7 * i) % 16; }
      const tmp = d;
      d = c;
      c = b;
      b = (b + rotateLeft((a + f + K[i] + M[g]) >>> 0, S[i >> 4][i & 3])) >>> 0;
      a = tmp;
    }
    A = (A + a) >>> 0;
    B = (B + b) >>> 0;
    C = (C + c) >>> 0;
    D = (D + d) >>> 0;
  }

  const words = [A, B, C, D];
  let hex = '';
  for (const w of words) {
    for (let i = 0; i < 4; i++) {
      hex += ('0' + ((w >>> (i * 8)) & 0xff).toString(16)).slice(-2);
    }
  }
  return hex;
}

// --- State & refs ---
const state = {
  queue: [],
  currentIndex: -1,
  currentSong: null,
  lyrics: [],        // {time: ms|null, text: string, end?: ms, el?: Element}
  lyricsOffset: 0,
  lyricsSynced: false,
  activeLine: -1,
  searchOpen: false,
  queueOpen: false,
  browseMode: 'search',
  browseContext: null,
  controller: false,
  mvEnabled: true,
  lyricsEnabled: true,
  activeDownloads: new Map(),
};

const el = {};

// --- Chinese conversion (Simplified -> Traditional) ---
let s2twConverter = null;
let tw2sConverter = null;
function ensureConverter() {
  if (!s2twConverter && typeof OpenCC !== 'undefined') {
    s2twConverter = OpenCC.Converter({ from: 'cn', to: 'tw' });
  }
  if (!tw2sConverter && typeof OpenCC !== 'undefined') {
    tw2sConverter = OpenCC.Converter({ from: 'tw', to: 'cn' });
  }
  return s2twConverter && tw2sConverter;
}
function toTC(text) {
  if (!text) return text;
  ensureConverter();
  if (!s2twConverter) return text;
  try { return s2twConverter(text); } catch (e) { return text; }
}
function toSC(text) {
  if (!text) return text;
  ensureConverter();
  if (!tw2sConverter) return text;
  try { return tw2sConverter(text); } catch (e) { return text; }
}

// --- Helpers ---
function $(sel) { return document.querySelector(sel); }
function generateSalt() {
  const buf = new Uint8Array(8);
  crypto.getRandomValues(buf);
  return Array.from(buf).map(b => b.toString(16).padStart(2, '0')).join('');
}

function debounce(fn, wait) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn.apply(this, args), wait);
  };
}

function apiUrl(endpoint, params = {}) {
  const url = new URL(`/api/navidrome/${endpoint}`, window.location.origin);
  url.searchParams.set('v', '1.16.0');
  url.searchParams.set('c', 'NavidromeKaraoke');
  url.searchParams.set('f', 'json');
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) url.searchParams.set(k, v);
  }
  return url;
}

async function api(endpoint, params = {}) {
  const url = apiUrl(endpoint, params).toString();
  const res = await fetch(url);
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status}: ${text}`);
  }
  const data = await res.json();
  const resp = data['subsonic-response'];
  if (!resp) throw new Error('Invalid response');
  if (resp.status !== 'ok') {
    const msg = resp.error?.message || 'API error';
    const code = resp.error?.code || '';
    throw new Error(`Navidrome ${code}: ${msg}`);
  }
  return resp;
}

async function serverApi(path, opts = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status}: ${text}`);
  }
  return res.json();
}

function formatTime(sec) {
  if (!isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

function parseYoutubeTitle(rawTitle, channelTitle) {
  let title = (rawTitle || '').trim();
  let artist = (channelTitle || '').trim();

  // Remove common suffixes first
  title = title
    .replace(/\s*[\(\[]\s*(official\s*(music\s*)?video|official\s*video|official\s*audio|audio|lyrics|lyric\s*video|mv|hd|4k|8k|live|studio|remastered|explicit|clean)\s*[\)\]]/gi, '')
    .replace(/\s*[\(\[]\s*(ft\.?|feat\.?|featuring)\s+[^\)\]]+[\)\]]/gi, '')
    .replace(/\s*\|\s*.+$/i, '')
    .trim();

  // Clean channel name suffixes like " - Topic", " (Official)", "VEVO"
  artist = artist
    .replace(/\s*[-–—]\s*topic\s*$/i, '')
    .replace(/\s*[\(\[]\s*(official|topic|vevo)\s*[\)\]]/gi, '')
    .replace(/vevo$/i, '')
    .trim();

  // Try "Artist - Title" or "Title - Artist"
  const m = title.match(/^\s*([^\-–—]+?)\s*[-–—]\s*(.+?)\s*$/);
  if (m) {
    const left = m[1].trim();
    const right = m[2].trim();
    // Heuristic: if left looks like an artist (shorter, no common title words) use it
    if (left.length < right.length || /^[A-Z][a-zA-Z0-9 .&]+$/.test(left)) {
      artist = left;
      title = right;
    } else {
      artist = right;
      title = left;
    }
  }

  return { title: title.trim(), artist: artist.trim() || channelTitle || '未知藝人' };
}

// --- UI helpers ---
function setScreen(name) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  $(`#${name}-screen`).classList.add('active');
}

function showError(msg) {
  el.loginError.textContent = msg;
}

async function connectServer() {
  try {
    await api('ping');
    setScreen('player');
    startSync();
    if (!state.controller) startIdleWatcher();
  } catch (err) {
    showError('無法連接後端：' + (err.message || '請檢查 Docker 是否已啟動'));
  }
}

// --- Search / Browse ---
function updateTabsUI() {
  el.browseTabs.querySelectorAll('.tab').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.mode === state.browseMode);
  });
}

function setPanelTitle(title, showBack) {
  el.panelTitle.textContent = title;
  el.browseBack.classList.toggle('hidden', !showBack);
}

function openSearch() {
  state.searchOpen = true;
  el.searchResults.classList.add('open');
  el.searchResults.setAttribute('aria-hidden', 'false');
  manageIdleClass();
}

function closeSearch() {
  state.searchOpen = false;
  el.searchResults.classList.remove('open');
  el.searchResults.setAttribute('aria-hidden', 'true');
  manageIdleClass();
}

function openBrowse(mode = 'artists') {
  switchBrowseMode(mode);
  openSearch();
}

function onBrowseTabClick(e) {
  const tab = e.target.closest('.tab');
  if (!tab) return;
  const mode = tab.dataset.mode;
  switchBrowseMode(mode);
  const query = el.searchInput.value.trim();
  if (query && (mode === 'search' || mode === 'youtube')) {
    doSearch();
  }
}

function switchBrowseMode(mode) {
  state.browseMode = mode;
  state.browseContext = null;
  updateTabsUI();
  el.searchResultsList.innerHTML = '';
  el.searchEmpty.classList.remove('hidden');
  if (mode === 'search') {
    setPanelTitle('搜尋結果', false);
    el.searchEmpty.textContent = '輸入關鍵字並按 Enter 或點選搜尋。';
    return;
  }
  if (mode === 'youtube') {
    setPanelTitle('YouTube', false);
    el.searchEmpty.textContent = '輸入關鍵字並按 Enter 搜尋 YouTube。';
    return;
  }
  const title = mode === 'artists' ? '藝人' : '隨機歌曲';
  setPanelTitle(title, false);
  loadBrowse(mode);
}

function onBrowseBack() {
  state.browseContext = null;
  const titleMap = {
    artists: '藝人',
    songs: '隨機歌曲',
    youtube: 'YouTube',
    search: '搜尋結果'
  };
  setPanelTitle(titleMap[state.browseMode] || '瀏覽', false);
  loadBrowse(state.browseMode);
}

async function loadBrowse(mode) {
  if (mode === 'artists') await loadArtists();
  else if (mode === 'songs') await loadRandomSongs();
  else if (mode === 'youtube') {
    // youtube search is triggered by doSearch
  }
}

async function doSearch() {
  const query = el.searchInput.value.trim();
  if (!query) return;
  if (state.browseMode === 'youtube') {
    await doYoutubeSearch(query);
    return;
  }
  switchBrowseMode('search');
  openSearch();
  el.searchEmpty.textContent = '搜尋中…';

  // 同時搜尋原始、繁體、簡體版本，令搜尋不分簡繁
  const queries = Array.from(new Set([query, toTC(query), toSC(query)]).values()).filter(Boolean);

  try {
    const results = await Promise.allSettled(
      queries.map(q => api('search2', { query: q, songCount: 50, songOffset: 0 }))
    );
    const merged = new Map();
    for (const r of results) {
      if (r.status !== 'fulfilled') continue;
      for (const song of r.value?.searchResult2?.song || []) {
        if (!merged.has(song.id)) merged.set(song.id, song);
      }
    }
    renderSearchResults(Array.from(merged.values()));
  } catch (err) {
    el.searchEmpty.textContent = '搜尋失敗：' + err.message;
  }
}

async function doYoutubeSearch(query) {
  openSearch();
  el.searchEmpty.textContent = '搜尋 YouTube 中…';
  el.searchResultsList.innerHTML = '';
  try {
    const resp = await serverApi(`/api/youtube/search?q=${encodeURIComponent(query)}`);
    const items = resp?.items || [];
    if (!items.length) {
      el.searchEmpty.textContent = '找不到相關 YouTube 影片。';
      return;
    }
    el.searchEmpty.classList.add('hidden');
    renderYoutubeResults(items);
  } catch (err) {
    el.searchEmpty.textContent = 'YouTube 搜尋失敗：' + err.message;
  }
}

function renderYoutubeResults(items) {
  el.searchResultsList.innerHTML = '';
  for (const item of items) {
    const video = item.snippet;
    const parsed = parseYoutubeTitle(video.title, video.channelTitle);
    const song = {
      id: item.id?.videoId,
      isYoutube: true,
      title: parsed.title,
      artist: parsed.artist,
      coverArt: video.thumbnails?.high?.url || video.thumbnails?.default?.url,
      duration: 0
    };

    const li = document.createElement('li');
    li.tabIndex = 0;

    const thumb = document.createElement('img');
    thumb.className = 'thumb';
    thumb.alt = '';
    thumb.src = song.coverArt || placeholderCover();
    li.appendChild(thumb);

    const info = document.createElement('div');
    info.className = 'info';
    const title = document.createElement('div');
    title.className = 'title';
    title.textContent = toTC(video.title) || '未知影片';
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = toTC(video.channelTitle) || '—';
    info.appendChild(title);
    info.appendChild(meta);
    li.appendChild(info);

    const action = document.createElement('button');
    action.className = 'btn-icon';
    action.setAttribute('aria-label', '加入播放列表');
    action.innerHTML = '<svg width="18" height="18"><use href="#icon-plus"></use></svg>';
    action.addEventListener('click', (e) => { e.stopPropagation(); addToQueue(song, !state.controller); });
    li.appendChild(action);

    const downloadBtn = document.createElement('button');
    downloadBtn.className = 'btn-icon download';
    downloadBtn.setAttribute('aria-label', '下載並播放');
    downloadBtn.innerHTML = '<svg width="18" height="18"><use href="#icon-download"></use></svg>';
    downloadBtn.addEventListener('click', (e) => { e.stopPropagation(); downloadAndPlay(song, downloadBtn); });
    li.appendChild(downloadBtn);

    li.addEventListener('click', () => addToQueue(song, !state.controller));
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter') addToQueue(song, !state.controller); });
    el.searchResultsList.appendChild(li);
  }
}

function renderSearchResults(songs, opts = {}) {
  el.searchResultsList.innerHTML = '';
  if (!songs.length) {
    el.searchEmpty.textContent = opts.emptyText || '找不到符合的歌曲。';
    el.searchEmpty.classList.remove('hidden');
    return;
  }
  el.searchEmpty.classList.add('hidden');
  if (opts.title) setPanelTitle(opts.title, !!opts.showBack);
  for (const song of songs) {
    const li = document.createElement('li');
    li.tabIndex = 0;
    li.dataset.id = song.id;

    const thumb = document.createElement('img');
    thumb.className = 'thumb';
    thumb.alt = '';
    thumb.src = song.coverArt ? coverUrl(song.coverArt) : placeholderCover();
    li.appendChild(thumb);

    const info = document.createElement('div');
    info.className = 'info';
    const title = document.createElement('div');
    title.className = 'title';
    title.textContent = toTC(song.title) || '未知歌曲';
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = toTC([song.artist, song.album].filter(Boolean).join(' · ')) || '—';
    if (song.duration) meta.textContent += ` · ${formatTime(song.duration)}`;
    info.appendChild(title);
    info.appendChild(meta);
    li.appendChild(info);

    const action = document.createElement('button');
    action.className = 'btn-icon';
    action.setAttribute('aria-label', '加入播放列表');
    action.innerHTML = '<svg width="18" height="18"><use href="#icon-plus"></use></svg>';
    action.addEventListener('click', (e) => { e.stopPropagation(); addToQueue(song, !state.controller); });
    li.appendChild(action);

    li.addEventListener('click', () => addToQueue(song, !state.controller));
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter') addToQueue(song, !state.controller); });
    el.searchResultsList.appendChild(li);
  }
}

function renderAlbums(albums) {
  el.searchResultsList.innerHTML = '';
  if (!albums.length) {
    el.searchEmpty.textContent = '沒有專輯。';
    el.searchEmpty.classList.remove('hidden');
    return;
  }
  el.searchEmpty.classList.add('hidden');
  for (const album of albums) {
    const li = document.createElement('li');
    li.tabIndex = 0;

    const thumb = document.createElement('img');
    thumb.className = 'thumb';
    thumb.alt = '';
    thumb.src = album.coverArt ? coverUrl(album.coverArt) : placeholderCover();
    li.appendChild(thumb);

    const info = document.createElement('div');
    info.className = 'info';
    const title = document.createElement('div');
    title.className = 'title';
    title.textContent = toTC(album.name) || '未知專輯';
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = toTC(album.artist) || '—';
    if (album.year) meta.textContent += ` · ${album.year}`;
    info.appendChild(title);
    info.appendChild(meta);
    li.appendChild(info);

    li.addEventListener('click', () => loadAlbumSongs(album));
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter') loadAlbumSongs(album); });
    el.searchResultsList.appendChild(li);
  }
}

async function loadAlbumSongs(album) {
  state.browseContext = { type: 'album', id: album.id };
  el.searchResultsList.innerHTML = '';
  el.searchEmpty.textContent = '載入歌曲中…';
  el.searchEmpty.classList.remove('hidden');
  try {
    const resp = await api('getAlbum', { id: album.id });
    const songs = resp?.album?.song || [];
    renderSearchResults(songs, {
      title: (toTC(album.name) || '專輯歌曲'),
      emptyText: '這張專輯沒有歌曲。',
      showBack: true
    });
  } catch (err) {
    el.searchEmpty.textContent = '載入歌曲失敗：' + err.message;
  }
}

async function loadArtists() {
  el.searchResultsList.innerHTML = '';
  el.searchEmpty.textContent = '載入藝人中…';
  el.searchEmpty.classList.remove('hidden');
  try {
    const resp = await api('getArtists');
    const artists = [];
    for (const index of resp?.artists?.index || []) {
      for (const artist of index.artist || []) artists.push(artist);
    }
    renderArtists(artists);
  } catch (err) {
    el.searchEmpty.textContent = '載入藝人失敗：' + err.message;
  }
}

function renderArtists(artists) {
  el.searchResultsList.innerHTML = '';
  if (!artists.length) {
    el.searchEmpty.textContent = '沒有藝人。';
    el.searchEmpty.classList.remove('hidden');
    return;
  }
  el.searchEmpty.classList.add('hidden');
  for (const artist of artists) {
    const li = document.createElement('li');
    li.tabIndex = 0;

    const thumb = document.createElement('div');
    thumb.className = 'thumb';
    thumb.style.display = 'grid';
    thumb.style.placeItems = 'center';
    thumb.style.background = 'var(--surface-2)';
    thumb.innerHTML = '<svg width="20" height="20"><use href="#icon-list-music"></use></svg>';
    li.appendChild(thumb);

    const info = document.createElement('div');
    info.className = 'info';
    const title = document.createElement('div');
    title.className = 'title';
    title.textContent = toTC(artist.name) || '未知藝人';
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = `${artist.albumCount || 0} 張專輯`;
    info.appendChild(title);
    info.appendChild(meta);
    li.appendChild(info);

    li.addEventListener('click', () => loadArtistAlbums(artist));
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter') loadArtistAlbums(artist); });
    el.searchResultsList.appendChild(li);
  }
}

async function loadArtistAlbums(artist) {
  state.browseContext = { type: 'artist', id: artist.id };
  el.searchResultsList.innerHTML = '';
  el.searchEmpty.textContent = '載入專輯中…';
  el.searchEmpty.classList.remove('hidden');
  try {
    const resp = await api('getArtist', { id: artist.id });
    renderAlbums(resp?.artist?.album || []);
    setPanelTitle(toTC(artist.name) || '藝人專輯', true);
  } catch (err) {
    el.searchEmpty.textContent = '載入專輯失敗：' + err.message;
  }
}

async function loadRandomSongs() {
  el.searchResultsList.innerHTML = '';
  el.searchEmpty.textContent = '載入歌曲中…';
  el.searchEmpty.classList.remove('hidden');
  try {
    const resp = await api('getRandomSongs', { size: 500 });
    renderSearchResults(resp?.randomSongs?.song || [], {
      title: '隨機歌曲',
      emptyText: '沒有歌曲。',
      showBack: false
    });
  } catch (err) {
    el.searchEmpty.textContent = '載入歌曲失敗：' + err.message;
  }
}

// --- Shared Queue (backend sync) ---
function applyServerState(s) {
  const prevSongId = state.currentSong?.id || null;
  state.queue = s.queue || [];
  state.currentIndex = s.currentIndex ?? -1;
  state.currentSong = s.currentSong || null;
  state.isPlaying = s.isPlaying || false;
  renderQueue();

  if (state.currentSong) {
    updateNowPlaying(state.currentSong);
    updateMvToggleUI();
    updateLyricsToggleUI();
    updateLyricsVisibility();
    setMvMode(!!state.currentSong?.isYoutube && state.mvEnabled);
    if (!state.controller && state.currentSong.id !== prevSongId) {
      playSong(state.currentSong);
    }
  } else {
    resetNowPlaying();
    updateMvToggleUI();
    updateLyricsToggleUI();
    updateLyricsVisibility();
    setMvMode(false);
  }

  if (!state.controller && state.currentSong && !state.currentSong.isYoutube) {
    if (state.isPlaying && el.audio.paused) {
      if (!el.audio.src || !el.audio.src.includes(state.currentSong.id)) {
        el.audio.src = streamUrl(state.currentSong.id);
      }
      el.audio.play().catch(err => console.error('Playback failed', err));
    }
    if (!state.isPlaying && !el.audio.paused) {
      el.audio.pause();
    }
  }
}

async function syncQueue() {
  try {
    const s = await serverApi('/api/state');
    applyServerState(s);
  } catch (e) {
    console.error('syncQueue error', e);
  }
}

function startSync() {
  syncQueue();
  const es = new EventSource('/api/events');
  es.addEventListener('message', (e) => {
    try {
      applyServerState(JSON.parse(e.data));
    } catch (err) {}
  });
  es.addEventListener('error', () => {});
}

async function addToQueue(song, playNow = false) {
  await serverApi('/api/queue/add', { method: 'POST', body: JSON.stringify(song) });
  await syncQueue();
  if (playNow) {
    const idx = state.queue.findIndex(s => s.id === song.id);
    if (idx >= 0) await playIndex(idx);
  } else {
    closeSearch();
  }
}

function youtubeUrl(id) {
  return `https://www.youtube.com/watch?v=${id}`;
}

function setDownloadButton(btn, phase, detail = '') {
  if (!btn) return;
  if (phase === 'idle') {
    btn.disabled = false;
    btn.classList.remove('downloading');
    btn.innerHTML = '<svg width="18" height="18"><use href="#icon-download"></use></svg>';
    btn.setAttribute('aria-label', '下載並播放');
  } else if (phase === 'preparing' || phase === 'pending' || phase === 'queued' || phase === 'downloading' || phase === 'postprocessing') {
    btn.disabled = true;
    btn.classList.add('downloading');
    const pct = detail ? ` ${detail}` : '';
    btn.innerHTML = `<span class="dl-spinner"></span><span class="dl-label">下載中${pct}</span>`;
    btn.setAttribute('aria-label', `下載中${pct}`);
  } else if (phase === 'scan') {
    btn.disabled = true;
    btn.classList.add('downloading');
    btn.innerHTML = `<span class="dl-spinner"></span><span class="dl-label">匯入中</span>`;
    btn.setAttribute('aria-label', '匯入中');
  } else if (phase === 'error') {
    btn.disabled = false;
    btn.classList.remove('downloading');
    btn.innerHTML = '<svg width="18" height="18"><use href="#icon-download"></use></svg>';
    btn.setAttribute('aria-label', `下載失敗：${detail}`);
  }
}

function cleanupDownload(url) {
  const info = state.activeDownloads.get(url);
  if (info?.interval) clearInterval(info.interval);
  state.activeDownloads.delete(url);
}

async function downloadAndPlay(song, btn) {
  const url = youtubeUrl(song.id);
  if (state.activeDownloads.has(url)) return;

  state.activeDownloads.set(url, { btn, interval: null });
  setDownloadButton(btn, 'pending');

  try {
    await serverApi('/api/metube/download', {
      method: 'POST',
      body: JSON.stringify({ url, title: song.title, artist: song.artist })
    });
  } catch (err) {
    setDownloadButton(btn, 'error', err.message);
    cleanupDownload(url);
    return;
  }

  let finished = false;
  const interval = setInterval(async () => {
    try {
      const status = await serverApi(`/api/metube/status?url=${encodeURIComponent(url)}`);
      const phase = status.status;
      const pct = status.percent ? `${Math.round(status.percent)}%` : '';

      if (phase === 'finished') {
        finished = true;
        clearInterval(interval);
        state.activeDownloads.get(url).interval = null;
        await importDownloadedSong(song, btn, url);
      } else if (phase === 'error') {
        finished = true;
        clearInterval(interval);
        setDownloadButton(btn, 'error', status.error || status.msg || 'unknown');
        cleanupDownload(url);
      } else {
        setDownloadButton(btn, phase, pct);
      }
    } catch (err) {
      // keep polling; surface only on terminal states
      console.warn('metube status poll', err);
    }
  }, 3000);

  state.activeDownloads.get(url).interval = interval;

  // Safety cleanup if the user leaves the panel
  setTimeout(() => {
    if (!finished) {
      clearInterval(interval);
      setDownloadButton(btn, 'error', 'timeout');
      cleanupDownload(url);
    }
  }, 600000); // 10 min hard cap
}

async function importDownloadedSong(original, btn, url) {
  setDownloadButton(btn, 'scan');
  try {
    await serverApi('/api/navidrome/scan', { method: 'POST' });
  } catch (err) {
    setDownloadButton(btn, 'error', err.message);
    cleanupDownload(url);
    return;
  }

  let scanned = false;
  const scanTimer = setInterval(async () => {
    try {
      const status = await serverApi('/api/navidrome/scan-status');
      const scanning = status?.['subsonic-response']?.scanStatus?.scanning;
      if (!scanning) {
        clearInterval(scanTimer);
        scanned = true;
        await findAndPlayImportedSong(original, btn, url);
      }
    } catch (err) {
      console.warn('scan status poll', err);
    }
  }, 3000);

  setTimeout(() => {
    if (!scanned) {
      clearInterval(scanTimer);
      setDownloadButton(btn, 'error', 'scan timeout');
      cleanupDownload(url);
    }
  }, 300000); // 5 min scan cap
}

async function findAndPlayImportedSong(original, btn, url) {
  try {
    const q = `${original.artist || ''} ${original.title || ''}`.trim();
    const resp = await api('search3', { query: q, songCount: 20, artistCount: 0, albumCount: 0 });
    const songs = resp?.searchResult3?.song || [];
    const match = songs.find(s => {
      const t = (s.title || '').toLowerCase();
      const a = (s.artist || '').toLowerCase();
      const ot = (original.title || '').toLowerCase();
      const oa = (original.artist || '').toLowerCase();
      return t.includes(ot) || ot.includes(t) || (a && (a.includes(oa) || oa.includes(a)));
    }) || songs[0];

    if (!match) throw new Error('掃描後找不到歌曲');

    const song = {
      id: match.id,
      title: match.title,
      artist: match.artist,
      album: match.album,
      coverArt: match.coverArt,
      duration: match.duration
    };

    setDownloadButton(btn, 'idle');
    cleanupDownload(url);
    await addToQueue(song, true);
  } catch (err) {
    setDownloadButton(btn, 'error', err.message);
    cleanupDownload(url);
  }
}

async function removeFromQueue(idx) {
  if (idx < 0 || idx >= state.queue.length) return;
  await serverApi('/api/queue/remove', { method: 'POST', body: JSON.stringify({ index: idx }) });
  await syncQueue();
}

async function clearQueue() {
  await serverApi('/api/queue/clear', { method: 'POST' });
  await syncQueue();
  stop();
  renderEmptyLyrics();
  resetNowPlaying();
}

async function playIndex(idx) {
  if (idx < 0 || idx >= state.queue.length) return;
  await serverApi('/api/control/play', { method: 'POST', body: JSON.stringify({ index: idx }) });
  await syncQueue();
  playSong(state.queue[idx]);
}

async function next() {
  await serverApi('/api/control/next', { method: 'POST' });
  await syncQueue();
  if (state.currentSong) playSong(state.currentSong);
}

async function prev() {
  await serverApi('/api/control/prev', { method: 'POST' });
  await syncQueue();
  if (state.currentSong) playSong(state.currentSong);
}

function renderQueue() {
  el.queueList.innerHTML = '';
  if (!state.queue.length) {
    el.queueEmpty.classList.remove('hidden');
    return;
  }
  el.queueEmpty.classList.add('hidden');

  let dragSrcIdx = -1;

  state.queue.forEach((song, i) => {
    const li = document.createElement('li');
    li.className = i === state.currentIndex ? 'current' : '';
    li.tabIndex = 0;
    li.draggable = true;
    li.dataset.index = String(i);

    const dragHandle = document.createElement('span');
    dragHandle.className = 'drag-handle';
    dragHandle.setAttribute('aria-hidden', 'true');
    dragHandle.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="5" r="1"></circle><circle cx="9" cy="12" r="1"></circle><circle cx="9" cy="19" r="1"></circle><circle cx="15" cy="5" r="1"></circle><circle cx="15" cy="12" r="1"></circle><circle cx="15" cy="19" r="1"></circle></svg>';
    li.appendChild(dragHandle);

    const num = document.createElement('span');
    num.className = 'num';
    num.textContent = String(i + 1).padStart(2, '0');
    li.appendChild(num);

    const info = document.createElement('div');
    info.className = 'info';
    const title = document.createElement('div');
    title.className = 'title';
    title.textContent = toTC(song.title) || '未知歌曲';
    const artist = document.createElement('div');
    artist.className = 'artist';
    artist.textContent = toTC(song.artist) || '—';
    info.appendChild(title);
    info.appendChild(artist);
    li.appendChild(info);

    const remove = document.createElement('button');
    remove.className = 'btn-icon remove';
    remove.setAttribute('aria-label', '移除');
    remove.innerHTML = '<svg width="16" height="16"><use href="#icon-x"></use></svg>';
    remove.addEventListener('click', (e) => { e.stopPropagation(); removeFromQueue(i); });
    li.appendChild(remove);

    li.addEventListener('click', () => playIndex(i));
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter') playIndex(i); });

    li.addEventListener('dragstart', (e) => {
      dragSrcIdx = i;
      li.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(i));
    });

    li.addEventListener('dragend', () => {
      li.classList.remove('dragging');
      dragSrcIdx = -1;
      el.queueList.querySelectorAll('li').forEach(item => item.classList.remove('drag-over'));
    });

    li.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const targetIdx = Number(li.dataset.index);
      if (targetIdx === dragSrcIdx) {
        li.classList.remove('drag-over');
      } else {
        li.classList.add('drag-over');
      }
    });

    li.addEventListener('dragleave', () => {
      li.classList.remove('drag-over');
    });

    li.addEventListener('drop', async (e) => {
      e.preventDefault();
      const targetIdx = Number(li.dataset.index);
      if (targetIdx === dragSrcIdx || dragSrcIdx < 0) return;
      await reorderQueue(dragSrcIdx, targetIdx);
    });

    el.queueList.appendChild(li);
  });
}

async function reorderQueue(from, to) {
  try {
    await serverApi('/api/queue/reorder', {
      method: 'POST',
      body: JSON.stringify({ from, to })
    });
    await syncQueue();
  } catch (err) {
    console.error('reorder failed', err);
  }
}

function toggleQueue() {
  state.queueOpen = !state.queueOpen;
  el.queuePanel.classList.toggle('open', state.queueOpen);
  el.queuePanel.setAttribute('aria-hidden', String(!state.queueOpen));
  el.queueToggle.setAttribute('aria-pressed', String(state.queueOpen));
  el.playerScreen.classList.toggle('queue-closed', !state.queueOpen);
}

// --- Playback ---
function coverUrl(coverArt, size = 300) {
  return apiUrl('getCoverArt', { id: coverArt, size }).toString();
}

function placeholderCover() {
  return 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 1 1%22%3E%3Crect width=%221%22 height=%221%22 fill=%22%2327272a%22/%3E%3C/svg%3E';
}

function streamUrl(id) {
  return apiUrl('stream', { id, format: 'raw' }).toString();
}

function resetNowPlaying() {
  el.trackTitle.textContent = '—';
  el.trackArtist.textContent = '—';
  el.coverArt.innerHTML = '';
  el.currentTime.textContent = '0:00';
  el.totalTime.textContent = '0:00';
  el.progressBar.value = 0;
  el.progressBar.max = 0;
  updateMvToggleUI();
  if (el.lyricsBg) {
    el.lyricsBg.classList.add('no-cover');
    el.lyricsBg.style.backgroundImage = '';
  }
}

function coverImageSrc(song, size = 300) {
  if (!song.coverArt) return placeholderCover();
  if (song.isYoutube || /^https?:\/\//i.test(song.coverArt)) return song.coverArt;
  return coverUrl(song.coverArt, size);
}

function setMvMode(isMv) {
  document.body.classList.toggle('mv-mode', !!isMv);
}

function updateMvToggleUI() {
  if (!el.mvToggle) return;
  const isYoutube = !!state.currentSong?.isYoutube;
  el.mvToggle.classList.toggle('hidden', !isYoutube);
  el.mvToggle.setAttribute('aria-pressed', String(state.mvEnabled));
}

function toggleMv() {
  if (!state.currentSong?.isYoutube) return;
  state.mvEnabled = !state.mvEnabled;
  updateMvToggleUI();
  updateLyricsToggleUI();
  updateLyricsVisibility();
  const isMv = state.mvEnabled;
  setMvMode(isMv);
  showYoutubePlayer(isMv);
  if (isMv && youtubeReady && !youtubePlayer) {
    createYoutubePlayer(state.currentSong.id);
  } else if (isMv && !youtubeReady) {
    loadYoutubeApi();
  }
  // Re-render lyrics layout and force active line recalculation
  if (state.lyrics.length) {
    renderLyrics(state.lyrics, state.lyricsSynced);
    const t = state.currentSong.isYoutube
      ? (youtubePlayer?.getCurrentTime ? youtubePlayer.getCurrentTime() : 0)
      : (el.audio.currentTime || 0);
    updateLyrics(t * 1000);
  }
}

function updateLyricsVisibility() {
  document.body.classList.toggle('lyrics-hidden', !!(state.currentSong?.isYoutube && state.mvEnabled && !state.lyricsEnabled));
}

function updateLyricsToggleUI() {
  if (!el.lyricsToggle) return;
  const show = !!state.currentSong?.isYoutube && state.mvEnabled;
  el.lyricsToggle.classList.toggle('hidden', !show);
  el.lyricsToggle.setAttribute('aria-pressed', String(state.lyricsEnabled));
}

function toggleLyrics() {
  if (!state.currentSong?.isYoutube || !state.mvEnabled) return;
  state.lyricsEnabled = !state.lyricsEnabled;
  updateLyricsToggleUI();
  updateLyricsVisibility();
}

function updateNowPlaying(song) {
  el.trackTitle.textContent = toTC(song.title) || '未知歌曲';
  el.trackArtist.textContent = toTC(song.artist) || '—';
  el.coverArt.innerHTML = '';
  const img = document.createElement('img');
  img.alt = '';
  img.src = coverImageSrc(song);
  el.coverArt.appendChild(img);
  if (el.lyricsBg) {
    if (song.coverArt) {
      el.lyricsBg.style.backgroundImage = `url(${coverImageSrc(song, 600)})`;
      el.lyricsBg.classList.remove('no-cover');
    } else {
      el.lyricsBg.classList.add('no-cover');
      el.lyricsBg.style.backgroundImage = '';
    }
  }
}

function playSong(song) {
  state.currentSong = song;
  updateNowPlaying(song);
  updateMvToggleUI();
  updateLyricsToggleUI();
  updateLyricsVisibility();
  setMvMode(!!song?.isYoutube && state.mvEnabled);
  renderQueue();
  loadLyrics(song);
  if (state.controller) return;
  if (song.isYoutube) {
    el.audio.pause();
    el.audio.src = '';
    showYoutubePlayer(state.mvEnabled);
    if (state.mvEnabled && youtubeReady) {
      createYoutubePlayer(song.id);
    } else if (state.mvEnabled) {
      loadYoutubeApi();
    }
  } else {
    destroyYoutubePlayer();
    el.audio.src = streamUrl(song.id);
    el.audio.play().catch(err => console.error('Playback failed', err));
  }
}

function play() {
  if (state.controller) return;
  if (state.currentSong?.isYoutube) {
    playYoutube();
  } else {
    el.audio.play().catch(() => {});
  }
}
function pause() {
  if (state.controller) return;
  if (state.currentSong?.isYoutube) {
    pauseYoutube();
  } else {
    el.audio.pause();
  }
}
function stop() {
  if (state.controller) return;
  if (state.currentSong?.isYoutube) {
    stopYoutube();
  } else {
    el.audio.pause();
    el.audio.src = '';
  }
}

async function togglePlay() {
  if (!state.currentSong) {
    if (state.queue.length) await playIndex(0);
    return;
  }
  if (state.controller) return;
  if (state.currentSong.isYoutube) {
    try {
      const isPaused = !youtubePlayer || youtubePlayer.getPlayerState() !== YT.PlayerState.PLAYING;
      if (isPaused) {
        await serverApi('/api/control/play', { method: 'POST', body: JSON.stringify({ index: state.currentIndex }) });
        playYoutube();
      } else {
        await serverApi('/api/control/pause', { method: 'POST' });
        pauseYoutube();
      }
    } catch (e) {}
  } else {
    if (el.audio.paused) {
      await serverApi('/api/control/play', { method: 'POST', body: JSON.stringify({ index: state.currentIndex }) });
      play();
    } else {
      await serverApi('/api/control/pause', { method: 'POST' });
      pause();
    }
  }
  syncQueue();
}

function onPlayStateChange() {
  const paused = state.currentSong?.isYoutube
    ? (!youtubePlayer || youtubePlayer.getPlayerState() !== YT.PlayerState.PLAYING)
    : el.audio.paused;
  el.playIcon.classList.toggle('hidden', !paused);
  el.pauseIcon.classList.toggle('hidden', paused);
  el.playBtn.setAttribute('aria-label', paused ? '播放' : '暫停');
  manageIdleClass();
}

function updateProgressUI(t, d) {
  el.currentTime.textContent = formatTime(t);
  if (d) {
    el.totalTime.textContent = formatTime(d);
    el.progressBar.max = Math.floor(d);
    if (!el.progressBar.matches(':active')) {
      el.progressBar.value = Math.floor(t);
    }
    const pct = (t / d) * 100;
    el.progressBar.style.setProperty('--fill', `${pct}%`);
  } else {
    el.progressBar.style.setProperty('--fill', '0%');
  }
}

function onTimeUpdate() {
  const t = el.audio.currentTime;
  const d = el.audio.duration || 0;
  updateProgressUI(t, d);
  updateLyrics(t * 1000);
}

async function onSeek() {
  if (state.currentSong?.isYoutube) {
    const time = Number(el.progressBar.value);
    seekYoutube(time);
    try {
      await serverApi('/api/control/seek', { method: 'POST', body: JSON.stringify({ time }) });
    } catch (e) {}
    return;
  }
  if (!isFinite(el.audio.duration)) return;
  const time = Number(el.progressBar.value);
  el.audio.currentTime = time;
  try {
    await serverApi('/api/control/seek', { method: 'POST', body: JSON.stringify({ time }) });
  } catch (e) {}
}

// --- YouTube player ---
let youtubePlayer = null;
let youtubeReady = false;
let youtubeProgressTimer = null;

function loadYoutubeApi() {
  if (window.YT || document.getElementById('youtube-api-script')) return;
  const tag = document.createElement('script');
  tag.id = 'youtube-api-script';
  tag.src = 'https://www.youtube.com/iframe_api';
  const first = document.getElementsByTagName('script')[0];
  first.parentNode.insertBefore(tag, first);
}

window.onYouTubeIframeAPIReady = () => {
  youtubeReady = true;
  if (state.currentSong?.isYoutube) {
    createYoutubePlayer(state.currentSong.id);
  }
};

function createYoutubePlayer(videoId) {
  if (!youtubeReady || !el.youtubePlayer) return;
  if (youtubePlayer) {
    youtubePlayer.loadVideoById(videoId);
    return;
  }
  youtubePlayer = new YT.Player('youtube-player-inner', {
    videoId,
    playerVars: {
      autoplay: 1,
      playsinline: 1,
      controls: 0,
      disablekb: 1,
      modestbranding: 1,
      rel: 0,
      fs: 0,
      iv_load_policy: 3,
      cc_load_policy: 3
    },
    events: {
      onReady: () => {
        youtubePlayer.playVideo();
        syncYoutubeProgress();
      },
      onStateChange: (e) => {
        const paused = e.data !== YT.PlayerState.PLAYING;
        updatePlayIcons( paused);
        if (!paused) syncYoutubeProgress();
      }
    }
  });
}

function destroyYoutubePlayer() {
  if (youtubeProgressTimer) {
    clearInterval(youtubeProgressTimer);
    youtubeProgressTimer = null;
  }
  if (youtubePlayer) {
    try { youtubePlayer.destroy(); } catch (e) {}
    youtubePlayer = null;
  }
  if (el.youtubePlayer) {
    el.youtubePlayer.innerHTML = '';
    el.youtubePlayer.classList.add('hidden');
    el.youtubePlayer.setAttribute('aria-hidden', 'true');
  }
}

function showYoutubePlayer(show) {
  const container = el.youtubePlayer || document.getElementById('youtube-player');
  if (!container) return;
  container.classList.remove('hidden');
  if (!show) container.classList.add('hidden');
  container.setAttribute('aria-hidden', String(!show));
}

function syncYoutubeProgress() {
  if (youtubeProgressTimer) return;
  youtubeProgressTimer = setInterval(() => {
    try {
      if (!youtubePlayer || !youtubePlayer.getCurrentTime) return;
      const t = youtubePlayer.getCurrentTime();
      const d = youtubePlayer.getDuration();
      updateProgressUI(t, d);
      updateLyrics(t * 1000);
    } catch (e) {}
  }, 500);
}

function updatePlayIcons(paused) {
  el.playIcon.classList.toggle('hidden', !paused);
  el.pauseIcon.classList.toggle('hidden', paused);
  el.playBtn.setAttribute('aria-label', paused ? '播放' : '暫停');
}

function playYoutube() {
  try { if (youtubePlayer && youtubePlayer.playVideo) youtubePlayer.playVideo(); } catch (e) {}
}

function pauseYoutube() {
  try { if (youtubePlayer && youtubePlayer.pauseVideo) youtubePlayer.pauseVideo(); } catch (e) {}
}

function seekYoutube(seconds) {
  try { if (youtubePlayer && youtubePlayer.seekTo) youtubePlayer.seekTo(seconds, true); } catch (e) {}
}

function stopYoutube() {
  try { if (youtubePlayer && youtubePlayer.stopVideo) youtubePlayer.stopVideo(); } catch (e) {}
}

// --- Lyrics ---
function isLyricsMetaLine(text) {
  const t = text.trim();
  // Skip common credit/metadata lines like "詞：黃偉文", "作曲：陳小霞", "演唱：王菲", etc.
  // Require the keyword to be at the start and followed by a colon, so real lyrics like "詞不達意" are not removed.
  return /^(词|詞|曲|編|编|監|监|演唱|歌手|专辑|專輯|album|artist|title|lyrics|composer|music|producer|arranged|mixed|mastered|製作|作词|作詞|作曲|编曲|編曲|监制|監製)\s*[:：]/i.test(t);
}

function parseLrc(text) {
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
      const time = ((min * 60 + sec) * 1000 + ms) + offset;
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
  return { lines: sorted, synced, offset };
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

async function loadLyrics(song) {
  state.lyrics = [];
  state.activeLine = -1;
  state.lyricsSynced = false;
  state.lyricsOffset = 0;
  renderLoadingLyrics();

  let lines = [];
  let synced = false;
  let offset = 0;
  let source = '';
  let attempts = [];

  if (!song.isYoutube) {
    try {
      const resp = await api('getLyricsBySongId', { id: song.id });
      const list = resp?.lyricsList?.structuredLyrics || [];
      if (list.length) {
        const chosen = list.find(l => l.synced) || list[0];
        synced = !!chosen.synced;
        offset = Number(chosen.offset) || 0;
        lines = (chosen.line || [])
          .filter(l => !isLyricsMetaLine(l.value || ''))
          .map(l => ({
            time: typeof l.start === 'number' ? l.start : null,
            end: typeof l.end === 'number' ? l.end : null,
            text: l.value || ''
          }));
        source = 'navidrome';
        attempts.push({ provider: 'navidrome', label: 'Navidrome', found: true, source: 'navidrome' });
      }
    } catch (e) {
      console.warn('getLyricsBySongId failed', e);
    }
  }

  if (!lines.length) {
    try {
      const artist = encodeURIComponent(song.artist || '');
      const title = encodeURIComponent(song.title || '');
      const resp = await serverApi(`/api/lyrics/search?artist=${artist}&title=${title}`);
      attempts = resp?.attempts || [];
      if (resp?.lyrics) {
        const parsed = parseLrc(resp.lyrics);
        lines = parsed.lines;
        synced = parsed.synced;
        offset = parsed.offset;
        source = resp.source || '';
      }
    } catch (e) {
      console.warn('lyrics search failed', e);
    }
  }

  if (!lines.length) {
    renderNoLyrics(song, attempts);
    return;
  }

  if (synced) {
    lines.sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity));
  }
  state.lyrics = lines;
  state.lyricsSynced = synced;
  state.lyricsOffset = offset;
  updateLyricsOffsetUI();
  renderLyrics(lines, synced, source, attempts);
}

function renderLoadingLyrics() {
  el.lyricsContent.innerHTML = '<p class="empty-lyrics">載入歌詞中…</p>';
}

function renderNoLyrics(song, attempts = []) {
  state.activeLine = -1;
  if (song.isYoutube && state.mvEnabled) {
    el.lyricsContent.innerHTML = '';
    showYoutubePlayer(true);
    return;
  }
  showYoutubePlayer(false);
  const wrap = document.createElement('div');
  wrap.className = 'no-lyrics-cover-wrap';

  const img = document.createElement('img');
  img.className = 'no-lyrics-cover';
  img.alt = song.title || '';
  img.src = coverImageSrc(song, 600);
  wrap.appendChild(img);

  const status = document.createElement('p');
  status.className = 'lyrics-status';
  if (attempts.length) {
    const tried = attempts.map(a => a.label || providerLabel(a.provider)).join('、');
    status.textContent = `找不到歌詞（已嘗試：${tried}）`;
  } else {
    status.textContent = '找不到歌詞';
  }
  wrap.appendChild(status);

  const form = document.createElement('form');
  form.className = 'lyrics-search-form';
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const artist = form.querySelector('[name="artist"]').value.trim();
    const title = form.querySelector('[name="title"]').value.trim();
    if (!artist && !title) return;
    manualLyricsSearch(song, artist, title);
  });

  const artistInput = document.createElement('input');
  artistInput.type = 'text';
  artistInput.name = 'artist';
  artistInput.placeholder = '歌手';
  artistInput.value = song.artist || '';
  artistInput.setAttribute('aria-label', '歌手');

  const titleInput = document.createElement('input');
  titleInput.type = 'text';
  titleInput.name = 'title';
  titleInput.placeholder = '歌名';
  titleInput.value = song.title || '';
  titleInput.setAttribute('aria-label', '歌名');

  const submit = document.createElement('button');
  submit.type = 'submit';
  submit.className = 'btn-primary';
  submit.textContent = '重新搜尋歌詞';

  form.appendChild(artistInput);
  form.appendChild(titleInput);
  form.appendChild(submit);
  wrap.appendChild(form);

  el.lyricsContent.innerHTML = '';
  el.lyricsContent.appendChild(wrap);
}

async function manualLyricsSearch(song, artist, title) {
  state.lyrics = [];
  state.activeLine = -1;
  state.lyricsSynced = false;
  state.lyricsOffset = 0;
  renderLoadingLyrics();

  let lines = [];
  let synced = false;
  let offset = 0;
  let source = '';
  let attempts = [];

  try {
    const encArtist = encodeURIComponent(artist || '');
    const encTitle = encodeURIComponent(title || '');
    const resp = await serverApi(`/api/lyrics/search?artist=${encArtist}&title=${encTitle}`);
    attempts = resp?.attempts || [];
    if (resp?.lyrics) {
      const parsed = parseLrc(resp.lyrics);
      lines = parsed.lines;
      synced = parsed.synced;
      offset = parsed.offset;
      source = resp.source || '';
    }
  } catch (e) {
    console.warn('manual lyrics search failed', e);
  }

  if (!lines.length) {
    renderNoLyrics({ ...song, artist, title }, attempts);
    return;
  }

  if (synced) {
    lines.sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity));
  }
  state.lyrics = lines;
  state.lyricsSynced = synced;
  state.lyricsOffset = offset;
  updateLyricsOffsetUI();
  renderLyrics(lines, synced, source, attempts);
}

function renderEmptyLyrics() {
  showYoutubePlayer(false);
  setMvMode(false);
  el.lyricsContent.innerHTML = '<p class="empty-lyrics">選擇一首歌開始播放，歌詞會即時同步顯示。</p>';
}

function renderLyrics(lines, synced, source = '', attempts = []) {
  if (!state.currentSong?.isYoutube) showYoutubePlayer(false);
  if (state.currentSong?.isYoutube) showYoutubePlayer(state.mvEnabled);
  state.activeLine = -1;
  el.lyricsContent.innerHTML = '';
  const frag = document.createDocumentFragment();

  if (source) {
    const meta = document.createElement('div');
    meta.className = 'lyrics-source';
    const foundFrom = attempts.find(a => a.found && a.source === source)?.label || providerLabel(source);
    meta.textContent = `歌詞來源：${foundFrom}`;
    frag.appendChild(meta);
  }

  lines.forEach((line, i) => {
    const div = document.createElement('div');
    div.className = 'line' + (synced ? '' : ' unsynced');
    div.textContent = toTC(line.text.trim()) || '\u00A0';
    div.dataset.index = i;
    line.el = div;
    if (synced && line.time !== null) {
      div.addEventListener('click', () => {
        const targetTime = (line.time + state.lyricsOffset) / 1000;
        if (state.currentSong?.isYoutube) {
          seekYoutube(targetTime);
        } else {
          el.audio.currentTime = targetTime;
        }
      });
    }
    frag.appendChild(div);
  });
  el.lyricsContent.appendChild(frag);
}

function estimateActiveLine(currentSec) {
  const d = state.currentSong?.isYoutube
    ? (youtubePlayer?.getDuration ? youtubePlayer.getDuration() : 0)
    : (el.audio.duration || 0);
  if (!d || !state.lyrics.length) return -1;
  const perLine = d / state.lyrics.length;
  return Math.min(Math.floor(currentSec / perLine), state.lyrics.length - 1);
}

function updateLyrics(currentMs) {
  if (!state.lyrics.length) return;
  let idx = -1;
  const isMv = document.body.classList.contains('mv-mode');

  if (state.lyricsSynced) {
    const adjusted = currentMs - state.lyricsOffset;
    for (let i = 0; i < state.lyrics.length; i++) {
      const t = state.lyrics[i].time;
      if (t !== null && adjusted >= t) idx = i;
      else if (t !== null) break;
    }
  } else if (isMv) {
    const adjustedSec = (currentMs - state.lyricsOffset) / 1000;
    idx = estimateActiveLine(adjustedSec);
  } else {
    return;
  }

  if (idx === state.activeLine) return;

  const children = el.lyricsContent.querySelectorAll('.line');
  for (let i = 0; i < children.length; i++) {
    children[i].classList.remove('active', 'past');
    if (i < idx) children[i].classList.add('past');
    else if (i === idx) children[i].classList.add('active');
  }
  state.activeLine = idx;
  if (idx >= 0 && children[idx] && !isMv) {
    children[idx].scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

function updateLyricsOffsetUI() {
  if (!el.lyricsOffsetValue) return;
  const s = state.lyricsOffset / 1000;
  el.lyricsOffsetValue.textContent = (s >= 0 ? '+' : '') + s.toFixed(1) + 's';
}

function adjustLyricsOffset(deltaSec) {
  state.lyricsOffset += deltaSec * 1000;
  updateLyricsOffsetUI();
  const t = state.currentSong?.isYoutube
    ? (youtubePlayer?.getCurrentTime ? youtubePlayer.getCurrentTime() : 0)
    : (el.audio.currentTime || 0);
  updateLyrics(t * 1000);
}

// --- Volume ---
function updateRangeFill(range) {
  const min = Number(range.min) || 0;
  const max = Number(range.max) || 1;
  const val = Number(range.value) || 0;
  const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
  range.style.setProperty('--fill', `${pct}%`);
}

function setVolume(v) {
  const vol = Math.max(0, Math.min(1, v));
  el.audio.volume = vol;
  el.volumeBar.value = vol;
  updateRangeFill(el.volumeBar);
  if (vol > 0 && el.audio.muted) el.audio.muted = false;
}

function toggleMute() {
  if (el.audio.muted) {
    el.audio.muted = false;
    el.volumeBar.value = state.lastVolume || 1;
    el.audio.volume = state.lastVolume || 1;
  } else {
    state.lastVolume = el.audio.volume || 1;
    el.audio.muted = true;
    el.volumeBar.value = 0;
  }
  updateRangeFill(el.volumeBar);
  updateVolumeIcon();
}

function updateVolumeIcon() {
  const muted = el.audio.muted || el.audio.volume === 0;
  el.volumeIcon.classList.toggle('hidden', muted);
  el.muteIcon.classList.toggle('hidden', !muted);
  el.muteBtn.setAttribute('aria-label', muted ? '取消靜音' : '靜音');
}

// --- Idle mode: auto-hide chrome while playing ---
let idleTimer = null;
function manageIdleClass() {
  document.body.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => document.body.classList.add('idle'), 3000);
}

function startIdleWatcher() {
  const events = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'click'];
  events.forEach(evt => document.addEventListener(evt, manageIdleClass, { passive: true }));
}

function toggleFullscreen() {
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  } else {
    document.documentElement.requestFullscreen().catch(() => {});
  }
}

function updateFullscreenIcon() {
  const isFullscreen = !!document.fullscreenElement;
  el.fullscreenIcon.classList.toggle('hidden', isFullscreen);
  el.fullscreenExitIcon.classList.toggle('hidden', !isFullscreen);
  el.fullscreenBtn.setAttribute('aria-label', isFullscreen ? '退出全螢幕' : '全螢幕');
}

// --- Init ---
function cacheElements() {
  el.loginScreen = $('#login-screen');
  el.playerScreen = $('#player-screen');
  el.loginError = $('#login-error');
  el.envLoginMessage = $('#env-login-message');

  el.qrCorner = $('#qr-corner');
  el.qrCornerImg = $('#qr-corner-img');
  el.youtubePlayer = $('#youtube-player');
  el.searchInput = $('#search-input');
  el.searchBtn = $('#search-btn');
  el.searchResults = $('#search-results');
  el.searchResultsList = $('#search-results-list');
  el.searchEmpty = $('#search-empty');
  el.closeSearchBtn = $('#close-search');
  el.libraryBtn = $('#library-btn');
  el.browseTabs = $('#browse-tabs');
  el.panelTitle = $('#panel-title');
  el.browseBack = $('#browse-back');

  el.queueToggle = $('#queue-toggle');
  el.queuePanel = $('#queue-panel');
  el.queueList = $('#queue-list');
  el.queueEmpty = $('#queue-empty');
  el.clearQueueBtn = $('#clear-queue');

  el.audio = $('#audio');
  el.playBtn = $('#play-btn');
  el.playIcon = $('#play-icon');
  el.pauseIcon = $('#pause-icon');
  el.prevBtn = $('#prev-btn');
  el.nextBtn = $('#next-btn');
  el.progressBar = $('#progress-bar');
  el.currentTime = $('#current-time');
  el.totalTime = $('#total-time');
  el.volumeBar = $('#volume-bar');
  el.muteBtn = $('#mute-btn');
  el.volumeIcon = $('#volume-icon');
  el.muteIcon = $('#mute-icon');
  el.fullscreenBtn = $('#fullscreen-btn');
  el.fullscreenIcon = $('#fullscreen-icon');
  el.fullscreenExitIcon = $('#fullscreen-exit-icon');
  el.mvToggle = $('#mv-toggle');
  el.lyricsToggle = $('#lyrics-toggle');

  el.trackTitle = $('#track-title');
  el.trackArtist = $('#track-artist');
  el.coverArt = $('#cover-art');
  el.lyricsContent = $('#lyrics-content');
  el.lyricsBg = $('#lyrics-bg');
  el.lyricsOffsetMinus = $('#lyrics-offset-minus');
  el.lyricsOffsetPlus = $('#lyrics-offset-plus');
  el.lyricsOffsetValue = $('#lyrics-offset-value');
}

function bindEvents() {
  el.searchBtn.addEventListener('click', doSearch);
  el.searchInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') doSearch(); });
  el.closeSearchBtn.addEventListener('click', closeSearch);
  el.libraryBtn.addEventListener('click', () => openBrowse('artists'));
  el.browseTabs.addEventListener('click', onBrowseTabClick);
  el.browseBack.addEventListener('click', onBrowseBack);

  el.queueToggle.addEventListener('click', toggleQueue);
  el.clearQueueBtn.addEventListener('click', clearQueue);

  el.playBtn.addEventListener('click', togglePlay);
  el.prevBtn.addEventListener('click', prev);
  el.nextBtn.addEventListener('click', next);
  el.audio.addEventListener('play', onPlayStateChange);
  el.audio.addEventListener('pause', onPlayStateChange);
  el.audio.addEventListener('ended', next);
  el.audio.addEventListener('timeupdate', onTimeUpdate);
  el.audio.addEventListener('loadedmetadata', onTimeUpdate);
  el.progressBar.addEventListener('input', onSeek);

  el.volumeBar.addEventListener('input', (e) => setVolume(parseFloat(e.target.value)));
  el.muteBtn.addEventListener('click', toggleMute);
  el.audio.addEventListener('volumechange', updateVolumeIcon);
  el.fullscreenBtn.addEventListener('click', toggleFullscreen);
  document.addEventListener('fullscreenchange', updateFullscreenIcon);
  if (el.mvToggle) el.mvToggle.addEventListener('click', toggleMv);
  if (el.lyricsToggle) el.lyricsToggle.addEventListener('click', toggleLyrics);

  if (el.lyricsOffsetMinus && el.lyricsOffsetPlus) {
    el.lyricsOffsetMinus.addEventListener('click', () => adjustLyricsOffset(-0.5));
    el.lyricsOffsetPlus.addEventListener('click', () => adjustLyricsOffset(0.5));
  }

  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT') return;
    if (e.code === 'Space') {
      e.preventDefault();
      togglePlay();
    } else if (e.code === 'ArrowLeft') {
      prev();
    } else if (e.code === 'ArrowRight') {
      next();
    } else if (e.key === '+' || e.key === '=') {
      adjustLyricsOffset(0.5);
    } else if (e.key === '-' || e.key === '_') {
      adjustLyricsOffset(-0.5);
    }
  });
}

async function initQueueState() {
  const isDesktop = window.innerWidth >= 900;
  state.queueOpen = isDesktop;
  el.queuePanel.classList.toggle('open', isDesktop);
  el.queuePanel.setAttribute('aria-hidden', String(!isDesktop));
  el.queueToggle.setAttribute('aria-pressed', String(isDesktop));
  el.playerScreen.classList.toggle('queue-closed', !isDesktop);
}

function controllerUrl() {
  const url = new URL(window.location.href);
  url.searchParams.set('controller', '1');
  return url.toString();
}

function setQrCorner() {
  if (!el.qrCornerImg || state.controller) return;
  el.qrCornerImg.src = `/api/qr?url=${encodeURIComponent(controllerUrl())}`;
}

async function checkController() {
  const params = new URLSearchParams(window.location.search);
  state.controller = params.get('controller') === '1';
  if (state.controller) {
    document.body.classList.add('controller-mode');
    el.playerScreen.classList.add('active');
    el.loginScreen.classList.add('hidden');
    if (el.qrCorner) el.qrCorner.classList.add('hidden');
    try {
      await serverApi('/api/state');
      startSync();
    } catch (err) {
      showError('無法連線共享播放列表：' + err.message);
    }
  } else {
    setQrCorner();
  }
}

async function init() {
  cacheElements();
  bindEvents();
  updateRangeFill(el.volumeBar);
  startIdleWatcher();
  initQueueState();
  loadYoutubeApi();
  window.addEventListener('resize', debounce(initQueueState, 200));

  await checkController();
  if (state.controller) return;

  try {
    await api('ping');
    setScreen('player');
    startSync();
  } catch (err) {
    showError('連線失敗：' + (err.message || '無法連線'));
  }
}

init();
