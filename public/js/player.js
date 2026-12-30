// Playback orchestration, transport controls, volume, idle and fullscreen
import { state, el } from './state.js';
import { formatTime, serverApi, placeholderCover, setTextTC } from './utils.js';
import {
  youtubePlayer, youtubeReady, createYoutubePlayer, loadYoutubeApi,
  showYoutubePlayer, playYoutube, pauseYoutube, seekYoutube, stopYoutube
} from './youtube.js';
import { vocalAudio, stopVocalAudio, startVocallessMode, updateVrToggleUI } from './vocalless.js';
import { loadLyrics, renderLyrics, updateLyrics } from './lyrics.js';
import { renderQueue, playIndex, syncQueue, applyServerState } from './queue.js';

let nowPlayingKey = null;

export function resetNowPlaying() {
  nowPlayingKey = null;
  el.trackTitle.textContent = '尚未播放';
  el.trackArtist.textContent = '點一首歌開始';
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

export function coverImageSrc(song, _size) {
  return song.coverArt || placeholderCover();
}

export function setMvMode(isMv) {
  document.body.classList.toggle('mv-mode', !!isMv);
}

export function updateMvToggleUI() {
  if (!el.mvToggle) return;
  el.mvToggle.classList.toggle('hidden', !state.currentSong || state.vocalRemoval);
  el.mvToggle.setAttribute('aria-pressed', String(state.mvEnabled));
}

export function toggleMv() {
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
    renderLyrics(state.lyrics, state.lyricsSynced, state.lyricsSource);
    const t = youtubePlayer?.getCurrentTime ? youtubePlayer.getCurrentTime() : 0;
    updateLyrics(t * 1000);
  }
}

export function updateLyricsVisibility() {
  document.body.classList.toggle('lyrics-hidden', !!(state.currentSong && state.mvEnabled && !state.lyricsEnabled));
}

export function updateLyricsToggleUI() {
  if (!el.lyricsToggle) return;
  const show = !!state.currentSong && state.mvEnabled;
  el.lyricsToggle.classList.toggle('hidden', !show);
  el.lyricsToggle.setAttribute('aria-pressed', String(state.lyricsEnabled));
}

export function toggleLyrics() {
  if (!state.currentSong || !state.mvEnabled) return;
  state.lyricsEnabled = !state.lyricsEnabled;
  updateLyricsToggleUI();
  updateLyricsVisibility();
}

