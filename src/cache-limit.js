const fs = require('fs');
const path = require('path');

// Mark a file as recently used (mtime is the LRU clock; atime is often disabled)
function touchFile(file) {
  const now = new Date();
  try { fs.utimesSync(file, now, now); } catch (e) {}
}

// Delete least recently used mp3 files until the folder fits in maxBytes.
// Returns the removed ids. `keep` is never deleted.
function pruneCache(dir, maxBytes, keep) {
  const files = fs.readdirSync(dir)
    .filter((name) => name.endsWith('.mp3'))
    .map((name) => {
      const file = path.join(dir, name);
      const { size, mtimeMs } = fs.statSync(file);
      return { id: name.slice(0, -4), file, size, mtimeMs };
    })
    .sort((a, b) => a.mtimeMs - b.mtimeMs);
  let total = files.reduce((sum, f) => sum + f.size, 0);
  const removed = [];
  for (const f of files) {
    if (total <= maxBytes) break;
    if (f.id === keep) continue;
    fs.rmSync(f.file, { force: true });
    total -= f.size;
    removed.push(f.id);
  }
  return removed;
}

module.exports = { touchFile, pruneCache };
