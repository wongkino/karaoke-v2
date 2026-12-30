const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const PUBLIC = path.join(__dirname, '..', 'public');
const read = (file) => fs.readFileSync(path.join(PUBLIC, file), 'utf8');

test('every module except the entry point is preloaded', () => {
  const preloaded = [...read('index.html').matchAll(/rel="modulepreload" href="js\/([^"]+)"/g)].map((m) => m[1]);
  const modules = fs.readdirSync(path.join(PUBLIC, 'js')).filter((name) => name !== 'main.js');
  assert.deepEqual(preloaded.sort(), modules.sort());
});

test('the OpenCC ?v= hash matches the file, because browsers cache it for a year', () => {
  const [, version] = read('js/utils.js').match(/opencc-js\.full\.js\?v=(\w+)/);
  const md5 = crypto.createHash('md5').update(fs.readFileSync(path.join(PUBLIC, 'opencc-js.full.js'))).digest('hex');
  assert.equal(version, md5.slice(0, 8));
});

test('room states older than the current one are recognised', async () => {
  const { isStaleVersion } = await import('../public/js/sync.js');
  assert.equal(isStaleVersion(5, 4), true);
  assert.equal(isStaleVersion(5, 5), false);
  assert.equal(isStaleVersion(5, 6), false);
  assert.equal(isStaleVersion(0, undefined), false);
});
