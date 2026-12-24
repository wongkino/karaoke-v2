// Server-Sent Events broadcasting, scoped per room
const { saveRoom, saveProgress } = require('./db');

const roomClients = new Map(); // code -> Set<res>

function broadcastRoom(room) {
  const clients = roomClients.get(room.code);
  if (!clients) return;
  const payload = `data: ${JSON.stringify(room)}\n\n`;
  for (const client of clients) {
    try {
      client.write(payload);
    } catch (e) {
      clients.delete(client);
    }
  }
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

// Same as touchRoom for the once-a-second time report: skips rewriting the queue
function touchProgress(room) {
  room.lastUpdate = Date.now();
  saveProgress(room);
  broadcastRoom(room);
}

module.exports = { broadcastRoom, addClient, touchRoom, touchProgress };
