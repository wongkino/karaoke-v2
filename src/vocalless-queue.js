function createVocallessQueue({ concurrency = 2, runJob }) {
  const limit = Math.max(1, Number(concurrency) || 1);
  const jobs = new Map(); // id -> { status, error, promise }
  const waiting = [];
  let active = 0;

  function snapshot(id) {
    const job = jobs.get(id);
    if (!job) return { status: 'none' };
    if (job.status === 'error') return { status: 'error', error: job.error || 'vocalless failed' };
    return { status: job.status };
  }

  function pump() {
    while (active < limit && waiting.length) {
      const next = waiting.shift();
      start(next);
    }
  }

  function start(entry) {
    active += 1;
    const job = jobs.get(entry.id);
    job.status = 'processing';
    Promise.resolve()
      .then(() => runJob(entry.id))
      .then((result) => {
        if (result && result.ok) {
          job.status = 'ready';
          job.error = null;
          entry.resolve({ ok: true });
        } else {
          job.status = 'error';
          job.error = (result && result.error) || 'vocalless failed';
          entry.resolve({ ok: false, error: job.error });
        }
      })
      .catch((err) => {
        job.status = 'error';
        job.error = err && err.message ? err.message : String(err);
        entry.resolve({ ok: false, error: job.error });
      })
      .finally(() => {
        active -= 1;
        pump();
      });
  }

  function enqueue(id) {
    const existing = jobs.get(id);
    if (existing && (existing.status === 'processing' || existing.status === 'queued')) {
      return existing.promise;
    }
    if (existing && existing.status === 'ready') {
      return Promise.resolve({ ok: true });
    }

    let resolve;
    const promise = new Promise((res) => { resolve = res; });
    const job = { status: 'queued', error: null, promise };
    jobs.set(id, job);
    waiting.push({ id, resolve });
    pump();
    return promise;
  }

  function getStatus(id) {
    return snapshot(id);
  }

  function markReady(id) {
    jobs.set(id, { status: 'ready', error: null, promise: Promise.resolve({ ok: true }) });
  }

  // Drop a finished job whose file no longer exists, so it can be rebuilt
  function forget(id) {
    const status = jobs.get(id)?.status;
    if (status === 'ready' || status === 'error') jobs.delete(id);
  }

  return { enqueue, getStatus, markReady, forget };
}

module.exports = { createVocallessQueue };
