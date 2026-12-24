// Generic helpers: DOM, network, formatting, Chinese conversion

// --- Chinese conversion (Simplified -> Traditional) ---
let s2twConverter = null;
function ensureConverter() {
  if (!s2twConverter && typeof OpenCC !== 'undefined') {
    s2twConverter = OpenCC.Converter({ from: 'cn', to: 'tw' });
  }
  return !!s2twConverter;
}

export function toTC(text) {
  if (!text) return text;
  ensureConverter();
  if (!s2twConverter) return text;
  try { return s2twConverter(text); } catch (e) { return text; }
}

export function $(sel) { return document.querySelector(sel); }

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
