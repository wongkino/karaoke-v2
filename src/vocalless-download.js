const fs = require('fs');
const { spawn } = require('child_process');
const { pipeline } = require('stream/promises');
const { Readable } = require('stream');
const { INVIDIOUS_INSTANCE, BROWSER_UA } = require('./config');

const DOWNLOAD_TIMEOUT_MS = Number(process.env.VOCALLESS_TIMEOUT_MS) || 120000;

function cookiesFileIfPresent(cookiesPath) {
  if (!cookiesPath) return null;
  try {
    if (fs.existsSync(cookiesPath) && fs.statSync(cookiesPath).isFile()) return cookiesPath;
  } catch (e) {}
  return null;
}

function buildYtDlpArgs({ videoId, outputPath, cookiesPath }) {
  const args = [
    '-f', 'bestaudio',
    '--no-playlist',
    '--no-warnings',
    '--js-runtimes', 'node',
    '-o', outputPath,
  ];
  const cookies = cookiesFileIfPresent(cookiesPath);
  if (cookies) args.push('--cookies', cookies);
  args.push(`https://www.youtube.com/watch?v=${videoId}`);
  return args;
}

function invidiousAudioUrl(instance, videoId) {
  const base = String(instance || '').replace(/\/+$/, '');
  return `${base}/latest_version?id=${encodeURIComponent(videoId)}&itag=140&local=true`;
}

function runCommand(command, args, timeoutMs = DOWNLOAD_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let errLog = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`${command} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    child.stderr.on('data', (d) => { errLog += d.toString(); });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`${command} exited ${code}: ${errLog.slice(-500)}`));
    });
  });
}

async function defaultRunYtDlp(videoId, outputPath) {
  const cookiesPath = process.env.YTDLP_COOKIES || '';
  await runCommand('yt-dlp', buildYtDlpArgs({ videoId, outputPath, cookiesPath }));
  if (!fs.existsSync(outputPath) || fs.statSync(outputPath).size < 1000) {
    throw new Error('yt-dlp produced no audio');
  }
}

async function defaultDownloadInvidious(videoId, outputPath) {
  const url = invidiousAudioUrl(INVIDIOUS_INSTANCE, videoId);
  const res = await fetch(url, {
    headers: { 'User-Agent': BROWSER_UA },
    redirect: 'follow',
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Invidious audio HTTP ${res.status}`);
  if (!res.body) throw new Error('Invidious audio had no body');
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(outputPath));
  if (!fs.existsSync(outputPath) || fs.statSync(outputPath).size < 1000) {
    throw new Error('Invidious audio was empty');
  }
}

async function downloadSourceAudio(videoId, outputPath, hooks = {}) {
  const runYtDlp = hooks.runYtDlp || defaultRunYtDlp;
  const downloadInvidious = hooks.downloadInvidious || defaultDownloadInvidious;
  const errors = [];

  try {
    await runYtDlp(videoId, outputPath);
    return { source: 'yt-dlp' };
  } catch (err) {
    errors.push(`yt-dlp: ${err.message}`);
    try { fs.unlinkSync(outputPath); } catch (e) {}
  }

  try {
    await downloadInvidious(videoId, outputPath);
    return { source: 'invidious' };
  } catch (err) {
    errors.push(`invidious: ${err.message}`);
    try { fs.unlinkSync(outputPath); } catch (e) {}
  }

  throw new Error(errors.join(' | '));
}

async function renderVocallessMp3(inputPath, outputPath) {
  const tmpOut = `${outputPath}.tmp`;
  try {
    await runCommand('ffmpeg', [
      '-y', '-loglevel', 'error',
      '-i', inputPath,
      '-af', 'pan=stereo|c0=c0-c1|c1=c1-c0',
      '-ac', '2',
      '-b:a', '128k',
      '-f', 'mp3',
      tmpOut,
    ]);
    fs.renameSync(tmpOut, outputPath);
  } finally {
    try { fs.unlinkSync(tmpOut); } catch (e) {}
  }
}

module.exports = {
  buildYtDlpArgs,
  invidiousAudioUrl,
  downloadSourceAudio,
  renderVocallessMp3,
};
