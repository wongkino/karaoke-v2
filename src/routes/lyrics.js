// Lyrics search route: try configured providers (prefer synced lyrics).
// Optional query param `source` forces a single provider.
const express = require('express');
const { LYRICS_PROVIDERS } = require('../config');
const { runLyricsProvider, searchLyrics } = require('../lyrics-providers');

const router = express.Router();

router.get('/search', async (req, res) => {
  // A repeated query param arrives as an array
  const artist = String(req.query.artist || '');
  const title = String(req.query.title || '');
  if (!artist && !title) return res.status(400).json({ error: 'missing artist or title' });

  const source = String(req.query.source || '').trim().toLowerCase();
  const duration = Number(req.query.duration) || 0;
  if (source) {
    const { result, attempt } = await runLyricsProvider(source, artist, title, duration);
    if (result?.lyrics) {
      return res.json({ lyrics: result.lyrics, source: result.source, attempts: [attempt] });
    }
    return res.status(404).json({ error: 'lyrics not found', attempts: [attempt] });
  }

  const { result, attempts } = await searchLyrics(
    LYRICS_PROVIDERS,
    (name) => runLyricsProvider(name, artist, title, duration)
  );
  if (result) return res.json({ lyrics: result.lyrics, source: result.source, attempts });
  res.status(404).json({ error: 'lyrics not found', attempts });
});

module.exports = router;
