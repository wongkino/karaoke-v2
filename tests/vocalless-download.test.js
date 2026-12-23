const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('yt-dlp args include cookies only when the configured file exists', () => {
  const { buildYtDlpArgs } = require('../src/vocalless-download');
  const missing = buildYtDlpArgs({
    videoId: 'jNQXAC9IVRw',
    outputPath: '/tmp/out.m4a',
    cookiesPath: '/tmp/does-not-exist-cookies.txt',
  });
  assert.equal(missing.includes('--cookies'), false);

  const cookieFile = path.join(os.tmpdir(), `karaoke-cookies-${process.pid}.txt`);
  fs.writeFileSync(cookieFile, '# Netscape HTTP Cookie File\n');
  try {
    const withCookies = buildYtDlpArgs({
      videoId: 'jNQXAC9IVRw',
      outputPath: '/tmp/out.m4a',
      cookiesPath: cookieFile,
    });
    assert.equal(withCookies.includes('--cookies'), true);
    assert.equal(withCookies.includes(cookieFile), true);
  } finally {
    fs.unlinkSync(cookieFile);
  }
});

test('invidious companion url uses the configured instance and audio itag', () => {
  const { invidiousAudioUrl } = require('../src/vocalless-download');
  assert.equal(
    invidiousAudioUrl('https://yt.example.test/', 'mw5VIEIvuMI'),
    'https://yt.example.test/latest_version?id=mw5VIEIvuMI&itag=140&local=true'
  );
});

test('download falls back to Invidious when yt-dlp fails', async () => {
  const { downloadSourceAudio } = require('../src/vocalless-download');
  const calls = [];
  const dest = path.join(os.tmpdir(), `karaoke-src-${process.pid}.m4a`);
  try {
    const result = await downloadSourceAudio('mw5VIEIvuMI', dest, {
      runYtDlp: async () => {
        calls.push('ytdlp');
        throw new Error("Sign in to confirm you're not a bot");
      },
      downloadInvidious: async (videoId, outputPath) => {
        calls.push(`invidious:${videoId}`);
        fs.writeFileSync(outputPath, 'fake-audio');
      },
    });
    assert.equal(result.source, 'invidious');
    assert.deepEqual(calls, ['ytdlp', 'invidious:mw5VIEIvuMI']);
    assert.equal(fs.readFileSync(dest, 'utf8'), 'fake-audio');
  } finally {
    fs.rmSync(dest, { force: true });
  }
});
