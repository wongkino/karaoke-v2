// YouTube IFrame player wrapper
import { state, el } from './state.js';
import { updateProgressUI, setVolume, applyPendingSeek } from './player.js';
import { updateLyrics } from './lyrics.js';
import { ensureYoutubePlayerMount } from './youtube-mount.js';

export let youtubePlayer = null;
export let youtubeReady = false;
let youtubeProgressTimer = null;
let consecutivePlayErrors = 0;

export function loadYoutubeApi() {
  if (window.YT || document.getElementById('youtube-api-script')) return;
  const tag = document.createElement('script');
  tag.id = 'youtube-api-script';
  tag.src = 'https://www.youtube.com/iframe_api';
  const first = document.getElementsByTagName('script')[0];
  first.parentNode.insertBefore(tag, first);
}

window.onYouTubeIframeAPIReady = () => {
  youtubeReady = true;
  if (state.controller) return;
  if (state.currentSong && !state.vocallessActive) {
    createYoutubePlayer(state.currentSong.id);
  }
};

export function createYoutubePlayer(videoId) {
  if (state.controller) return;
  if (!youtubeReady || !el.youtubePlayer) return;
  ensureYoutubePlayerMount(el.youtubePlayer);
  if (youtubePlayer) {
    youtubePlayer.loadVideoById(videoId);
    applyPendingSeek();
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
        applyPendingSeek();
        syncYoutubeProgress();
      },
      onStateChange: (e) => {
        if (e.data === YT.PlayerState.PLAYING) {
          consecutivePlayErrors = 0;
          applyPendingSeek();
        }
        if (e.data === YT.PlayerState.ENDED) {
          updatePlayIcons(true);
          import('./queue.js').then(({ next }) => next());
          return;
        }
        const paused = e.data !== YT.PlayerState.PLAYING;
        updatePlayIcons(paused);
        if (!paused) syncYoutubeProgress();
      },
      onError: () => {
        consecutivePlayErrors += 1;
        updatePlayIcons(true);
        if (el.lyricsContent) {
          el.lyricsContent.innerHTML = '<p class="empty-lyrics">此影片無法嵌入播放，正在跳到下一首…</p>';
        }
        if (state.queue.length > 1 && consecutivePlayErrors < state.queue.length) {
          import('./queue.js').then(({ next }) => next());
        } else if (el.lyricsContent) {
          el.lyricsContent.innerHTML = '<p class="empty-lyrics">此影片無法嵌入播放，請改揀其他版本。</p>';
        }
      }
    }
  });
}

export function destroyYoutubePlayer() {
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
    ensureYoutubePlayerMount(el.youtubePlayer);
    el.youtubePlayer.classList.add('hidden');
    el.youtubePlayer.setAttribute('aria-hidden', 'true');
  }
}

export function showYoutubePlayer(show) {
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
      import('./player.js').then(({ reportPlaybackTime }) => reportPlaybackTime(t, d));
    } catch (e) {}
  }, 500);
}

export function updatePlayIcons(paused) {
  el.playIcon.classList.toggle('hidden', !paused);
  el.pauseIcon.classList.toggle('hidden', paused);
  el.playBtn.setAttribute('aria-label', paused ? '播放' : '暫停');
}

export function playYoutube() {
  try { if (youtubePlayer && youtubePlayer.playVideo) youtubePlayer.playVideo(); } catch (e) {}
}

export function pauseYoutube() {
  try { if (youtubePlayer && youtubePlayer.pauseVideo) youtubePlayer.pauseVideo(); } catch (e) {}
}

export function seekYoutube(seconds) {
  try { if (youtubePlayer && youtubePlayer.seekTo) youtubePlayer.seekTo(seconds, true); } catch (e) {}
}

export function stopYoutube() {
  try { if (youtubePlayer && youtubePlayer.stopVideo) youtubePlayer.stopVideo(); } catch (e) {}
}
