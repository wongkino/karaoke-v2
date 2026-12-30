// YouTube 卡拉ok v2 — entry point
const express = require('express');
const compression = require('compression');
const path = require('path');
const zlib = require('zlib');
const { PORT } = require('./src/config');

const app = express();
// Level 5 sends the OpenCC dictionary about 10% smaller than the default 4, for similar CPU time
app.use(compression({ brotli: { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } } }));
app.use(express.json({ limit: '100kb' }));

// API routes
app.use('/api/rooms', require('./src/routes/rooms'));
app.use('/api/youtube', require('./src/routes/youtube'));
app.use('/api/lyrics', require('./src/routes/lyrics'));
app.use('/api/vocalless', require('./src/routes/vocalless'));
app.use('/api/qr', require('./src/routes/qr'));

// Static files
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders(res, file) {
    // 1.2 MB and requested with a ?v= hash; everything else revalidates so deploys show up at once
    if (path.basename(file) === 'opencc-js.full.js') {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    }
  }
}));

if (require.main === module) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`YouTube 卡拉ok server listening on port ${PORT}`);
  });
}

module.exports = app;
