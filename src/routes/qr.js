// QR code generation for the controller URL
const express = require('express');
const qrcode = require('qrcode');
const { PORT } = require('../config');

const router = express.Router();

router.get('/', async (req, res) => {
  const host = req.headers.host || `localhost:${PORT}`;
  const protocol = req.headers['x-forwarded-proto'] || 'http';
  const url = req.query.url || `${protocol}://${host}`;
  try {
    const svg = await qrcode.toString(url, {
      type: 'svg',
      margin: 2,
      width: 300,
      // Scanners need dark modules on a light ground
      color: { dark: '#0f0f23', light: '#ffffff' }
    });
    res.setHeader('Content-Type', 'image/svg+xml');
    res.send(svg);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
