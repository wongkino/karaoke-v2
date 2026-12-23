const { test } = require('node:test');
const assert = require('node:assert/strict');

function createFakeContainer(initialInner) {
  const children = [];
  const container = {
    innerHTML: initialInner ? '<div id="youtube-player-inner"></div>' : '',
    querySelector(sel) {
      if (sel !== '#youtube-player-inner') return null;
      return children.find((child) => child.id === 'youtube-player-inner') || null;
    },
    appendChild(child) {
      children.push(child);
      container.innerHTML = `<div id="${child.id}"></div>`;
      return child;
    },
  };
  if (initialInner) children.push({ id: 'youtube-player-inner' });
  return container;
}

test('ensureYoutubePlayerMount recreates youtube-player-inner after destroy clears the container', async () => {
  const { ensureYoutubePlayerMount } = await import('../public/js/youtube-mount.js');
  const container = createFakeContainer(true);
  container.innerHTML = '';
  const children = [];
  container.querySelector = (sel) => {
    if (sel !== '#youtube-player-inner') return null;
    return children.find((child) => child.id === 'youtube-player-inner') || null;
  };
  container.appendChild = (child) => {
    children.push(child);
    container.innerHTML = `<div id="${child.id}"></div>`;
    return child;
  };

  const fakeDocument = {
    createElement() {
      return { id: '' };
    },
  };

  const mount = ensureYoutubePlayerMount(container, fakeDocument);
  assert.equal(mount.id, 'youtube-player-inner');
  assert.equal(container.querySelector('#youtube-player-inner').id, 'youtube-player-inner');
});

test('ensureYoutubePlayerMount keeps an existing inner mount', async () => {
  const { ensureYoutubePlayerMount } = await import('../public/js/youtube-mount.js');
  const container = createFakeContainer(true);
  const existing = container.querySelector('#youtube-player-inner');
  const mount = ensureYoutubePlayerMount(container, { createElement() { throw new Error('should not create'); } });
  assert.equal(mount, existing);
});
