// Small in-memory LRU cache with expiry. Promises are stored, so identical
// requests that overlap share one upstream call.
function createTtlCache({ max, ttlMs, now = Date.now }) {
  const entries = new Map(); // key -> { value: Promise, expiresAt }, oldest use first

  // `keep` decides whether a loaded value is worth caching; rejections never are
  function fetch(key, load, keep = () => true) {
    const hit = entries.get(key);
    entries.delete(key);
    if (hit && hit.expiresAt > now()) {
      entries.set(key, hit);
      return hit.value;
    }

    const entry = { value: Promise.resolve().then(load), expiresAt: now() + ttlMs };
    entries.set(key, entry);
    if (entries.size > max) entries.delete(entries.keys().next().value);

    const drop = () => { if (entries.get(key) === entry) entries.delete(key); };
    entry.value.then((value) => { if (!keep(value)) drop(); }, drop);
    return entry.value;
  }

  return { fetch };
}

module.exports = { createTtlCache };