export function updateNowPlaying(song) {
  const key = JSON.stringify([song.id, song.title, song.artist, song.coverArt]);
  if (key === nowPlayingKey) return;
  nowPlayingKey = key;
  setTextTC(el.trackTitle, song.title, '未知歌曲');
  setTextTC(el.trackArtist, song.artist, '—');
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

export function playSong(song) {
  state.currentSong = song;
  updateNowPlaying(song);
  updateVrToggleUI();
  updateMvToggleUI();
  updateLyricsToggleUI();
  updateLyricsVisibility();
  renderQueue();
  if (state.controller) return;

  if (state.vocalRemoval) {
    setMvMode(state.mvEnabled);
    loadLyrics(song);
    showYoutubePlayer(state.mvEnabled);
    if (youtubeReady) {
      createYoutubePlayer(song.id);
    } else {
      loadYoutubeApi();
    }
    startVocallessMode(song);
    return;
  }

  stopVocalAudio();
  setMvMode(state.mvEnabled);
  loadLyrics(song);
  showYoutubePlayer(state.mvEnabled);
  if (youtubeReady) {
    createYoutubePlayer(song.id);
  } else {
    loadYoutubeApi();
  }
}

export function playMedia() {
  if (state.vocallessActive && vocalAudio) {
    vocalAudio.play().catch(() => {});
  } else {
    playYoutube();
  }
}

export function pauseMedia() {
  if (state.vocallessActive && vocalAudio) {
    vocalAudio.pause();
  } else {
    pauseYoutube();
  }
}

let pendingSeekSeconds = null;

export function seekMedia(seconds) {
  pendingSeekSeconds = Number(seconds) || 0;
  applyPendingSeek();
}

export function applyPendingSeek() {
  if (pendingSeekSeconds == null) return;
  if (state.vocallessActive && vocalAudio) {
    try {
      vocalAudio.currentTime = pendingSeekSeconds;
      pendingSeekSeconds = null;
    } catch (e) {}
    return;
  }
  try {
    if (youtubePlayer && youtubePlayer.seekTo) {
      youtubePlayer.seekTo(pendingSeekSeconds, true);
      pendingSeekSeconds = null;
    }
  } catch (e) {}
}

export function stop() {
  if (state.controller) return;
  stopVocalAudio();
  stopYoutube();
}

export async function togglePlay() {
  if (!state.roomCode) return;
  if (!state.currentSong) {
    if (state.queue.length) await playIndex(0);
    return;
  }
  const sendPlay = async () => applyServerState(await serverApi(`/api/rooms/${state.roomCode}/control/play`, { method: 'POST', body: JSON.stringify({ index: state.currentIndex }) }));
  const sendPause = async () => applyServerState(await serverApi(`/api/rooms/${state.roomCode}/control/pause`, { method: 'POST' }));
  if (state.controller) {
    try {
      if (state.isPlaying) await sendPause();
      else await sendPlay();
    } catch (e) {
      syncQueue();
    }
    return;
  }
  try {
    const isPaused = state.vocallessActive
      ? (vocalAudio ? vocalAudio.paused : true)
      : (!youtubePlayer || youtubePlayer.getPlayerState() !== YT.PlayerState.PLAYING);
    if (isPaused) {
      await sendPlay();
      playMedia();
    } else {
      await sendPause();
      pauseMedia();
      lastReportedAt = 0;
      const t = state.vocallessActive && vocalAudio
        ? vocalAudio.currentTime
        : (youtubePlayer?.getCurrentTime ? youtubePlayer.getCurrentTime() : 0);
      const d = state.vocallessActive && vocalAudio
        ? (vocalAudio.duration || 0)
        : (youtubePlayer?.getDuration ? youtubePlayer.getDuration() : 0);
      reportPlaybackTime(t, d);
    }
  } catch (e) {
    syncQueue();
  }
}

export function updateProgressUI(t, d) {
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

let lastReportedAt = 0;

export function reportPlaybackTime(time, duration) {
  if (state.controller || !state.roomCode || !state.currentSong) return;
  const now = Date.now();
  if (now - lastReportedAt < 1000) return;
  lastReportedAt = now;
  serverApi(`/api/rooms/${state.roomCode}/control/time`, {
    method: 'POST',
    body: JSON.stringify({ time, duration }),
  }).catch(() => {});
}

export async function onSeek() {
  if (!state.roomCode) return;
  const time = Number(el.progressBar.value);
  if (!state.controller) seekMedia(time);
  try {
    await serverApi(`/api/rooms/${state.roomCode}/control/seek`, { method: 'POST', body: JSON.stringify({ time }) });
  } catch (e) {}
}

// --- Volume ---
export function updateRangeFill(range) {
  const min = Number(range.min) || 0;
  const max = Number(range.max) || 1;
  const val = Number(range.value) || 0;
  const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
  range.style.setProperty('--fill', `${pct}%`);
}

export function setVolume(v) {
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

export function toggleMute() {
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
export function manageIdleClass() {
  document.body.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    // Only the big screen goes chrome-free, and only while nobody is using it
    const busy = state.controller || !state.isPlaying || state.searchOpen
      || document.activeElement?.tagName === 'INPUT';
    if (!busy) document.body.classList.add('idle');
  }, 3000);
}

export function startIdleWatcher() {
  const events = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'click'];
  events.forEach(evt => document.addEventListener(evt, manageIdleClass, { passive: true }));
}

// --- Fullscreen ---
export function toggleFullscreen() {
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  } else {
    document.documentElement.requestFullscreen().catch(() => {});
  }
}

export function updateFullscreenIcon() {
  const isFullscreen = !!document.fullscreenElement;
  el.fullscreenIcon.classList.toggle('hidden', isFullscreen);
  el.fullscreenExitIcon.classList.toggle('hidden', !isFullscreen);
  el.fullscreenBtn.setAttribute('aria-label', isFullscreen ? '退出全螢幕' : '全螢幕');
}

// --- Controller / QR ---
function controllerUrl() {
  const url = new URL(window.location.href);
  url.searchParams.set('controller', '1');
  return url.toString();
}

export function setQrCorner() {
  if (!el.qrCornerImg || state.controller || !state.roomCode) return;
  const src = `/api/qr?url=${encodeURIComponent(controllerUrl())}`;
  el.qrCornerCode.textContent = state.roomCode;
  el.stageCode.textContent = state.roomCode;
  el.qrCornerImg.src = src;
  el.stageQrImg.src = src;
}

export async function checkController() {
  const params = new URLSearchParams(window.location.search);
  state.controller = params.get('controller') === '1';
  if (state.controller) {
    document.body.classList.add('controller-mode');
    if (el.qrCorner) el.qrCorner.classList.add('hidden');
  }
}
