// Shared queue: server state sync (SSE) and queue UI rendering
import { state, el } from './state.js';
import { serverApi, toTC, setTextTC, showToast, asButton } from './utils.js';
import {
  playSong, updateNowPlaying, resetNowPlaying, setMvMode,
  updateMvToggleUI, updateLyricsToggleUI, updateLyricsVisibility, stop,
  playMedia, pauseMedia, seekMedia, updateProgressUI
} from './player.js';
import { shouldHostSeek, shouldStopHostPlayback, controllerDisplayTime, isStaleVersion } from './sync.js';
import { updatePlayIcons } from './youtube.js';
import { updateVrToggleUI, precacheVocallessQueue } from './vocalless.js';
import { renderEmptyLyrics } from './lyrics.js';
import { leaveRoom } from './room.js';
import { closeSearch } from './search.js';

export function applyServerState(s) {
  if (isStaleVersion(state.version, s.version)) return;
  state.version = Number(s.version) || 0;
  const prevSong = state.currentSong;
  const prevSongId = prevSong?.id || null;
  const prevSeekSeq = state.seekSeq;
  state.queue = s.queue || [];
  state.currentIndex = s.currentIndex ?? -1;
  state.currentSong = s.currentSong || null;
  state.isPlaying = s.isPlaying || false;
  state.currentTime = Number(s.currentTime) || 0;
  state.duration = Number(s.duration) || Number(s.currentSong?.duration) || 0;
  state.seekSeq = Number(s.seekSeq) || 0;
  state.timeReportedAt = Date.now();
  if (!state.isPlaying) document.body.classList.remove('idle');
  document.body.classList.toggle('has-song', !!state.currentSong);
  renderQueue();

  if (state.currentSong) {
    updateNowPlaying(state.currentSong);
    updateVrToggleUI();
    updateMvToggleUI();
    updateLyricsToggleUI();
    updateLyricsVisibility();
    setMvMode(!!state.currentSong && state.mvEnabled && !state.vocallessActive);
    if (state.controller) {
      updatePlayIcons(!state.isPlaying);
      updateControllerProgress();
    } else if (state.currentSong.id !== prevSongId) {
      playSong(state.currentSong);
      // Late join: this page had no song yet, but the room already has a position.
      if (!prevSongId && state.currentTime > 0) seekMedia(state.currentTime);
    } else {
      if (state.isPlaying) playMedia();
      else pauseMedia();
      if (shouldHostSeek({
        prevSongId,
        nextSongId: state.currentSong.id,
        prevSeekSeq,
        nextSeekSeq: state.seekSeq,
        currentTime: state.currentTime,
      })) seekMedia(state.currentTime);
    }
  } else {
    if (shouldStopHostPlayback(prevSong, state.currentSong, state.controller)) stop();
    resetNowPlaying();
    renderEmptyLyrics();
    updateMvToggleUI();
    updateLyricsToggleUI();
    updateLyricsVisibility();
    setMvMode(false);
    updatePlayIcons(true);
  }

  precacheVocallessQueue();
}

// Once-a-second position update from the host; the queue and song are unchanged
function applyProgress(p) {
  if (isStaleVersion(state.version, p.version)) return;
  if (isStaleVersion(p.version, state.version)) {
    syncQueue(); // a full update was missed
    return;
  }
  state.currentTime = Number(p.currentTime) || 0;
  state.duration = Number(p.duration) || state.duration;
  state.timeReportedAt = Date.now();
  updateControllerProgress();
}

export function updateControllerProgress() {
  if (!state.controller || !state.currentSong) return;
  const duration = state.duration || Number(state.currentSong.duration) || 0;
  const t = controllerDisplayTime({
    currentTime: state.currentTime,
    isPlaying: state.isPlaying,
    reportedAt: state.timeReportedAt,
    now: Date.now(),
  });
  updateProgressUI(duration ? Math.min(t, duration) : t, duration);
}

let controllerProgressTimer = null;
export function startControllerProgressTicker() {
  if (!state.controller || controllerProgressTimer) return;
  controllerProgressTimer = setInterval(updateControllerProgress, 250);
}

