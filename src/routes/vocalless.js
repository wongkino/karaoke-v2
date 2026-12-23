// Vocal removal: download YouTube audio and apply ffmpeg
// OOPS (out-of-phase stereo) center-channel extraction to suppress vocals.
const express = require('express');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { createVocallessQueue } = require('../vocalless-queue');
const { downloadSourceAudio, renderVocallessMp3 } = require('../vocalless-download');

const router = express.Router();

const VOCALLESS_DIR = path.join(__dirname, '..', '..', 'cache', 'vocalless');
fs.mkdirSync(VOCALLESS_DIR, { recursive: true });

const concurrency = Number(process.env.VOCALLESS_CONCURRENCY) || 2;

function vocallessPath(id) {
  return path.join(VOCALLESS_DIR, `${id}.mp3`);
}

function isValidVideoId(id) {
  return /^[\w-]{6,20}$/.test(id);
}

async function runVocallessJob(id) {
  const out = vocallessPath(id);
  if (fs.existsSync(out)) return { ok: true };
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'karaoke-vocalless-'));
  const src = path.join(tmpDir, `${id}.audio`);
  try {
    const downloaded = await downloadSourceAudio(id, src);
    await renderVocallessMp3(src, out);
    if (!fs.existsSync(out)) return { ok: false, error: 'ffmpeg produced no output' };
    console.log(`vocalless ready: ${id} (${downloaded.source})`);
    return { ok: true };
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    console.warn(`vocalless failed: ${id}`, message.slice(-500));
    return { ok: false, error: message };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

const queue = createVocallessQueue({ concurrency, runJob: runVocallessJob });

router.post('/:videoId/prepare', (req, res) => {
  const id = req.params.videoId;
  if (!isValidVideoId(id)) return res.status(400).json({ error: 'invalid video id' });
  if (fs.existsSync(vocallessPath(id))) {
    queue.markReady(id);
    return res.json({ status: 'ready' });
  }
  const current = queue.getStatus(id);
  if (current.status === 'processing' || current.status === 'queued') {
    return res.json(current);
  }
  queue.enqueue(id);
  res.json(queue.getStatus(id).status === 'none' ? { status: 'processing' } : queue.getStatus(id));
});

router.get('/:videoId/status', (req, res) => {
  const id = req.params.videoId;
  if (!isValidVideoId(id)) return res.status(400).json({ error: 'invalid video id' });
  if (fs.existsSync(vocallessPath(id))) return res.json({ status: 'ready' });
  res.json(queue.getStatus(id));
});

router.get('/:videoId/stream', (req, res) => {
  const id = req.params.videoId;
  if (!isValidVideoId(id)) return res.status(400).json({ error: 'invalid video id' });
  const p = vocallessPath(id);
  if (!fs.existsSync(p)) return res.status(404).json({ error: 'not ready' });
  res.sendFile(p);
});

module.exports = router;
