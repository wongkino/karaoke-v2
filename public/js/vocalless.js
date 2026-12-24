// Vocal removal: vocal-less audio track playback and pre-caching
import { state, el } from './state.js';
import { serverApi } from './utils.js';
import { destroyYoutubePlayer, showYoutubePlayer, updatePlayIcons, createYoutubePlayer, loadYoutubeApi, youtubeReady, youtubePlayer } from './youtube.js';
import { playSong, setMvMode, updateProgressUI } from './player.js';
import { loadLyrics, updateLyrics } from './lyrics.js';
import { next } from './queue.js';
import { nextVocallessAction, shouldStopYoutubeForVocalless, vocallessErrorText } from './vocalless-flow.js';

export let vocalAudio = null;
let vocallessPollTimer = null;
let vocallessSession = 0;
let vocallessPollInFlight = false;
const vocallessRequested = new Set();

function isCurrentVocallessSession(session, songId) {
  return session === vocallessSession
    && state.vocalRemoval
    && state.currentSong
    && state.currentSong.id === songId;
}

function currentYoutubeTime() {
  try {
    if (youtubePlayer && youtubePlayer.getCurrentTime) return youtubePlayer.getCurrentTime() || 0;
  } catch (e) {}
  return 0;
}

// Pre-cache vocal-less tracks for all songs in queue (server dedupes and limits concurrency)
export function precacheVocallessQueue() {
  if (!state.vocalRemoval || !state.roomCode) return;
  for (const song of state.queue) {
    if (!song?.id || vocallessRequested.has(song.id)) continue;
    vocallessRequested.add(song.id);
    serverApi(`/api/vocalless/${song.id}/prepare?room=${state.roomCode}`, { method: 'POST' })
      .catch(() => vocallessRequested.delete(song.id));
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
  if (state.vocalRemoval) {
    vocallessRequested.delete(state.currentSong.id);
    precacheVocallessQueue();
  }
  playSong(state.currentSong);
}

export function stopVocalAudio() {
  vocallessSession += 1;
  vocallessPollInFlight = false;
  setVocallessStatus('');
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

function keepOriginalPlayback(song) {
  setMvMode(state.mvEnabled);
  showYoutubePlayer(state.mvEnabled);
  if (!youtubePlayer) {
    if (youtubeReady) createYoutubePlayer(song.id);
    else loadYoutubeApi();
  }
}

export async function startVocallessMode(song, opts = {}) {
  stopVocalAudio();
  const session = vocallessSession;
  keepOriginalPlayback(song);

  try {
    const resp = await serverApi(`/api/vocalless/${song.id}/status`);
    if (!isCurrentVocallessSession(session, song.id)) return;
    state.vocallessStatus = resp.status;
    state.vocallessError = resp.error || '';
  } catch (e) {
    if (!isCurrentVocallessSession(session, song.id)) return;
    state.vocallessStatus = 'none';
    state.vocallessError = '';
  }

  const action = nextVocallessAction(state.vocallessStatus);
  if (action === 'play' || shouldStopYoutubeForVocalless(state.vocallessStatus)) {
    playVocallessAudio(song);
    return;
  }

  if (action === 'prepare' || opts.retry) {
    try {
      const resp = await serverApi(`/api/vocalless/${song.id}/prepare?room=${state.roomCode}`, { method: 'POST' });
      if (!isCurrentVocallessSession(session, song.id)) return;
      state.vocallessStatus = resp.status;
      state.vocallessError = resp.error || '';
      if (resp.status === 'ready') {
        playVocallessAudio(song);
        return;
      }
      if (resp.status === 'error') {
        vocallessRequested.delete(song.id);
        showVocallessError(resp.error);
        return;
      }
    } catch (e) {
      if (!isCurrentVocallessSession(session, song.id)) return;
      vocallessRequested.delete(song.id);
      showVocallessError(e.message);
      return;
    }
  }

  if (!isCurrentVocallessSession(session, song.id)) return;
  renderVocallessPreparing();
  const songId = song.id;
  vocallessPollTimer = setInterval(async () => {
    if (!isCurrentVocallessSession(session, songId)) {
      if (vocallessPollTimer) {
        clearInterval(vocallessPollTimer);
        vocallessPollTimer = null;
      }
      return;
    }
    if (vocallessPollInFlight) return;
    vocallessPollInFlight = true;
    try {
      const resp = await serverApi(`/api/vocalless/${songId}/status`);
      if (!isCurrentVocallessSession(session, songId)) return;
      state.vocallessStatus = resp.status;
      state.vocallessError = resp.error || '';
      if (resp.status === 'ready') {
        clearInterval(vocallessPollTimer);
        vocallessPollTimer = null;
        playVocallessAudio(song);
      } else if (resp.status === 'error') {
        clearInterval(vocallessPollTimer);
        vocallessPollTimer = null;
        vocallessRequested.delete(songId);
        showVocallessError(resp.error);
      }
    } catch (e) {
    } finally {
      vocallessPollInFlight = false;
    }
  }, 1000);
}

function setVocallessStatus(text) {
  if (!el.vocallessStatus) return;
  if (!text) {
    el.vocallessStatus.textContent = '';
    el.vocallessStatus.classList.add('hidden');
    return;
  }
  el.vocallessStatus.textContent = text;
  el.vocallessStatus.classList.remove('hidden');
}

function renderVocallessPreparing() {
  setVocallessStatus('去人聲音軌準備中，原曲會繼續播放…');
}

function showVocallessError(detail) {
  state.vocallessStatus = 'error';
  state.vocallessActive = false;
  state.vocalRemoval = false;
  updateVrToggleUI();
  keepOriginalPlayback(state.currentSong);
  setVocallessStatus(vocallessErrorText(detail));
}

function playVocallessAudio(song) {
  const startAt = currentYoutubeTime();
  destroyYoutubePlayer();
  showYoutubePlayer(false);
  setMvMode(false);

  if (!vocalAudio) {
    vocalAudio = new Audio();
    vocalAudio.addEventListener('play', () => updatePlayIcons(false));
    vocalAudio.addEventListener('pause', () => updatePlayIcons(true));
    vocalAudio.addEventListener('ended', () => next());
    vocalAudio.addEventListener('timeupdate', () => {
      if (!state.vocallessActive) return;
      updateProgressUI(vocalAudio.currentTime, vocalAudio.duration || 0);
      updateLyrics(vocalAudio.currentTime * 1000);
      import('./player.js').then(({ reportPlaybackTime }) => {
        reportPlaybackTime(vocalAudio.currentTime, vocalAudio.duration || 0);
      });
    });
    vocalAudio.addEventListener('loadedmetadata', () => {
      updateProgressUI(vocalAudio.currentTime, vocalAudio.duration || 0);
      import('./player.js').then(({ applyPendingSeek }) => applyPendingSeek());
    });
  }
  state.vocallessActive = true;
  state.vocallessStatus = 'ready';
  setVocallessStatus('');
  vocalAudio.src = `/api/vocalless/${song.id}/stream`;
  vocalAudio.volume = state.lastVolume;
  vocalAudio.addEventListener('loadedmetadata', function seekOnce() {
    vocalAudio.removeEventListener('loadedmetadata', seekOnce);
    if (startAt > 0) {
      try { vocalAudio.currentTime = startAt; } catch (e) {}
    }
  });
  vocalAudio.play().catch(() => {});
  loadLyrics(song);
}
