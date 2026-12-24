// YouTube 卡拉ok v2 — entry point
const express = require('express');
const compression = require('compression');
const path = require('path');
const { PORT } = require('./src/config');

const app = express();
app.use(compression());
app.use(express.json({ limit: '100kb' }));

// API routes
app.use('/api/rooms', require('./src/routes/rooms'));
app.use('/api/youtube', require('./src/routes/youtube'));
app.use('/api/lyrics', require('./src/routes/lyrics'));
app.use('/api/vocalless', require('./src/routes/vocalless'));
app.use('/api/qr', require('./src/routes/qr'));

// Static files
app.use(express.static(path.join(__dirname, 'public')));

app.listen(PORT, '0.0.0.0', () => {
  console.log(`YouTube 卡拉ok server listening on port ${PORT}`);
});