export async function syncQueue() {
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

const RECONNECT_MS = 3000;

export function startSync(room) {
  if (!state.roomCode) return;
  state.version = 0;
  applyServerState(room);
  startControllerProgressTicker();
  openEvents();
}

function openEvents() {
  if (state.eventSource) state.eventSource.close();
  const es = new EventSource(`/api/rooms/${state.roomCode}/events`);
  state.eventSource = es;
  es.addEventListener('message', (e) => {
    try {
      applyServerState(JSON.parse(e.data));
    } catch (err) {}
  });
  es.addEventListener('progress', (e) => {
    try {
      applyProgress(JSON.parse(e.data));
    } catch (err) {}
  });
  es.addEventListener('error', () => {
    // The browser retries dropped connections, but gives up on an HTTP error such as a proxy's 502
    if (es.readyState !== EventSource.CLOSED) return;
    setTimeout(async () => {
      if (state.eventSource !== es) return;
      await syncQueue(); // leaves the room if it has expired
      if (state.eventSource === es) openEvents();
    }, RECONNECT_MS);
  });
}

export async function addToQueue(song, playNow = false) {
  if (!state.roomCode) return;
  applyServerState(await serverApi(`/api/rooms/${state.roomCode}/queue/add`, { method: 'POST', body: JSON.stringify(song) }));
  // Phones stay on the results so several songs can be picked in a row
  if (!state.controller) closeSearch();
  showToast(`已加入：${toTC(song.title)}`);
  if (playNow) {
    const idx = state.queue.findIndex(s => s.id === song.id);
    if (idx >= 0) await playIndex(idx);
  }
}

export async function removeFromQueue(idx) {
  if (!state.roomCode || idx < 0 || idx >= state.queue.length) return;
  applyServerState(await serverApi(`/api/rooms/${state.roomCode}/queue/remove`, { method: 'POST', body: JSON.stringify({ index: idx }) }));
}

export async function clearQueue() {
  if (!state.roomCode || !state.queue.length) return;
  if (!confirm('確定清空整個播放列表？')) return;
  applyServerState(await serverApi(`/api/rooms/${state.roomCode}/queue/clear`, { method: 'POST' }));
  stop();
  renderEmptyLyrics();
  resetNowPlaying();
}

// applyServerState already starts a song whose id changed; only restart an unchanged one
async function controlAndPlay(action, body) {
  const prevId = state.currentSong?.id;
  applyServerState(await serverApi(`/api/rooms/${state.roomCode}/control/${action}`, {
    method: 'POST',
    body: body && JSON.stringify(body),
  }));
  if (state.currentSong && state.currentSong.id === prevId) playSong(state.currentSong);
}

export async function playIndex(idx) {
  if (!state.roomCode || idx < 0 || idx >= state.queue.length) return;
  await controlAndPlay('play', { index: idx });
}

export async function next() {
  if (!state.roomCode) return;
  await controlAndPlay('next');
}

export async function prev() {
  if (!state.roomCode) return;
  await controlAndPlay('prev');
}

let renderedQueueKey = null;

export function renderQueue() {
  // Room updates arrive every second; rebuilding then would break dragging and focus
  const key = JSON.stringify([state.currentIndex, state.queue.map(s => [s.id, s.title, s.artist])]);
  if (key === renderedQueueKey) return;
  renderedQueueKey = key;
  el.queueList.innerHTML = '';
  el.queueCount.textContent = state.queue.length ? `${state.queue.length} 首` : '';
  el.clearQueueBtn.classList.toggle('hidden', !state.queue.length);
  el.startBtn.classList.toggle('hidden', !state.queue.length);
  if (!state.queue.length) {
    el.queueEmpty.classList.remove('hidden');
    return;
  }
  el.queueEmpty.classList.add('hidden');

  let dragSrcIdx = -1;

  state.queue.forEach((song, i) => {
    const li = document.createElement('li');
    const isCurrent = i === state.currentIndex;
    li.className = isCurrent ? 'current' : '';
    if (isCurrent) li.setAttribute('aria-current', 'true');
    li.draggable = true;
    li.dataset.index = String(i);

    const dragHandle = document.createElement('span');
    dragHandle.className = 'drag-handle';
    dragHandle.setAttribute('aria-hidden', 'true');
    dragHandle.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="5" r="1"></circle><circle cx="9" cy="12" r="1"></circle><circle cx="9" cy="19" r="1"></circle><circle cx="15" cy="5" r="1"></circle><circle cx="15" cy="12" r="1"></circle><circle cx="15" cy="19" r="1"></circle></svg>';
    li.appendChild(dragHandle);

    const num = document.createElement('span');
    num.className = 'num';
    if (isCurrent) num.innerHTML = '<svg width="14" height="14" aria-hidden="true"><use href="#icon-play"></use></svg>';
    else num.textContent = String(i + 1);
    li.appendChild(num);

    const info = document.createElement('div');
    info.className = 'info';
    asButton(info, () => playIndex(i));
    const title = document.createElement('div');
    title.className = 'title';
    setTextTC(title, song.title, '未知歌曲');
    const artist = document.createElement('div');
    artist.className = 'artist';
    setTextTC(artist, song.artist, '—');
    info.appendChild(title);
    info.appendChild(artist);
    li.appendChild(info);

    if (state.currentIndex >= 0 && i === state.currentIndex + 1) {
      const tag = document.createElement('span');
      tag.className = 'next-tag';
      tag.textContent = '下一首';
      li.appendChild(tag);
    } else if (!isCurrent) {
      const bump = document.createElement('button');
      bump.className = 'bump';
      bump.textContent = '插播';
      bump.setAttribute('aria-label', `插播：${toTC(song.title)}`);
      bump.addEventListener('click', (e) => {
        e.stopPropagation();
        // Removing an earlier song shifts the current one down by one
        reorderQueue(i, i < state.currentIndex ? state.currentIndex : state.currentIndex + 1);
      });
      li.appendChild(bump);
    }

    const remove = document.createElement('button');
    remove.className = 'btn-icon remove';
    remove.setAttribute('aria-label', `移除：${toTC(song.title)}`);
    remove.innerHTML = '<svg width="16" height="16"><use href="#icon-x"></use></svg>';
    remove.addEventListener('click', (e) => { e.stopPropagation(); removeFromQueue(i); });
    li.appendChild(remove);

    li.addEventListener('click', () => playIndex(i));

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
    applyServerState(await serverApi(`/api/rooms/${state.roomCode}/queue/reorder`, {
      method: 'POST',
      body: JSON.stringify({ from, to })
    }));
  } catch (err) {
    console.error('reorder failed', err);
  }
}

export function toggleQueue() {
  state.queueOpen = !state.queueOpen;
  el.queuePanel.classList.toggle('open', state.queueOpen);
  el.queueToggle.setAttribute('aria-pressed', String(state.queueOpen));
  el.playerScreen.classList.toggle('queue-closed', !state.queueOpen);
}
