// YouTube IFrame player wrapper
import { state, el } from './state.js';
import { updateProgressUI, setVolume } from './player.js';
import { updateLyrics } from './lyrics.js';

export let youtubePlayer = null;
export let youtubeReady = false;
let youtubeProgressTimer = null;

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
  if (state.currentSong) {
    createYoutubePlayer(state.currentSong.id);
  }
};

export function createYoutubePlayer(videoId) {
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
