// YouTube search panel UI
import { state, el } from './state.js';
import { serverApi, setTextTC, parseYoutubeTitle, placeholderCover, formatTime, showToast, asButton } from './utils.js';
import { addToQueue } from './queue.js';
import { manageIdleClass } from './player.js';

export function openSearch() {
  state.searchOpen = true;
  el.searchResults.classList.add('open');
  manageIdleClass();
}

export function closeSearch() {
  state.searchOpen = false;
  el.searchResults.classList.remove('open');
  manageIdleClass();
}

function setSearchStatus(text, canRetry = false) {
  el.searchStatus.textContent = text;
  el.searchRetry.classList.toggle('hidden', !canRetry);
  el.searchEmpty.classList.toggle('hidden', !text);
}

function renderSkeleton() {
  const row = '<li class="skeleton" aria-hidden="true"><span class="thumb"></span><span class="info"><span class="bar"></span><span class="bar short"></span></span></li>';
  el.searchResultsList.innerHTML = row.repeat(6);
}

let searchRequest = 0;

export async function doSearch() {
  const query = el.searchInput.value.trim();
  if (!query) {
    el.searchInput.focus();
    return;
  }
  const request = ++searchRequest;
  openSearch();
  setSearchStatus('');
  renderSkeleton();
  el.searchResultsList.setAttribute('aria-busy', 'true');
  let items;
  try {
    const resp = await serverApi(`/api/youtube/search?q=${encodeURIComponent(query)}`);
    items = resp?.items || [];
  } catch (err) {
    console.warn('YouTube search failed', err);
  }
  if (request !== searchRequest) return;
  el.searchResultsList.setAttribute('aria-busy', 'false');
  el.searchResultsList.innerHTML = '';
  if (!items) setSearchStatus('暫時無法搜尋 YouTube，請稍後再試。', true);
  else if (!items.length) setSearchStatus(`找不到「${query}」，試試歌名加上歌手。`);
  else renderYoutubeResults(items);
}

function renderYoutubeResults(items) {
  el.searchResultsList.innerHTML = '';
  for (const item of items) {
    const video = item.snippet;
    const parsed = parseYoutubeTitle(video.title, video.channelTitle);
    const song = {
      id: item.id?.videoId,
      isYoutube: true,
      title: parsed.title,
      artist: parsed.artist,
      coverArt: video.thumbnails?.high?.url || video.thumbnails?.default?.url,
      duration: video.duration || 0
    };

    const li = document.createElement('li');

    const thumb = document.createElement('img');
    thumb.className = 'thumb';
    thumb.alt = '';
    thumb.loading = 'lazy';
    thumb.src = song.coverArt || placeholderCover();
    li.appendChild(thumb);

    const info = document.createElement('div');
    info.className = 'info';
    const title = document.createElement('div');
    title.className = 'title';
    setTextTC(title, video.title, '未知影片');
    const meta = document.createElement('div');
    meta.className = 'meta';
    setTextTC(meta, (video.channelTitle || '—') + (song.duration ? `　${formatTime(song.duration)}` : ''));
    info.appendChild(title);
    info.appendChild(meta);
    li.appendChild(info);

    const action = document.createElement('button');
    action.className = 'btn-icon action';
    // The big screen plays a picked song right away; phones only queue it
    const setAction = (icon, label) => {
      action.setAttribute('aria-label', `${label}：${song.title}`);
      action.innerHTML = `<svg width="20" height="20"><use href="#icon-${icon}"></use></svg>`;
    };
    if (state.controller) setAction('plus', '加入播放列表');
    else setAction('play', '立即播放');
    let adding = false;
    const add = async () => {
      if (adding) return;
      adding = true;
      try {
        await addToQueue(song, !state.controller);
        if (state.controller) {
          li.classList.add('added');
          setAction('check', '已加入，再加一次');
        }
      } catch (e) {
        showToast('加入失敗，請再試一次');
      } finally {
        adding = false;
      }
    };
    action.addEventListener('click', (e) => { e.stopPropagation(); add(); });
    li.appendChild(action);

    li.addEventListener('click', add);
    asButton(info, add);
    el.searchResultsList.appendChild(li);
  }
}
