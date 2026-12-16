// Warehouse Arena - online multiplayer server
// Serves the game from ./public and runs the match over WebSocket at /ws.
// Empty slots are filled with bots, so the match always has MAX_PLAYERS.

const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const A = require('./public/shared.js');

const PORT = process.env.PORT || 3000;
const TICK_HZ = 30;      // simulation rate
const SNAP_HZ = 20;      // network update rate
const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };

// ---------- Static file server ----------
const server = http.createServer((req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  if (url === '/health') { res.writeHead(200); return res.end('ok'); }
  // Android app link verification (removes the address bar in the PWABuilder APK).
  // Paste the content of assetlinks.json from PWABuilder into the ASSETLINKS_JSON environment variable.
  if (url === '/.well-known/assetlinks.json' && process.env.ASSETLINKS_JSON) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(process.env.ASSETLINKS_JSON);
  }
  const file = path.join(PUBLIC, url === '/' ? 'index.html' : url);
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

// ---------- Match ----------
// Bot difficulty for online matches: easy, normal or hard (set BOT_DIFFICULTY on Render to change)
const world = new A.World({ difficulty: process.env.BOT_DIFFICULTY || 'normal' });
const clients = new Map(); // ws -> player id
let nextId = 1;

function humans() { return [...clients.values()].length; }

function balanceBots() {
  const bots = Object.values(world.players).filter(p => p.bot);
  const want = Math.max(0, A.C.MAX_PLAYERS - humans() - bots.length);
  for (let i = 0; i < want; i++) world.addBot();
  let extra = humans() + bots.length - A.C.MAX_PLAYERS;
  for (const b of bots) { if (extra <= 0) break; world.removePlayer(b.id); extra--; }
}
balanceBots();

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });

wss.on('connection', ws => {
  let id = null;
  ws.on('message', raw => {
    let m;
    try { m = JSON.parse(raw); } catch (e) { return; }
    if (m.t === 'join' && !id) {
      if (humans() >= A.C.MAX_PLAYERS) { ws.send(JSON.stringify({ t: 'full' })); return ws.close(); }
      id = 'p' + (nextId++);
      clients.set(ws, id);
      const name = String(m.name || 'Player').replace(/[<>&"']/g, '').trim().slice(0, 14) || 'Player';
      world.addPlayer(id, name, false, m.skin);
      balanceBots();
      ws.send(JSON.stringify({ t: 'welcome', id }));
      ws.send(JSON.stringify(world.snapshot()));
      console.log(`${name} joined (${humans()} online)`);
      return;
    }
    if (!id) return;
    if (m.t === 'st') world.setState(id, m);
    else if (m.t === 'shoot' && Array.isArray(m.o) && Array.isArray(m.d)) world.shoot(id, m.o.slice(0, 3).map(Number), m.d.slice(0, 3).map(Number), m.tid ? { tid: String(m.tid).slice(0, 12), zone: String(m.zone || 'body') } : null);
    else if (m.t === 'reload') world.reload(id);
  });
  ws.on('close', () => {
    if (id) {
      world.removePlayer(id);
      clients.delete(ws);
      balanceBots();
      console.log(`${id} left (${humans()} online)`);
    }
  });
  ws.on('error', () => {});
});

function broadcast(obj) {
  const s = JSON.stringify(obj);
  for (const ws of clients.keys()) if (ws.readyState === 1) ws.send(s);
}

// Simulation loop
let last = Date.now(), snapAcc = 0;
setInterval(() => {
  const now = Date.now(), dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  world.step(dt);
  const ev = world.takeEvents();
  if (ev.length) broadcast({ t: 'ev', e: ev });
  snapAcc += dt;
  if (snapAcc >= 1 / SNAP_HZ) { snapAcc = 0; broadcast(world.snapshot()); }
}, 1000 / TICK_HZ);

server.listen(PORT, () => console.log(`Warehouse Arena running on http://localhost:${PORT}`));
