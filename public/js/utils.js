// Generic helpers: DOM, network, formatting, Chinese conversion

// --- Chinese conversion (Simplified -> Traditional) ---
// The dictionary is 1.2 MB, so the page renders without it and texts are converted once it arrives.
// Bump ?v= when replacing the file: it is served as immutable.
const OPENCC_SRC = 'opencc-js.full.js?v=26291b08';
let s2twConverter = null;
let converterSettled = false; // loaded, or failed for good
const pendingTexts = new Map(); // element -> { text, shown }

export function loadConverter() {
  return new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = OPENCC_SRC;
    const settle = () => {
      try {
        s2twConverter = window.OpenCC.Converter({ from: 'cn', to: 'tw' });
      } catch (e) {
        console.warn('OpenCC unavailable', e);
      }
      converterSettled = true;
      flushPendingTexts();
      resolve();
    };
    script.onload = settle;
    script.onerror = settle;
    document.head.appendChild(script);
  });
}

function flushPendingTexts() {
  for (const [node, { text, shown }] of pendingTexts) {
    // Skip elements that were given other content in the meantime
    if (s2twConverter && node.textContent === shown) node.textContent = toTC(text);
  }
  pendingTexts.clear();
}

// Show `text` in Traditional Chinese, or as is until the converter has loaded
export function setTextTC(node, text, fallback = '') {
  const shown = toTC(text) || fallback;
  node.textContent = shown;
  if (text && !converterSettled) pendingTexts.set(node, { text, shown });
  else pendingTexts.delete(node);
}

export function toTC(text) {
  if (!text || !s2twConverter) return text;
  try { return s2twConverter(text); } catch (e) { return text; }
}

export function $(sel) { return document.querySelector(sel); }

// Make a non-button element operable from the keyboard
export function asButton(node, onPress) {
  node.tabIndex = 0;
  node.setAttribute('role', 'button');
  node.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    onPress();
  });
}

export function debounce(fn, wait) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn.apply(this, args), wait);
  };
}

export async function serverApi(path, opts = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status}: ${text}`);
  }
  return res.json();
}

export function formatTime(sec) {
  if (!isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

export function placeholderCover() {
  return 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 1 1%22%3E%3Crect width=%221%22 height=%221%22 fill=%22%2327272a%22/%3E%3C/svg%3E';
}

export function parseYoutubeTitle(rawTitle, channelTitle) {
  let title = (rawTitle || '').trim();
  let artist = (channelTitle || '').trim();

  // Remove common suffixes first
  title = title
    .replace(/\s*[\(\[]\s*(official\s*(music\s*)?video|official\s*video|official\s*audio|audio|lyrics|lyric\s*video|mv|hd|4k|8k|live|studio|remastered|explicit|clean)\s*[\)\]]/gi, '')
    .replace(/\s*[\(\[]\s*(ft\.?|feat\.?|featuring)\s+[^\)\]]+[\)\]]/gi, '')
    .replace(/\s*[-–—]\s*(official\s*(music\s*)?video|official\s*video|official\s*audio|official\s*mv|lyrics?|lyric\s*video|mv)\s*$/i, '')
    .replace(/\s*\|\s*.+$/i, '')
    .trim();

  // Clean channel name suffixes like " - Topic", " (Official)", "VEVO"
  artist = artist
    .replace(/\s*[-–—]\s*topic\s*$/i, '')
    .replace(/\s*[\(\[]\s*(official|topic|vevo)\s*[\)\]]/gi, '')
    .replace(/vevo$/i, '')
    .trim();

  // Try "Artist - Title" or "Title - Artist"
  const m = title.match(/^\s*([^\-–—]+?)\s*[-–—]\s*(.+?)\s*$/);
  if (m) {
    const left = m[1].trim();
    const right = m[2].trim();
    const looksLikeVideoTag = /^(official\s*(music\s*)?video|official\s*video|official\s*audio|official\s*mv|lyrics?|lyric\s*video|mv)$/i;
    if (looksLikeVideoTag.test(right)) {
      title = left;
    } else if (looksLikeVideoTag.test(left)) {
      title = right;
    } else if (left.length < right.length || /^[A-Z][a-zA-Z0-9 .&]+$/.test(left)) {
      // Heuristic: if left looks like an artist (shorter, no common title words) use it
      artist = left;
      title = right;
    } else {
      artist = right;
      title = left;
    }
  }

  return { title: title.trim(), artist: artist.trim() || channelTitle || '未知藝人' };
}

let toastTimer = null;
export function showToast(message) {
  const toast = $('#toast');
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2500);
}
