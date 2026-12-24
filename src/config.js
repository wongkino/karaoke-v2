const path = require('path');
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..'));
const VOCALLESS_CACHE_MAX_BYTES = (Number(process.env.VOCALLESS_CACHE_MAX_GB) || 5) * 1024 ** 3;
const PORT = Number(process.env.PORT) || 80;
const INVIDIOUS_INSTANCE = process.env.INVIDIOUS_INSTANCE || 'https://yt.chocolatemoo53.com';
const LYRICS_PROVIDERS = (process.env.LYRICS_PROVIDERS || 'netease,unison,lrclib,lyricsovh,lyrist')
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter((s) => s && s !== 'textyl'); // removed provider, may linger in old .env files
const ROOM_TTL_MS = Number(process.env.ROOM_TTL_MS) || 7 * 24 * 60 * 60 * 1000;
const BROWSER_UA = process.env.BROWSER_UA || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const VOCALLESS_CONCURRENCY = Number(process.env.VOCALLESS_CONCURRENCY) || 2;
const YTDLP_COOKIES = process.env.YTDLP_COOKIES || '';

module.exports = { DATA_DIR, VOCALLESS_CACHE_MAX_BYTES, PORT, INVIDIOUS_INSTANCE, LYRICS_PROVIDERS, ROOM_TTL_MS, BROWSER_UA, VOCALLESS_CONCURRENCY, YTDLP_COOKIES };
