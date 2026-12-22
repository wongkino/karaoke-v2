/*
 * YouTube 卡拉ok v2
 * 純 YouTube 在線模式，多人房間版。
 */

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
  browseMode: 'youtube',
  controller: false,
  mvEnabled: true,
  lyricsEnabled: true,
  lastVolume: 1,
  roomCode: null,
  eventSource: null,
  vocalRemoval: false,     // user preference: vocal-less mode on/off
  vocallessActive: false,  // currently playing the vocal-less audio track
  vocallessStatus: 'none', // 'none' | 'processing' | 'ready' | 'error'
};

const el = {};

// --- Chinese conversion (Simplified -> Traditional) ---
let s2twConverter = null;
function ensureConverter() {
  if (!s2twConverter && typeof OpenCC !== 'undefined') {
    s2twConverter = OpenCC.Converter({ from: 'cn', to: 'tw' });
  }
  return !!s2twConverter;
}
function toTC(text) {
  if (!text) return text;
  ensureConverter();
  if (!s2twConverter) return text;
  try { return s2twConverter(text); } catch (e) { return text; }
}

// --- Helpers ---
function $(sel) { return document.querySelector(sel); }

function debounce(fn, wait) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn.apply(this, args), wait);
  };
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

// --- Room ---
function getRoomFromUrl() {
  const params = new URLSearchParams(window.location.search);
  return params.get('room')?.toUpperCase() || null;
}

function setRoomInUrl(code) {
  const url = new URL(window.location.href);
  url.searchParams.set('room', code);
  window.history.pushState({}, '', url);
}

function showRoomScreen() {
  el.roomScreen.classList.add('active');
  el.playerScreen.classList.remove('active');
  document.body.classList.remove('in-room');
}

function showPlayerScreen() {
  el.roomScreen.classList.remove('active');
  el.playerScreen.classList.add('active');
  document.body.classList.add('in-room');
}

function showRoomError(msg) {
  el.roomError.textContent = msg;
  el.roomError.classList.remove('hidden');
}

function clearRoomError() {
  el.roomError.textContent = '';
  el.roomError.classList.add('hidden');
}

async function createRoom() {
  clearRoomError();
  try {
    const res = await serverApi('/api/rooms', { method: 'POST' });
    await joinRoom(res.code);
  } catch (err) {
    showRoomError('建立房間失敗：' + err.message);
  }
}

async function joinRoom(code) {
  clearRoomError();
  code = (code || '').trim().toUpperCase();
  if (!code || code.length !== 4) {
    showRoomError('請輸入 4 字房間代碼');
    return;
  }
  try {
    await serverApi(`/api/rooms/${code}`);
    state.roomCode = code;
    setRoomInUrl(code);
    el.roomCodeDisplay.textContent = code;
    showPlayerScreen();
    setQrCorner();
    startSync();
  } catch (err) {
    showRoomError('房間不存在或已過期');
  }
}

function leaveRoom() {
  if (state.eventSource) {
    state.eventSource.close();
    state.eventSource = null;
  }
  state.roomCode = null;
  const url = new URL(window.location.href);
  url.searchParams.delete('room');
  window.history.pushState({}, '', url);
  showRoomScreen();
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
  switchBrowseMode(tab.dataset.mode);
  const query = el.searchInput.value.trim();
  if (query) doSearch();
}

function switchBrowseMode(mode) {
  state.browseMode = mode;
  updateTabsUI();
  el.searchResultsList.innerHTML = '';
  el.searchEmpty.classList.remove('hidden');
  setPanelTitle('搜尋結果', false);
  el.searchEmpty.textContent = '輸入關鍵字並按 Enter 搜尋 YouTube。';
}

function onBrowseBack() {
  setPanelTitle('搜尋結果', false);
}

async function doSearch() {
  const query = el.searchInput.value.trim();
  if (!query) return;
  switchBrowseMode('youtube');
  openSearch();
  await doYoutubeSearch(query);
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
    el.searchEmpty.classList.remove('hidden');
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
      duration: video.duration || 0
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

    li.addEventListener('click', () => addToQueue(song, !state.controller));
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter') addToQueue(song, !state.controller); });
    el.searchResultsList.appendChild(li);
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
    updateVrToggleUI();
    updateMvToggleUI();
    updateLyricsToggleUI();
    updateLyricsVisibility();
    setMvMode(!!state.currentSong && state.mvEnabled && !state.vocalRemoval);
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

  precacheVocallessQueue();
}

