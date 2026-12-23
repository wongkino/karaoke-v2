export function ensureYoutubePlayerMount(container, doc = document) {
  if (!container) return null;
  const existing = container.querySelector('#youtube-player-inner');
  if (existing) return existing;
  const mount = doc.createElement('div');
  mount.id = 'youtube-player-inner';
  container.appendChild(mount);
  return mount;
}
