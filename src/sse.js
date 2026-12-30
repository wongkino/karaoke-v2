// Server-Sent Events broadcasting, scoped per room
const { saveRoom, saveProgress } = require('./db');

const roomClients = new Map(); // code -> Set<res>

function send(code, payload) {
  const clients = roomClients.get(code);
  if (!clients) return;
  for (const client of clients) {
    try {
      client.write(payload);
    } catch (e) {
      clients.delete(client);
    }
  }
}

function broadcastRoom(room) {
  send(room.code, `data: ${JSON.stringify(room)}\n\n`);
}

function addClient(code, res) {
  if (!roomClients.has(code)) roomClients.set(code, new Set());
  const clients = roomClients.get(code);
  clients.add(res);
  // Comment frames stop reverse proxies from dropping an idle connection
  const heartbeat = setInterval(() => res.write(': ping\n\n'), 25000);
  res.on('close', () => {
    clearInterval(heartbeat);
    clients.delete(res);
    if (!clients.size && roomClients.get(code) === clients) roomClients.delete(code);
  });
}

// Persist the room and notify all subscribed clients
function touchRoom(room) {
  room.lastUpdate = Date.now();
  saveRoom(room);
  broadcastRoom(room);
}

// Once-a-second time report: a small `progress` event instead of the whole room
function touchProgress(progress) {
  saveProgress(progress);
  const { currentTime, duration, version } = progress;
  send(progress.code, `event: progress\ndata: ${JSON.stringify({ currentTime, duration, version })}\n\n`);
}

module.exports = { addClient, touchRoom, touchProgress };