async function syncQueue() {
  if (!state.roomCode) return;
  try {
    const s = await serverApi(`/api/rooms/${state.roomCode}`);
    applyServerState(s);
  } catch (e) {
    console.error('syncQueue error', e);
    if (e.message.includes('404')) {
      alert('房間已過期，請重新加入');
      leaveRoom();
    }
  }
}

function startSync() {
  if (!state.roomCode) return;
  if (state.eventSource) state.eventSource.close();
  syncQueue();
  const es = new EventSource(`/api/rooms/${state.roomCode}/events`);
  state.eventSource = es;
  es.addEventListener('message', (e) => {
    try {
      applyServerState(JSON.parse(e.data));
    } catch (err) {}
  });
  es.addEventListener('error', () => {});
}

async function addToQueue(song, playNow = false) {
  if (!state.roomCode) return;
  await serverApi(`/api/rooms/${state.roomCode}/queue/add`, { method: 'POST', body: JSON.stringify(song) });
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

async function removeFromQueue(idx) {
  if (!state.roomCode || idx < 0 || idx >= state.queue.length) return;
  await serverApi(`/api/rooms/${state.roomCode}/queue/remove`, { method: 'POST', body: JSON.stringify({ index: idx }) });
  await syncQueue();
}

async function clearQueue() {
  if (!state.roomCode) return;
  await serverApi(`/api/rooms/${state.roomCode}/queue/clear`, { method: 'POST' });
  await syncQueue();
  stop();
  renderEmptyLyrics();
  resetNowPlaying();
}

async function playIndex(idx) {
  if (!state.roomCode || idx < 0 || idx >= state.queue.length) return;
  await serverApi(`/api/rooms/${state.roomCode}/control/play`, { method: 'POST', body: JSON.stringify({ index: idx }) });
  await syncQueue();
  playSong(state.queue[idx]);
}

async function next() {
  if (!state.roomCode) return;
  await serverApi(`/api/rooms/${state.roomCode}/control/next`, { method: 'POST' });
  await syncQueue();
  if (state.currentSong) playSong(state.currentSong);
}

async function prev() {
  if (!state.roomCode) return;
  await serverApi(`/api/rooms/${state.roomCode}/control/prev`, { method: 'POST' });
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
  if (!state.roomCode) return;
  try {
    await serverApi(`/api/rooms/${state.roomCode}/queue/reorder`, {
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
function placeholderCover() {
  return 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 1 1%22%3E%3Crect width=%221%22 height=%221%22 fill=%22%2327272a%22/%3E%3C/svg%3E';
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
  updateVrToggleUI();
  if (el.lyricsBg) {
    el.lyricsBg.classList.add('no-cover');
    el.lyricsBg.style.backgroundImage = '';
  }
}

function coverImageSrc(song, _size) {
  return song.coverArt || placeholderCover();
}

function setMvMode(isMv) {
  document.body.classList.toggle('mv-mode', !!isMv);
}

function updateMvToggleUI() {
  if (!el.mvToggle) return;
  el.mvToggle.classList.toggle('hidden', !state.currentSong || state.vocalRemoval);
  el.mvToggle.setAttribute('aria-pressed', String(state.mvEnabled));
}

function toggleMv() {
  if (!state.currentSong || state.vocalRemoval) return;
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
    const t = youtubePlayer?.getCurrentTime ? youtubePlayer.getCurrentTime() : 0;
    updateLyrics(t * 1000);
  }
}

function updateLyricsVisibility() {
  document.body.classList.toggle('lyrics-hidden', !!(state.currentSong && state.mvEnabled && !state.lyricsEnabled));
}

function updateLyricsToggleUI() {
  if (!el.lyricsToggle) return;
  const show = !!state.currentSong && state.mvEnabled;
  el.lyricsToggle.classList.toggle('hidden', !show);
  el.lyricsToggle.setAttribute('aria-pressed', String(state.lyricsEnabled));
}

function toggleLyrics() {
  if (!state.currentSong || !state.mvEnabled) return;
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
  updateVrToggleUI();
  updateMvToggleUI();
  updateLyricsToggleUI();
  updateLyricsVisibility();
  renderQueue();
  if (state.controller) return;

  if (state.vocalRemoval) {
    startVocallessMode(song);
    return;
  }

  stopVocalAudio();
  setMvMode(state.mvEnabled);
  loadLyrics(song);
  showYoutubePlayer(state.mvEnabled);
  if (state.mvEnabled) {
    if (youtubeReady) {
      createYoutubePlayer(song.id);
    } else {
      loadYoutubeApi();
    }
  }
}

function playMedia() {
  if (state.vocallessActive && vocalAudio) {
    vocalAudio.play().catch(() => {});
  } else {
    playYoutube();
  }
}
function pauseMedia() {
  if (state.vocallessActive && vocalAudio) {
    vocalAudio.pause();
  } else {
    pauseYoutube();
  }
}
function seekMedia(seconds) {
  if (state.vocallessActive && vocalAudio) {
    vocalAudio.currentTime = seconds;
  } else {
    seekYoutube(seconds);
  }
}
function stop() {
  if (state.controller) return;
  stopVocalAudio();
  stopYoutube();
}

async function togglePlay() {
  if (!state.roomCode) return;
  if (!state.currentSong) {
    if (state.queue.length) await playIndex(0);
    return;
  }
  if (state.controller) return;
  try {
    const isPaused = state.vocallessActive
      ? (vocalAudio ? vocalAudio.paused : true)
      : (!youtubePlayer || youtubePlayer.getPlayerState() !== YT.PlayerState.PLAYING);
    if (isPaused) {
      await serverApi(`/api/rooms/${state.roomCode}/control/play`, { method: 'POST', body: JSON.stringify({ index: state.currentIndex }) });
      playMedia();
    } else {
      await serverApi(`/api/rooms/${state.roomCode}/control/pause`, { method: 'POST' });
      pauseMedia();
    }
  } catch (e) {}
  syncQueue();
}

function onPlayStateChange() {
  const paused = !youtubePlayer || youtubePlayer.getPlayerState() !== YT.PlayerState.PLAYING;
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

async function onSeek() {
  if (!state.roomCode) return;
  const time = Number(el.progressBar.value);
  seekMedia(time);
  try {
    await serverApi(`/api/rooms/${state.roomCode}/control/seek`, { method: 'POST', body: JSON.stringify({ time }) });
  } catch (e) {}
}

// --- Vocal removal (vocal-less audio track) ---
let vocalAudio = null;
let vocallessPollTimer = null;
const vocallessRequested = new Set();

// Pre-cache vocal-less tracks for all songs in queue (server dedupes)
function precacheVocallessQueue() {
  if (!state.vocalRemoval || !state.roomCode) return;
  for (const song of state.queue) {
    if (!song?.id || vocallessRequested.has(song.id)) continue;
    vocallessRequested.add(song.id);
    serverApi(`/api/vocalless/${song.id}/prepare`, { method: 'POST' }).catch(() => {});
  }
}

function updateVrToggleUI() {
  if (!el.vrToggle) return;
  el.vrToggle.classList.toggle('hidden', !state.currentSong);
  el.vrToggle.setAttribute('aria-pressed', String(state.vocalRemoval));
}

function toggleVocalRemoval() {
  if (!state.currentSong) return;
  state.vocalRemoval = !state.vocalRemoval;
  updateVrToggleUI();
  if (state.vocalRemoval) precacheVocallessQueue();
  playSong(state.currentSong);
}

function stopVocalAudio() {
  if (vocallessPollTimer) {
    clearInterval(vocallessPollTimer);
    vocallessPollTimer = null;
  }
  if (vocalAudio) {
    try { vocalAudio.pause(); } catch (e) {}
    vocalAudio.src = '';
  }
  state.vocallessActive = false;
}

async function startVocallessMode(song) {
  stopVocalAudio();
  destroyYoutubePlayer();
  showYoutubePlayer(false);
  setMvMode(false);

  try {
    const resp = await serverApi(`/api/vocalless/${song.id}/status`);
    state.vocallessStatus = resp.status;
  } catch (e) {
    state.vocallessStatus = 'none';
  }

  if (state.vocallessStatus === 'ready') {
    playVocallessAudio(song);
    return;
  }

  if (state.vocallessStatus === 'error') {
    fallbackToYoutube(song, '去人聲處理失敗，改播原始音訊');
    return;
  }

  // none → start prepare; processing → wait
  if (state.vocallessStatus === 'none') {
    try {
      const resp = await serverApi(`/api/vocalless/${song.id}/prepare`, { method: 'POST' });
      state.vocallessStatus = resp.status;
      if (resp.status === 'ready') {
        playVocallessAudio(song);
        return;
      }
    } catch (e) {
      fallbackToYoutube(song, '去人聲處理失敗，改播原始音訊');
      return;
    }
  }

  renderVocallessPreparing();
  const songId = song.id;
  vocallessPollTimer = setInterval(async () => {
    if (!state.currentSong || state.currentSong.id !== songId || !state.vocalRemoval) {
      stopVocalAudio();
      return;
    }
    try {
      const resp = await serverApi(`/api/vocalless/${songId}/status`);
      state.vocallessStatus = resp.status;
      if (resp.status === 'ready') {
        clearInterval(vocallessPollTimer);
        vocallessPollTimer = null;
        playVocallessAudio(song);
      } else if (resp.status === 'error') {
        clearInterval(vocallessPollTimer);
        vocallessPollTimer = null;
        fallbackToYoutube(song, '去人聲處理失敗，改播原始音訊');
      }
    } catch (e) {}
  }, 3000);
}

function renderVocallessPreparing() {
  el.lyricsContent.innerHTML = '<p class="empty-lyrics">去人聲音軌準備中，首次處理需約 1–2 分鐘…</p>';
}

function fallbackToYoutube(song, notice) {
  state.vocalRemoval = false;
  updateVrToggleUI();
  playSong(song);
  if (notice && state.lyrics.length) {
    renderLyrics(state.lyrics, state.lyricsSynced);
  }
}

function playVocallessAudio(song) {
  if (!vocalAudio) {
    vocalAudio = new Audio();
    vocalAudio.addEventListener('play', () => updatePlayIcons(false));
    vocalAudio.addEventListener('pause', () => updatePlayIcons(true));
    vocalAudio.addEventListener('ended', () => next());
    vocalAudio.addEventListener('timeupdate', () => {
      if (!state.vocallessActive) return;
      updateProgressUI(vocalAudio.currentTime, vocalAudio.duration || 0);
      updateLyrics(vocalAudio.currentTime * 1000);
    });
    vocalAudio.addEventListener('loadedmetadata', () => {
      updateProgressUI(vocalAudio.currentTime, vocalAudio.duration || 0);
    });
  }
  state.vocallessActive = true;
  vocalAudio.src = `/api/vocalless/${song.id}/stream`;
  vocalAudio.volume = state.lastVolume;
  vocalAudio.play().catch(() => {});
  loadLyrics(song);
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
  if (state.currentSong) {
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
        setVolume(state.lastVolume);
        syncYoutubeProgress();
      },
      onStateChange: (e) => {
        const paused = e.data !== YT.PlayerState.PLAYING;
        updatePlayIcons(paused);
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
  container.classList.toggle('hidden', !show);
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
    lrclib: 'LRCLIB',
    lyricsovh: 'Lyrics.ovh',
    netease: '網易雲音樂',
    textyl: 'Textyl.co',
    lyrist: 'Lyrist',
    unison: 'Unison'
  };
  return labels[name] || name;
}

const LYRICS_PROVIDER_OPTIONS = ['netease', 'unison', 'lrclib', 'lyricsovh', 'lyrist', 'textyl'];

async function loadLyrics(song, opts = {}) {
  state.lyrics = [];
  state.activeLine = -1;
  state.lyricsSynced = false;
  state.lyricsOffset = 0;
  renderLoadingLyrics();

  const sourceFilter = opts.source || '';
  const artist = opts.artist !== undefined ? opts.artist : (song.artist || '');
  const title = opts.title !== undefined ? opts.title : (song.title || '');
  const duration = song.duration || 0;

  let lines = [];
  let synced = false;
  let offset = 0;
  let source = '';
  let attempts = [];

  try {
    const encArtist = encodeURIComponent(artist);
    const encTitle = encodeURIComponent(title);
    const encDuration = duration ? `&duration=${duration}` : '';
    const resp = await serverApi(`/api/lyrics/search?artist=${encArtist}&title=${encTitle}${encDuration}${sourceFilter ? `&source=${encodeURIComponent(sourceFilter)}` : ''}`);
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

  if (!lines.length) {
    renderNoLyrics(song, attempts, { artist, title });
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

function renderNoLyrics(song, attempts = [], opts = {}) {
  state.activeLine = -1;
  if (state.mvEnabled) {
    el.lyricsContent.innerHTML = '';
    showYoutubePlayer(true);
    return;
  }
  showYoutubePlayer(false);
  const displaySong = { ...song, artist: opts.artist ?? song.artist, title: opts.title ?? song.title };
  const wrap = document.createElement('div');
  wrap.className = 'no-lyrics-cover-wrap';

  const img = document.createElement('img');
  img.className = 'no-lyrics-cover';
  img.alt = displaySong.title || '';
  img.src = coverImageSrc(displaySong, 600);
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
    manualLyricsSearch(displaySong, artist, title);
  });

  const artistInput = document.createElement('input');
  artistInput.type = 'text';
  artistInput.name = 'artist';
  artistInput.placeholder = '歌手';
  artistInput.value = displaySong.artist || '';
  artistInput.setAttribute('aria-label', '歌手');

  const titleInput = document.createElement('input');
  titleInput.type = 'text';
  titleInput.name = 'title';
  titleInput.placeholder = '歌名';
  titleInput.value = displaySong.title || '';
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

async function manualLyricsSearch(song, artist, title, source = '') {
  await loadLyrics({ ...song, artist, title }, { artist, title, source });
}

function renderEmptyLyrics() {
  showYoutubePlayer(false);
  setMvMode(false);
  el.lyricsContent.innerHTML = '<p class="empty-lyrics">選擇一首歌開始播放，歌詞會即時同步顯示。</p>';
}

function renderLyrics(lines, synced, source = '', attempts = []) {
  showYoutubePlayer(state.mvEnabled);
  state.activeLine = -1;
  el.lyricsContent.innerHTML = '';
  const frag = document.createDocumentFragment();

  if (source) {
    const metaRow = document.createElement('div');
    metaRow.className = 'lyrics-source-row';

    const label = document.createElement('span');
    label.className = 'lyrics-source-label';
    label.textContent = '歌詞來源：';
    metaRow.appendChild(label);

    const select = document.createElement('select');
    select.className = 'lyrics-source-select';
    select.setAttribute('aria-label', '切換歌詞來源');
    for (const name of LYRICS_PROVIDER_OPTIONS) {
      const option = document.createElement('option');
      option.value = name;
      option.textContent = providerLabel(name);
      if (name === source) option.selected = true;
      select.appendChild(option);
    }
    select.addEventListener('change', () => {
      const chosen = select.value;
      if (chosen !== source && state.currentSong) {
        loadLyrics(state.currentSong, { source: chosen });
      }
    });
    metaRow.appendChild(select);
    frag.appendChild(metaRow);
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
        seekMedia(targetTime);
      });
    }
    frag.appendChild(div);
  });
  el.lyricsContent.appendChild(frag);
}

function estimateActiveLine(currentSec) {
  const d = youtubePlayer?.getDuration ? youtubePlayer.getDuration() : 0;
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
      if (t === null) continue;
      if (adjusted >= t) idx = i;
      else break;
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
  const t = youtubePlayer?.getCurrentTime ? youtubePlayer.getCurrentTime() : 0;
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
  state.lastVolume = vol;
  el.volumeBar.value = vol;
  updateRangeFill(el.volumeBar);
  if (vocalAudio) {
    vocalAudio.volume = vol;
    vocalAudio.muted = vol === 0;
  }
  if (youtubePlayer && youtubePlayer.setVolume) {
    youtubePlayer.setVolume(Math.round(vol * 100));
    if (vol === 0) {
      if (youtubePlayer.mute) youtubePlayer.mute();
    } else if (youtubePlayer.unMute) {
      youtubePlayer.unMute();
    }
  }
  updateVolumeIcon();
}

function toggleMute() {
  if (state.vocallessActive && vocalAudio) {
    vocalAudio.muted = !vocalAudio.muted;
    if (vocalAudio.muted) {
      state.lastVolume = Number(el.volumeBar.value) || 1;
      el.volumeBar.value = 0;
    } else {
      el.volumeBar.value = state.lastVolume || 1;
      vocalAudio.volume = state.lastVolume || 1;
    }
    updateRangeFill(el.volumeBar);
    updateVolumeIcon();
    return;
  }
  if (!youtubePlayer) return;
  const isMuted = youtubePlayer.isMuted ? youtubePlayer.isMuted() : false;
  if (isMuted) {
    if (youtubePlayer.unMute) youtubePlayer.unMute();
    el.volumeBar.value = state.lastVolume || 1;
    if (youtubePlayer.setVolume) youtubePlayer.setVolume(Math.round((state.lastVolume || 1) * 100));
  } else {
    state.lastVolume = Number(el.volumeBar.value) || 1;
    if (youtubePlayer.mute) youtubePlayer.mute();
    el.volumeBar.value = 0;
  }
  updateRangeFill(el.volumeBar);
  updateVolumeIcon();
}

function updateVolumeIcon() {
  const muted = state.vocallessActive && vocalAudio
    ? (vocalAudio.muted || Number(el.volumeBar.value) === 0)
    : (!youtubePlayer || (youtubePlayer.isMuted ? youtubePlayer.isMuted() : false) || Number(el.volumeBar.value) === 0);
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
  el.roomScreen = $('#room-screen');
  el.roomCodeInput = $('#room-code-input');
  el.joinRoomBtn = $('#join-room-btn');
  el.createRoomBtn = $('#create-room-btn');
  el.roomError = $('#room-error');
  el.playerScreen = $('#player-screen');
  el.roomCodeDisplay = $('#room-code-display');

  el.qrCorner = $('#qr-corner');
  el.qrCornerImg = $('#qr-corner-img');
  el.youtubePlayer = $('#youtube-player');
  el.searchInput = $('#search-input');
  el.searchBtn = $('#search-btn');
  el.searchResults = $('#search-results');
  el.searchResultsList = $('#search-results-list');
  el.searchEmpty = $('#search-empty');
  el.closeSearchBtn = $('#close-search');
  el.browseTabs = $('#browse-tabs');
  el.panelTitle = $('#panel-title');
  el.browseBack = $('#browse-back');

  el.queueToggle = $('#queue-toggle');
  el.queuePanel = $('#queue-panel');
  el.queueList = $('#queue-list');
  el.queueEmpty = $('#queue-empty');
  el.clearQueueBtn = $('#clear-queue');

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
  el.vrToggle = $('#vr-toggle');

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
  el.joinRoomBtn.addEventListener('click', () => joinRoom(el.roomCodeInput.value));
  el.roomCodeInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') joinRoom(el.roomCodeInput.value); });
  el.createRoomBtn.addEventListener('click', createRoom);

  el.searchBtn.addEventListener('click', doSearch);
  el.searchInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') doSearch(); });
  el.closeSearchBtn.addEventListener('click', closeSearch);
  el.browseTabs.addEventListener('click', onBrowseTabClick);
  el.browseBack.addEventListener('click', onBrowseBack);

  el.queueToggle.addEventListener('click', toggleQueue);
  el.clearQueueBtn.addEventListener('click', clearQueue);

  el.playBtn.addEventListener('click', togglePlay);
  el.prevBtn.addEventListener('click', prev);
  el.nextBtn.addEventListener('click', next);
  el.progressBar.addEventListener('input', onSeek);

  el.volumeBar.addEventListener('input', (e) => setVolume(parseFloat(e.target.value)));
  el.muteBtn.addEventListener('click', toggleMute);
  el.fullscreenBtn.addEventListener('click', toggleFullscreen);
  document.addEventListener('fullscreenchange', updateFullscreenIcon);
  if (el.mvToggle) el.mvToggle.addEventListener('click', toggleMv);
  if (el.lyricsToggle) el.lyricsToggle.addEventListener('click', toggleLyrics);
  if (el.vrToggle) el.vrToggle.addEventListener('click', toggleVocalRemoval);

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
  if (!el.qrCornerImg || state.controller || !state.roomCode) return;
  const url = controllerUrl();
  console.log('QR URL:', url);
  el.qrCornerImg.src = `/api/qr?url=${encodeURIComponent(url)}`;
}

async function checkController() {
  const params = new URLSearchParams(window.location.search);
  state.controller = params.get('controller') === '1';
  if (state.controller) {
    document.body.classList.add('controller-mode');
    if (el.qrCorner) el.qrCorner.classList.add('hidden');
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

  const roomFromUrl = getRoomFromUrl();
  if (roomFromUrl) {
    await joinRoom(roomFromUrl);
  } else {
    showRoomScreen();
  }
}

init();
