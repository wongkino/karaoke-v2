const { test } = require('node:test');
const assert = require('node:assert/strict');

test('original YouTube stays active until vocalless status is ready', async () => {
  const { shouldStopYoutubeForVocalless } = await import('../public/js/vocalless-flow.js');
  assert.equal(shouldStopYoutubeForVocalless('none'), false);
  assert.equal(shouldStopYoutubeForVocalless('queued'), false);
  assert.equal(shouldStopYoutubeForVocalless('processing'), false);
  assert.equal(shouldStopYoutubeForVocalless('error'), false);
  assert.equal(shouldStopYoutubeForVocalless('ready'), true);
});

test('error status asks the client to retry prepare instead of giving up', async () => {
  const { nextVocallessAction } = await import('../public/js/vocalless-flow.js');
  assert.equal(nextVocallessAction('none'), 'prepare');
  assert.equal(nextVocallessAction('error'), 'prepare');
  assert.equal(nextVocallessAction('queued'), 'wait');
  assert.equal(nextVocallessAction('processing'), 'wait');
  assert.equal(nextVocallessAction('ready'), 'play');
});

test('vocalless error message is shown to the user', async () => {
  const { vocallessErrorText } = await import('../public/js/vocalless-flow.js');
  const text = vocallessErrorText('YouTube 下載失敗');
  assert.match(text, /去人聲失敗/);
  assert.match(text, /YouTube 下載失敗/);
  assert.match(text, /再按一次/);
});
