// Entry point: element cache, event binding, boot
import { state, el } from './state.js';
import { $, loadConverter } from './utils.js';
import { getRoomFromUrl, showRoomScreen, createRoom, joinRoom } from './room.js';
import { doSearch, closeSearch } from './search.js';
import { toggleQueue, clearQueue, prev, next, playIndex } from './queue.js';
import {
  togglePlay, onSeek, setVolume, toggleMute, toggleFullscreen,
  updateFullscreenIcon, toggleMv, toggleLyrics, updateRangeFill,
  startIdleWatcher, checkController
} from './player.js';
import { loadYoutubeApi } from './youtube.js';
import { toggleVocalRemoval } from './vocalless.js';
import { adjustLyricsOffset } from './lyrics.js';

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
  el.qrCornerCode = $('#qr-corner-code');
  el.stageQrImg = $('#stage-qr-img');
  el.stageCode = $('#stage-code');
  el.startBtn = $('#start-btn');
  el.youtubePlayer = $('#youtube-player');
  el.searchInput = $('#search-input');
  el.searchBtn = $('#search-btn');
  el.searchResults = $('#search-results');
  el.searchResultsList = $('#search-results-list');
  el.searchEmpty = $('#search-empty');
  el.closeSearchBtn = $('#close-search');
  el.searchStatus = $('#search-status');
  el.searchRetry = $('#search-retry');

  el.queueToggle = $('#queue-toggle');
  el.queuePanel = $('#queue-panel');
  el.queueList = $('#queue-list');
  el.queueEmpty = $('#queue-empty');
  el.queueEmptySearch = $('#queue-empty-search');
  el.queueCount = $('#queue-count');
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
  el.vocallessStatus = $('#vocalless-status');
  el.lyricsBg = $('#lyrics-bg');
  el.lyricsOffset = $('#lyrics-offset');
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
  el.searchRetry.addEventListener('click', doSearch);

  el.queueToggle.addEventListener('click', toggleQueue);
  el.clearQueueBtn.addEventListener('click', clearQueue);
  el.queueEmptySearch.addEventListener('click', () => el.searchInput.focus());
  el.startBtn.addEventListener('click', () => playIndex(0));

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

  // A mouse click leaves focus on the button, where Space would press it again instead of play/pause
  document.addEventListener('click', (e) => {
    if (e.detail > 0) e.target.closest('button')?.blur();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.searchOpen) {
      closeSearch();
      el.searchInput.blur();
      return;
    }
    if (e.target.closest('input, select')) return;
    if (e.code === 'Space') {
      if (e.target.closest('button, [role="button"]')) return;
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

const desktopQuery = window.matchMedia('(min-width: 900px)');

function initQueueState() {
  const isDesktop = desktopQuery.matches;
  state.queueOpen = isDesktop;
  el.queuePanel.classList.toggle('open', isDesktop);
  el.queueToggle.setAttribute('aria-pressed', String(isDesktop));
  el.playerScreen.classList.toggle('queue-closed', !isDesktop);
}

async function init() {
  cacheElements();
  bindEvents();
  updateRangeFill(el.volumeBar);
  startIdleWatcher();
  initQueueState();
  // Only when crossing the breakpoint, so a mobile keyboard does not reset the panel
  desktopQuery.addEventListener('change', initQueueState);

  loadConverter();
  await checkController();
  if (!state.controller) loadYoutubeApi();

  const roomFromUrl = getRoomFromUrl();
  if (roomFromUrl) {
    await joinRoom(roomFromUrl);
  } else {
    showRoomScreen();
  }
}

init();
