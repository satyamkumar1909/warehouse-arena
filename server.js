// Battle Arena: Warehouse Wars - online multiplayer server
// Serves the game from ./public and runs the match over WebSocket at /ws.
// Empty slots are filled with bots, so the match always has MAX_PLAYERS.
// Player tracking: every session is stored (Postgres via DATABASE_URL, or memory) and shown at /admin.

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const A = require('./public/shared.js');
const { createStore, clampInt, cleanText } = require('./db.js');

const PORT = process.env.PORT || 3000;
const TICK_HZ = 30;      // simulation rate
const SNAP_HZ = 20;      // network update rate
const PUBLIC = path.join(__dirname, 'public');
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.glb': 'model/gltf-binary', '.mp4': 'video/mp4', '.jpg': 'image/jpeg' };

let store = null;
const live = new Map(); // player id -> { sid, pid, name, device, started, kills, deaths, headshots }

// ---------- Helpers ----------
function json(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); }
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > limit) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
function adminOk(req) {
  if (!ADMIN_PASSWORD) return false;
  const given = Buffer.from(String(req.headers['x-admin-key'] || ''));
  const want = Buffer.from(ADMIN_PASSWORD);
  return given.length === want.length && crypto.timingSafeEqual(given, want);
}
const cleanPid = v => /^[a-z0-9-]{8,40}$/i.test(String(v || '')) ? String(v) : null;
const cleanDevice = v => cleanText(v, 24) || 'Unknown';
const reportLimit = new Map(); // pid -> last report time
const createLimit = new Map(); // ip -> [times] for new player IDs
const clientIp = req => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };
function cjson(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...CORS }); res.end(JSON.stringify(obj)); }
const acctPid = id => 'id' + id; // player tracking uses the player ID

// ---------- Game version (for the "Checking for update" screen) ----------
// The version is a hash of every file in ./public, so any change on GitHub gives a new version.
// "files" are what the update screen downloads into the phone's cache (the page itself is always fetched fresh).
const NO_PRELOAD = new Set(['index.html', 'sw.js', 'soldier.glb']);
function buildVersion() {
  const hash = crypto.createHash('sha1'), files = [];
  for (const name of fs.readdirSync(PUBLIC).sort()) {
    const full = path.join(PUBLIC, name);
    if (!fs.statSync(full).isFile()) continue;
    const data = fs.readFileSync(full);
    hash.update(name).update(data);
    if (!NO_PRELOAD.has(name)) files.push({ name, size: data.length, hash: crypto.createHash('sha1').update(data).digest('hex').slice(0, 12) });
  }
  return { version: hash.digest('hex').slice(0, 10), files };
}
const VERSION = buildVersion();
console.log('Game version', VERSION.version);

