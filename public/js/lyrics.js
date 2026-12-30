// Lyrics: LRC parsing, loading from providers, rendering and sync
import { state, el } from './state.js';
import { serverApi, setTextTC } from './utils.js';
import { youtubePlayer, showYoutubePlayer } from './youtube.js';
import { parseLrc } from './lrc.js';
import { vocalAudio } from './vocalless.js';
import { seekMedia, coverImageSrc, setMvMode } from './player.js';

function providerLabel(name) {
  const labels = {
    lrclib: 'LRCLIB',
    lyricsovh: 'Lyrics.ovh',
    netease: '網易雲音樂',
    lyrist: 'Lyrist',
    unison: 'Unison'
  };
  return labels[name] || name;
}

const LYRICS_PROVIDER_OPTIONS = ['netease', 'unison', 'lrclib', 'lyricsovh', 'lyrist'];

let lyricsRequest = 0;

export async function loadLyrics(song, opts = {}) {
  const request = ++lyricsRequest;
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
      source = resp.source || '';
    }
  } catch (e) {
    console.warn('lyrics search failed', e);
  }
  // A newer song or source was requested while this one was in flight
  if (request !== lyricsRequest) return;

  if (!lines.length) {
    renderNoLyrics(song, attempts, { artist, title });
    return;
  }

  if (synced) {
    lines.sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity));
  }
  state.lyrics = lines;
  state.lyricsSynced = synced;
  state.lyricsSource = source;
  state.lyricsOffset = 0;
  updateLyricsOffsetUI();
  renderLyrics(lines, synced, source, attempts);
}

function renderLoadingLyrics() {
  el.lyricsContent.innerHTML = '<p class="empty-lyrics" role="status">載入歌詞中…</p>';
  el.lyricsOffset.classList.add('hidden');
}

function renderNoLyrics(song, attempts = [], opts = {}) {
  state.activeLine = -1;
  showYoutubePlayer(!!state.mvEnabled && !state.vocallessActive);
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

export function renderEmptyLyrics() {
  lyricsRequest += 1;
  state.lyrics = [];
  showYoutubePlayer(false);
  setMvMode(false);
  el.lyricsContent.innerHTML = '';
  el.lyricsOffset.classList.add('hidden');
}

export function renderLyrics(lines, synced, source = '', attempts = []) {
  showYoutubePlayer(state.mvEnabled && !state.vocallessActive);
  state.activeLine = -1;
  el.lyricsContent.innerHTML = '';
  el.lyricsOffset.classList.toggle('hidden', !synced);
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
    setTextTC(div, line.text.trim(), '\u00A0');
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

export function updateLyrics(currentMs) {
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
    children[i].classList.toggle('active', i === idx);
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

export function adjustLyricsOffset(deltaSec) {
  state.lyricsOffset += deltaSec * 1000;
  updateLyricsOffsetUI();
  const t = state.vocallessActive && vocalAudio
    ? vocalAudio.currentTime
    : (youtubePlayer?.getCurrentTime ? youtubePlayer.getCurrentTime() : 0);
  updateLyrics(t * 1000);
}
