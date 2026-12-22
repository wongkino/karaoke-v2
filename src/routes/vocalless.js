// Vocal removal: download YouTube audio (yt-dlp) and apply ffmpeg
// OOPS (out-of-phase stereo) center-channel extraction to suppress vocals.
const express = require('express');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

const router = express.Router();

const VOCALLESS_DIR = path.join(__dirname, '..', '..', 'cache', 'vocalless');
fs.mkdirSync(VOCALLESS_DIR, { recursive: true });

const vocallessJobs = new Map(); // videoId -> 'processing' | 'ready' | 'error'

function vocallessPath(id) {
  return path.join(VOCALLESS_DIR, `${id}.mp3`);
}

function isValidVideoId(id) {
  return /^[\w-]{6,20}$/.test(id);
}

router.post('/:videoId/prepare', (req, res) => {
  const id = req.params.videoId;
  if (!isValidVideoId(id)) return res.status(400).json({ error: 'invalid video id' });
  if (fs.existsSync(vocallessPath(id))) {
    vocallessJobs.set(id, 'ready');
    return res.json({ status: 'ready' });
  }
  if (vocallessJobs.get(id) === 'processing') {
    return res.json({ status: 'processing' });
  }
  vocallessJobs.set(id, 'processing');
  const url = `https://www.youtube.com/watch?v=${id}`;
  const out = vocallessPath(id);
  const cmd = `yt-dlp -f bestaudio --no-playlist --no-warnings -o - "${url}" | ffmpeg -y -loglevel error -i pipe:0 -af "pan=stereo|c0=c0-c1|c1=c1-c0" -b:a 128k -f mp3 "${out}.tmp" && mv "${out}.tmp" "${out}"`;
  const job = spawn('sh', ['-c', cmd]);
  let errLog = '';
  job.stderr.on('data', (d) => { errLog += d.toString(); });
  job.on('close', (code) => {
    fs.unlink(`${out}.tmp`, () => {});
    if (code === 0 && fs.existsSync(out)) {
      vocallessJobs.set(id, 'ready');
      console.log(`vocalless ready: ${id}`);
    } else {
      vocallessJobs.set(id, 'error');
      console.warn(`vocalless failed: ${id} (exit ${code})`, errLog.slice(-500));
    }
  });
  res.json({ status: 'processing' });
});

router.get('/:videoId/status', (req, res) => {
  const id = req.params.videoId;
  if (!isValidVideoId(id)) return res.status(400).json({ error: 'invalid video id' });
  if (fs.existsSync(vocallessPath(id))) return res.json({ status: 'ready' });
  res.json({ status: vocallessJobs.get(id) || 'none' });
});

router.get('/:videoId/stream', (req, res) => {
  const id = req.params.videoId;
  if (!isValidVideoId(id)) return res.status(400).json({ error: 'invalid video id' });
  const p = vocallessPath(id);
  if (!fs.existsSync(p)) return res.status(404).json({ error: 'not ready' });
  res.sendFile(p);
});

module.exports = router;
