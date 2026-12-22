// Vocal removal: vocal-less audio track playback and pre-caching
import { state, el } from './state.js';
import { serverApi } from './utils.js';
import { destroyYoutubePlayer, showYoutubePlayer, updatePlayIcons } from './youtube.js';
import { playSong, setMvMode, updateProgressUI } from './player.js';
import { loadLyrics, updateLyrics, renderLyrics } from './lyrics.js';
import { next } from './queue.js';

export let vocalAudio = null;
let vocallessPollTimer = null;
const vocallessRequested = new Set();

// Pre-cache vocal-less tracks for all songs in queue (server dedupes)
export function precacheVocallessQueue() {
  if (!state.vocalRemoval || !state.roomCode) return;
  for (const song of state.queue) {
    if (!song?.id || vocallessRequested.has(song.id)) continue;
    vocallessRequested.add(song.id);
    serverApi(`/api/vocalless/${song.id}/prepare`, { method: 'POST' }).catch(() => {});
  }
}

export function updateVrToggleUI() {
  if (!el.vrToggle) return;
  el.vrToggle.classList.toggle('hidden', !state.currentSong);
  el.vrToggle.setAttribute('aria-pressed', String(state.vocalRemoval));
}

export function toggleVocalRemoval() {
  if (!state.currentSong) return;
  state.vocalRemoval = !state.vocalRemoval;
  updateVrToggleUI();
  if (state.vocalRemoval) precacheVocallessQueue();
  playSong(state.currentSong);
}

export function stopVocalAudio() {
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

export async function startVocallessMode(song) {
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
    fallbackToYoutube(song);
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
      fallbackToYoutube(song);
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
        fallbackToYoutube(song);
      }
    } catch (e) {}
  }, 3000);
}

function renderVocallessPreparing() {
  el.lyricsContent.innerHTML = '<p class="empty-lyrics">去人聲音軌準備中，首次處理需約 1–2 分鐘…</p>';
}

function fallbackToYoutube(song) {
  state.vocalRemoval = false;
  updateVrToggleUI();
  playSong(song);
  if (state.lyrics.length) {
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
      import('./player.js').then(({ applyPendingSeek }) => applyPendingSeek());
    });
  }
  state.vocallessActive = true;
  vocalAudio.src = `/api/vocalless/${song.id}/stream`;
  vocalAudio.volume = state.lastVolume;
  vocalAudio.play().catch(() => {});
  loadLyrics(song);
}
