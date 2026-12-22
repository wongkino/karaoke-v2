// Server-Sent Events broadcasting, scoped per room
const { saveRoom } = require('./db');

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
  res.on('close', () => clients.delete(res));
}

// Persist the room and notify all subscribed clients
function touchRoom(room) {
  room.lastUpdate = Date.now();
  saveRoom(room);
  broadcastRoom(room);
}

module.exports = { broadcastRoom, addClient, touchRoom };
