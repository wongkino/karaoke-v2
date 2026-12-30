// YouTube search panel UI
import { state, el } from './state.js';
import { serverApi, setTextTC, parseYoutubeTitle, placeholderCover, formatTime, showToast } from './utils.js';
import { addToQueue } from './queue.js';
import { manageIdleClass } from './player.js';

function updateTabsUI() {
  el.browseTabs.querySelectorAll('.tab').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.mode === state.browseMode);
  });
}

function setPanelTitle(title, showBack) {
  el.panelTitle.textContent = title;
  el.browseBack.classList.toggle('hidden', !showBack);
}

export function openSearch() {
  state.searchOpen = true;
  el.searchResults.classList.add('open');
  el.searchResults.setAttribute('aria-hidden', 'false');
  manageIdleClass();
}

export function closeSearch() {
  state.searchOpen = false;
  el.searchResults.classList.remove('open');
  el.searchResults.setAttribute('aria-hidden', 'true');
  manageIdleClass();
}

export function onBrowseTabClick(e) {
  const tab = e.target.closest('.tab');
  if (!tab) return;
  switchBrowseMode(tab.dataset.mode);
  const query = el.searchInput.value.trim();
  if (query) doSearch();
}

function switchBrowseMode(mode) {
  state.browseMode = mode;
  updateTabsUI();
  el.searchResultsList.innerHTML = '';
  el.searchEmpty.classList.remove('hidden');
  setPanelTitle('搜尋結果', false);
  el.searchEmpty.textContent = '輸入關鍵字並按 Enter 搜尋 YouTube。';
}

export function onBrowseBack() {
  setPanelTitle('搜尋結果', false);
}

export async function doSearch() {
  const query = el.searchInput.value.trim();
  if (!query) return;
  switchBrowseMode('youtube');
  openSearch();
  await doYoutubeSearch(query);
}

let searchRequest = 0;

async function doYoutubeSearch(query) {
  const request = ++searchRequest;
  openSearch();
  el.searchEmpty.textContent = '搜尋 YouTube 中…';
  el.searchResultsList.innerHTML = '';
  try {
    const resp = await serverApi(`/api/youtube/search?q=${encodeURIComponent(query)}`);
    if (request !== searchRequest) return;
    const items = resp?.items || [];
    if (!items.length) {
      el.searchEmpty.textContent = '找不到相關 YouTube 影片。';
      return;
    }
    el.searchEmpty.classList.add('hidden');
    renderYoutubeResults(items);
  } catch (err) {
    if (request !== searchRequest) return;
    el.searchEmpty.textContent = 'YouTube 搜尋失敗：' + err.message;
    el.searchEmpty.classList.remove('hidden');
  }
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
    li.tabIndex = 0;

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
    action.className = 'btn-icon';
    action.setAttribute('aria-label', '加入播放列表');
    action.innerHTML = '<svg width="18" height="18"><use href="#icon-plus"></use></svg>';
    const add = () => addToQueue(song, !state.controller)
      .catch(() => showToast('加入失敗，請再試一次'));
    action.addEventListener('click', (e) => { e.stopPropagation(); add(); });
    li.appendChild(action);

    li.addEventListener('click', add);
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === li) add(); });
    el.searchResultsList.appendChild(li);
  }
}
