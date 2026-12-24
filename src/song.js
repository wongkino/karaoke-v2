// Keep only the fields the player uses, so clients cannot bloat the room state
const MAX_QUEUE = 500;

const text = (value, max) => String(value || '').slice(0, max);

function sanitizeSong(input) {
  if (!input || typeof input.id !== 'string' || !/^[\w-]{6,20}$/.test(input.id)) return null;
  return {
    id: input.id,
    isYoutube: true,
    title: text(input.title, 300),
    artist: text(input.artist, 200),
    coverArt: text(input.coverArt, 1000),
    duration: Number(input.duration) || 0,
  };
}

module.exports = { sanitizeSong, MAX_QUEUE };
