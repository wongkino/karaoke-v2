// YouTube search proxy via Invidious (no API key required)
const express = require('express');
const { INVIDIOUS_INSTANCE, BROWSER_UA } = require('../config');

const router = express.Router();

router.get('/search', async (req, res) => {
  const q = req.query.q;
  if (!q) return res.status(400).json({ error: 'missing query' });
  const target = new URL(`${INVIDIOUS_INSTANCE}/api/v1/search`);
  target.searchParams.set('q', q);
  target.searchParams.set('type', 'video');
  try {
    const ivRes = await fetch(target.toString(), {
      headers: { 'User-Agent': BROWSER_UA },
      signal: AbortSignal.timeout(10000)
    });
    if (!ivRes.ok) throw new Error(`Invidious HTTP ${ivRes.status}`);
    const data = await ivRes.json();
    const items = (Array.isArray(data) ? data : [])
      .filter(item => item.type === 'video')
      .map(item => ({
        id: { videoId: item.videoId },
        snippet: {
          title: item.title,
          channelTitle: item.author,
          duration: item.lengthSeconds || 0,
          thumbnails: {
            default: { url: item.videoThumbnails?.[item.videoThumbnails.length - 1]?.url || `${INVIDIOUS_INSTANCE}/vi/${item.videoId}` },
            high: { url: item.videoThumbnails?.[0]?.url || `${INVIDIOUS_INSTANCE}/vi/${item.videoId}` }
          }
        }
      }));
    res.json({ items });
  } catch (err) {
    console.error('Invidious search error', err);
    res.status(502).json({ error: err.message });
  }
});

module.exports = router;