// ---------- HTTP: game files, admin page and API ----------
const server = http.createServer(async (req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  try {
    if (url === '/health') { res.writeHead(200); return res.end('ok'); }
    if (url === '/version.json') return json(res, 200, VERSION);
    // Android app link verification (removes the address bar in the PWABuilder APK).
    if (url === '/.well-known/assetlinks.json' && process.env.ASSETLINKS_JSON) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(process.env.ASSETLINKS_JSON);
    }
    // ---------- Player IDs (the app calls these from its own origin too, hence CORS) ----------
    if ((url.startsWith('/api/account/') || url === '/api/report') && req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
    if (url.startsWith('/api/account/') && req.method === 'POST') {
      if (!store) return cjson(res, 503, { error: 'Server is starting, try again' });
      const m = JSON.parse(await readBody(req, 2048) || '{}');
      if (url === '/api/account/create') {
        const ip = clientIp(req), nowMs = Date.now();
        const recent = (createLimit.get(ip) || []).filter(t => nowMs - t < 3600e3);
        if (recent.length >= 5) return cjson(res, 429, { error: 'Too many new IDs from this network, try later' });
        recent.push(nowMs); createLimit.set(ip, recent);
        const r = await store.accounts.createAccount(m.name, cleanDevice(m.device));
        console.log('New player ID', r.profile.id, r.profile.name);
        return cjson(res, 200, r);
      }
      if (url === '/api/account/me') {
        const p = await store.accounts.me(m.id, m.token);
        return p ? cjson(res, 200, { profile: p }) : cjson(res, 401, { error: 'auth' });
      }
      if (url === '/api/account/rename') {
        const r = await store.accounts.rename(m.id, m.token, m.name);
        if (r.error === 'auth') return cjson(res, 401, r);
        return cjson(res, r.error ? 400 : 200, r);
      }
      return cjson(res, 404, { error: 'Not found' });
    }
    // A finished "Play vs Bots" session, sent by the game
    if (url === '/api/report' && req.method === 'POST') {
      const m = JSON.parse(await readBody(req, 2048));
      const acct = m.acct && store ? await store.accounts.auth(m.acct.id, m.acct.token) : null;
      const pid = acct ? acctPid(acct.id) : cleanPid(m.pid);
      if (!pid || !store) return json(res, 400, { ok: false });
      const nowMs = Date.now();
      if (nowMs - (reportLimit.get(pid) || 0) < 20000) return json(res, 429, { ok: false });
      reportLimit.set(pid, nowMs);
      const seconds = clampInt(m.seconds, 0, 6 * 3600);
      if (seconds < 5) return cjson(res, 200, { ok: true });
      // A vs-bots report comes from the phone, so keep it believable: at most one kill every 4 seconds
      const kills = Math.min(clampInt(m.kills, 0, 5000), Math.floor(seconds / 4));
      const rec = { pid, name: acct ? acct.name : (cleanText(m.name, 14) || 'Player'), device: cleanDevice(m.device), mode: 'bots',
        started: new Date(nowMs - seconds * 1000), ended: new Date(nowMs), seconds,
        kills, deaths: clampInt(m.deaths, 0, 5000), headshots: Math.min(clampInt(m.headshots, 0, 5000), kills) };
      await store.report(rec);
      const xp = acct ? await store.accounts.addSession(acct.id, rec) : null;
      return cjson(res, 200, { ok: true, xp });
    }
    // Admin
    if (url === '/admin' || url === '/admin/') {
      return fs.readFile(path.join(__dirname, 'admin.html'), (err, data) => {
        if (err) { res.writeHead(404); return res.end('Not found'); }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }); res.end(data);
      });
    }
    if (url === '/api/admin/stats') {
      if (!ADMIN_PASSWORD) return json(res, 503, { error: 'ADMIN_PASSWORD is not set on the server' });
      if (!adminOk(req)) return json(res, 401, { error: 'Wrong password' });
      const st = store ? await store.stats() : {};
      const nowMs = Date.now();
      st.online = [...live.values()].map(s => ({ name: s.name, pid: s.pid, device: s.device, seconds: Math.round((nowMs - s.started) / 1000), kills: s.kills, deaths: s.deaths }));
      st.storage = store ? store.kind : 'starting';
      st.accounts = store ? await store.accountList() : { total: 0, list: [] };
      st.serverTime = new Date().toISOString();
      return json(res, 200, st);
    }
    // Game files
    const file = path.join(PUBLIC, url === '/' ? 'index.html' : url);
    if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); return res.end('Not found'); }
      const headers = { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'Accept-Ranges': 'bytes' };
      // Byte ranges, so video plays everywhere
      const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
      if (m && (m[1] || m[2])) {
        let start = m[1] ? +m[1] : Math.max(0, data.length - +m[2]);
        let end = m[1] && m[2] ? Math.min(+m[2], data.length - 1) : data.length - 1;
        if (start > end || start >= data.length) { res.writeHead(416, { 'Content-Range': `bytes */${data.length}` }); return res.end(); }
        res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${data.length}`, 'Content-Length': end - start + 1 });
        return res.end(data.subarray(start, end + 1));
      }
      res.writeHead(200, headers);
      res.end(data);
    });
  } catch (e) {
    console.error('HTTP error:', e.message);
    if (!res.headersSent) json(res, 500, { error: 'Server error' });
  }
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

async function sessionStart(id, pid, name, device, accountId) {
  const s = { sid: null, pid, name, device, accountId, started: Date.now(), kills: 0, deaths: 0, headshots: 0 };
  live.set(id, s);
  try { if (store) s.sid = await store.start({ pid, name, device, mode: 'online', started: new Date(s.started) }); }
  catch (e) { console.error('Tracking start failed:', e.message); }
}
async function sessionEnd(id) {
  const s = live.get(id); if (!s) return;
  live.delete(id);
  const ended = Date.now();
  const rec = { pid: s.pid, name: s.name, device: s.device, mode: 'online', started: new Date(s.started), ended: new Date(ended),
    seconds: Math.round((ended - s.started) / 1000), kills: s.kills, deaths: s.deaths, headshots: s.headshots };
  try { if (store) { if (s.sid != null) await store.end(s.sid, rec); else await store.report(rec); } }
  catch (e) { console.error('Tracking end failed:', e.message); }
  try { if (store && s.accountId) await store.accounts.addSession(s.accountId, rec); }
  catch (e) { console.error('XP update failed:', e.message); }
}

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });

wss.on('connection', ws => {
  let id = null, joining = false;
  ws.on('message', raw => {
    let m;
    try { m = JSON.parse(raw); } catch (e) { return; }
    if (m.t === 'join' && !id && !joining) {
      if (humans() >= A.C.MAX_PLAYERS) { ws.send(JSON.stringify({ t: 'full' })); return ws.close(); }
      joining = true;
      // With a player ID the name comes from the server (so nobody can play under another ID's name)
      const acctP = m.acct && store ? store.accounts.auth(m.acct.id, m.acct.token).catch(() => null) : Promise.resolve(null);
      acctP.then(acct => {
        if (ws.readyState !== 1) return;
        if (humans() >= A.C.MAX_PLAYERS) { ws.send(JSON.stringify({ t: 'full' })); return ws.close(); }
        id = 'p' + (nextId++);
        clients.set(ws, id);
        const name = acct ? acct.name : (String(m.name || 'Player').replace(/[<>&"']/g, '').trim().slice(0, 14) || 'Player');
        world.addPlayer(id, name, false, m.skin);
        balanceBots();
        sessionStart(id, acct ? acctPid(acct.id) : (cleanPid(m.pid) || 'anon-' + crypto.randomBytes(6).toString('hex')), name, cleanDevice(m.device), acct ? String(acct.id) : null);
        ws.send(JSON.stringify({ t: 'welcome', id }));
        ws.send(JSON.stringify(world.snapshot()));
        console.log(`${name}${acct ? ' #' + acct.id : ''} joined (${humans()} online)`);
      });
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
      sessionEnd(id);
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
  for (const e of ev) { // count kills / deaths / headshots for tracked humans
    if (e.t !== 'kill') continue;
    const k = live.get(e.k), v = live.get(e.v);
    if (k) { k.kills++; if (e.head) k.headshots++; }
    if (v) v.deaths++;
  }
  if (ev.length) broadcast({ t: 'ev', e: ev });
  snapAcc += dt;
  if (snapAcc >= 1 / SNAP_HZ) { snapAcc = 0; broadcast(world.snapshot()); }
}, 1000 / TICK_HZ);

// Save open sessions when Render stops or restarts the server
async function shutdown() {
  await Promise.all([...live.keys()].map(sessionEnd));
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

createStore().then(s => { store = s; });
server.listen(PORT, () => console.log(`Battle Arena: Warehouse Wars running on http://localhost:${PORT}`));
