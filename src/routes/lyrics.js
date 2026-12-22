// Lyrics search route: try configured providers (prefer synced lyrics).
// Optional query param `source` forces a single provider.
const express = require('express');
const { LYRICS_PROVIDERS } = require('../config');
const { hasTimestamp, runLyricsProvider } = require('../lyrics-providers');

const router = express.Router();

router.get('/search', async (req, res) => {
  const artist = req.query.artist || '';
  const title = req.query.title || '';
  if (!artist && !title) return res.status(400).json({ error: 'missing artist or title' });

  const source = (req.query.source || '').trim().toLowerCase();
  const duration = Number(req.query.duration) || 0;
  const attempts = [];

  if (source) {
    const { result, attempt } = await runLyricsProvider(source, artist, title, duration);
    attempts.push(attempt);
    if (result?.lyrics) {
      return res.json({ lyrics: result.lyrics, source: result.source, attempts });
    }
    return res.status(404).json({ error: 'lyrics not found', attempts });
  }

  let plainResult = null;
  for (const name of LYRICS_PROVIDERS) {
    const { result, attempt } = await runLyricsProvider(name, artist, title, duration);
    attempts.push(attempt);
    if (result?.lyrics) {
      if (hasTimestamp(result.lyrics)) {
        return res.json({ lyrics: result.lyrics, source: result.source, attempts });
      }
      if (!plainResult) plainResult = result;
    }
  }

  if (plainResult) {
    return res.json({ lyrics: plainResult.lyrics, source: plainResult.source, attempts });
  }

  res.status(404).json({ error: 'lyrics not found', attempts });
});

module.exports = router;
