// Lyrics: LRC parsing, loading from providers, rendering and sync
import { state, el } from './state.js';
import { serverApi, toTC } from './utils.js';
import { youtubePlayer, showYoutubePlayer } from './youtube.js';
import { seekMedia, coverImageSrc, setMvMode } from './player.js';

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

export async function loadLyrics(song, opts = {}) {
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

export function renderEmptyLyrics() {
  showYoutubePlayer(false);
  setMvMode(false);
  el.lyricsContent.innerHTML = '<p class="empty-lyrics">選擇一首歌開始播放，歌詞會即時同步顯示。</p>';
}

export function renderLyrics(lines, synced, source = '', attempts = []) {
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

export function adjustLyricsOffset(deltaSec) {
  state.lyricsOffset += deltaSec * 1000;
  updateLyricsOffsetUI();
  const t = youtubePlayer?.getCurrentTime ? youtubePlayer.getCurrentTime() : 0;
  updateLyrics(t * 1000);
}
