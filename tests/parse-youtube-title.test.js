const { test } = require('node:test');
const assert = require('node:assert/strict');

test('strips trailing Official Music Video instead of treating it as the artist', async () => {
  const { parseYoutubeTitle } = await import('../public/js/utils.js');
  const parsed = parseYoutubeTitle(
    '周杰倫 Jay Chou【青花瓷 Blue and White Porcelain】-Official Music Video',
    '周杰倫 Jay Chou'
  );
  assert.equal(parsed.artist.includes('Official Music Video'), false);
  assert.notEqual(parsed.artist, 'Official Music Video');
  assert.match(parsed.title, /青花瓷|Blue and White Porcelain/);
  assert.match(parsed.artist, /周杰倫|Jay Chou/);
});

test('still parses Artist - Title videos', async () => {
  const { parseYoutubeTitle } = await import('../public/js/utils.js');
  const parsed = parseYoutubeTitle(
    'Jay Chou - Qing Hua Ci (Lyrics Translation + Pinyin)',
    'GM Lyric'
  );
  assert.equal(parsed.artist, 'Jay Chou');
  assert.match(parsed.title, /Qing Hua Ci/);
});
