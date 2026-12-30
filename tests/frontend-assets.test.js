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

test('every element id cached by main.js exists in the page', () => {
  const html = read('index.html');
  const ids = [...read('js/main.js').matchAll(/\$\('#([\w-]+)'\)/g)].map((m) => m[1]);
  assert.ok(ids.length > 20);
  assert.deepEqual(ids.filter((id) => !html.includes(`id="${id}"`)), []);
});

test('text and accent colors keep WCAG AA contrast on every surface', () => {
  const css = read('styles.css');
  const luminance = (name) => {
    const [, hex] = css.match(new RegExp(`--${name}: #([0-9a-f]{6});`));
    const [r, g, b] = hex.match(/../g).map((c) => {
      const v = parseInt(c, 16) / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  for (const surface of ['bg', 'surface', 'surface-2']) {
    for (const color of ['text', 'text-secondary', 'accent-bright', 'danger']) {
      assert.ok(contrast(color, surface) >= 4.5, `${color} on ${surface}: ${contrast(color, surface).toFixed(2)}`);
    }
    assert.ok(contrast('border-control', surface) >= 3, `border-control on ${surface}`);
  }
  assert.ok(contrast('on-accent', 'accent') >= 4.5);
});
