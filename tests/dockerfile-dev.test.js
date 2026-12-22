const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('Dockerfile.dev stays on Node 26 and installs the native build toolchain', () => {
  const dockerfile = fs.readFileSync(path.join(__dirname, '..', 'Dockerfile.dev'), 'utf8');
  assert.match(dockerfile, /^FROM node:26-alpine$/m);
  assert.match(dockerfile, /apk add --no-cache[^\n]*python3/);
  assert.match(dockerfile, /apk add --no-cache[^\n]*make/);
  assert.match(dockerfile, /apk add --no-cache[^\n]*g\+\+/);
});
