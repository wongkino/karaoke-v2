const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('src/config.js is present and exports runtime settings', () => {
  const configPath = path.join(__dirname, '..', 'src', 'config.js');
  assert.equal(fs.existsSync(configPath), true, 'src/config.js must be committed so the server can start');
  const cfg = require('../src/config');
  assert.equal(typeof cfg.PORT, 'number');
  assert.ok(cfg.PORT > 0);
  assert.equal(typeof cfg.INVIDIOUS_INSTANCE, 'string');
  assert.ok(Array.isArray(cfg.LYRICS_PROVIDERS));
  assert.ok(cfg.LYRICS_PROVIDERS.length > 0);
  assert.equal(typeof cfg.ROOM_TTL_MS, 'number');
  assert.equal(typeof cfg.BROWSER_UA, 'string');
});
