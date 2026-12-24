// Shared queue: server state sync (SSE) and queue UI rendering
import { state, el } from './state.js';
import { serverApi, toTC, showToast } from './utils.js';
import {
  playSong, updateNowPlaying, resetNowPlaying, setMvMode,
  updateMvToggleUI, updateLyricsToggleUI, updateLyricsVisibility, stop,
  playMedia, pauseMedia, seekMedia, updateProgressUI
} from './player.js';
import { shouldHostSeek, shouldStopHostPlayback, controllerDisplayTime } from './sync.js';
import { updatePlayIcons } from './youtube.js';
import { updateVrToggleUI, precacheVocallessQueue } from './vocalless.js';
import { renderEmptyLyrics } from './lyrics.js';
import { leaveRoom } from './room.js';
import { closeSearch } from './search.js';

export function applyServerState(s) {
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

export function startSync() {
  if (!state.roomCode) return;
  if (state.eventSource) state.eventSource.close();
  syncQueue();
  startControllerProgressTicker();
  const es = new EventSource(`/api/rooms/${state.roomCode}/events`);
  state.eventSource = es;
  es.addEventListener('message', (e) => {
    try {
      applyServerState(JSON.parse(e.data));
    } catch (err) {}
  });
  es.addEventListener('error', () => {});
}

export async function addToQueue(song, playNow = false) {
  if (!state.roomCode) return;
  await serverApi(`/api/rooms/${state.roomCode}/queue/add`, { method: 'POST', body: JSON.stringify(song) });
  await syncQueue();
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
  await serverApi(`/api/rooms/${state.roomCode}/queue/remove`, { method: 'POST', body: JSON.stringify({ index: idx }) });
  await syncQueue();
}

export async function clearQueue() {
  if (!state.roomCode || !state.queue.length) return;
  if (!confirm('確定清空整個播放列表？')) return;
  await serverApi(`/api/rooms/${state.roomCode}/queue/clear`, { method: 'POST' });
  await syncQueue();
  stop();
  renderEmptyLyrics();
  resetNowPlaying();
}

// applyServerState already starts a song whose id changed; only restart an unchanged one
async function controlAndPlay(action, body) {
  const prevId = state.currentSong?.id;
  await serverApi(`/api/rooms/${state.roomCode}/control/${action}`, {
    method: 'POST',
    body: body && JSON.stringify(body),
  });
  await syncQueue();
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

    if (i !== state.currentIndex && i !== state.currentIndex + 1) {
      const bump = document.createElement('button');
      bump.className = 'btn-icon bump';
      bump.textContent = '插播';
      bump.setAttribute('aria-label', '下一首播放');
      bump.addEventListener('click', (e) => {
        e.stopPropagation();
        // Removing an earlier song shifts the current one down by one
        reorderQueue(i, i < state.currentIndex ? state.currentIndex : state.currentIndex + 1);
      });
      li.appendChild(bump);
    }

    const remove = document.createElement('button');
    remove.className = 'btn-icon remove';
    remove.setAttribute('aria-label', '移除');
    remove.innerHTML = '<svg width="16" height="16"><use href="#icon-x"></use></svg>';
    remove.addEventListener('click', (e) => { e.stopPropagation(); removeFromQueue(i); });
    li.appendChild(remove);

    li.addEventListener('click', () => playIndex(i));
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === li) playIndex(i); });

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

export function toggleQueue() {
  state.queueOpen = !state.queueOpen;
  el.queuePanel.classList.toggle('open', state.queueOpen);
  el.queuePanel.setAttribute('aria-hidden', String(!state.queueOpen));
  el.queueToggle.setAttribute('aria-pressed', String(state.queueOpen));
  el.playerScreen.classList.toggle('queue-closed', !state.queueOpen);
}
