// Player tracking storage for Warehouse Arena.
// Uses Postgres (e.g. Supabase) when DATABASE_URL is set; otherwise keeps data in memory
// (lost when the server restarts, fine for local testing).

const TZ = process.env.TZ_NAME || 'Asia/Kolkata'; // days in the admin chart are counted in this time zone

function clampInt(v, lo, hi) { v = Math.round(Number(v) || 0); return Math.max(lo, Math.min(hi, v)); }
function cleanText(v, n) { return String(v || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n); }

// ---------------- Player IDs and levels ----------------
// Levels 1..100. Going from level L to L+1 needs 200 + 40*(L-1) XP (level 99 -> 100 needs 4120).
// Reaching level 100 takes 213,840 XP in total. With the daily limit below that is at least ~72 days.
const MAX_LEVEL = 100, DAILY_XP_CAP = 3000, RENAME_EVERY_MS = 24 * 3600 * 1000;
const xpToNext = L => 200 + 40 * (L - 1);
const totalXpFor = L => (L - 1) * 200 + 20 * (L - 1) * (L - 2); // XP needed to reach level L from 0
function levelInfo(xp) {
  let L = 1;
  while (L < MAX_LEVEL && xp >= totalXpFor(L + 1)) L++;
  const into = xp - totalXpFor(L), need = L < MAX_LEVEL ? xpToNext(L) : 0;
  return { level: L, levelXp: L < MAX_LEVEL ? into : need, levelNeed: need, maxLevel: MAX_LEVEL };
}
const dayKeyTZ = d => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
// XP for one play session. Online counts full; vs bots counts half.
function xpForSession(s) {
  const minutes = Math.min(s.seconds, 30 * 60) / 60;
  let xp = s.kills * 10 + s.headshots * 5 + Math.floor(minutes * 6);
  if (s.mode === 'bots') xp = Math.min(Math.floor(xp / 2), 300);
  return Math.max(0, Math.round(xp));
}
// Names: 3-14 letters, digits, space, _ - .
function cleanName(v) {
  const n = String(v || '').replace(/[^\p{L}\p{N} _.\-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 14);
  return n.length >= 3 ? n : null;
}
const crypto = require('crypto');
const hashToken = t => crypto.createHash('sha256').update(String(t)).digest('hex');
const newToken = () => crypto.randomBytes(24).toString('hex');
const newAccountId = () => 5000000000 + crypto.randomInt(0, 999999999);
function publicProfile(a, extra) {
  const now = Date.now(), today = dayKeyTZ(new Date());
  const changed = a.name_changed_at ? new Date(a.name_changed_at).getTime() : 0;
  return Object.assign({
    id: String(a.id), name: a.name, xp: Number(a.xp), ...levelInfo(Number(a.xp)),
    todayXp: a.xp_day === today ? Number(a.xp_today) : 0, dailyCap: DAILY_XP_CAP,
    canRenameAt: changed && now - changed < RENAME_EVERY_MS ? new Date(changed + RENAME_EVERY_MS).toISOString() : null,
    kills: Number(a.kills), deaths: Number(a.deaths), headshots: Number(a.headshots), playSeconds: Number(a.play_seconds),
    created: a.created_at
  }, extra || {});
}
// Shared account rules; `db` supplies load/save for one backend
function accountApi(db) {
  return {
    async createAccount(name, device) {
      const token = newToken();
      for (let i = 0; i < 5; i++) {
        const a = { id: newAccountId(), token_hash: hashToken(token), name: cleanName(name) || 'Player' + crypto.randomInt(1000, 9999),
          device: device || '', created_at: new Date(), last_seen: new Date(), name_changed_at: null, xp: 0, xp_day: '', xp_today: 0,
          kills: 0, deaths: 0, headshots: 0, play_seconds: 0 };
        if (await db.insert(a)) return { token, profile: publicProfile(a) };
      }
      throw new Error('could not create an ID');
    },
    async auth(id, token) {
      if (!/^\d{10}$/.test(String(id || '')) || typeof token !== 'string' || token.length < 20) return null;
      const a = await db.load(String(id));
      if (!a || a.token_hash.length !== 64) return null;
      const ok = crypto.timingSafeEqual(Buffer.from(a.token_hash), Buffer.from(hashToken(token)));
      return ok ? a : null;
    },
    async me(id, token) { const a = await this.auth(id, token); if (!a) return null; await db.touch(a.id); return publicProfile(a); },
    async rename(id, token, name) {
      const a = await this.auth(id, token); if (!a) return { error: 'auth' };
      const n = cleanName(name); if (!n) return { error: 'Name must be 3 to 14 letters or numbers' };
      if (n === a.name) return { profile: publicProfile(a) };
      const changed = a.name_changed_at ? new Date(a.name_changed_at).getTime() : 0;
      if (changed && Date.now() - changed < RENAME_EVERY_MS) return { error: 'You can change your name once a day', profile: publicProfile(a) };
      a.name = n; a.name_changed_at = new Date();
      await db.setName(a.id, n, a.name_changed_at);
      return { profile: publicProfile(a) };
    },
    // Add a finished session's stats and XP (respecting the daily limit) to an account
    async addSession(id, s) {
      return db.update(String(id), a => {
        const today = dayKeyTZ(new Date());
        if (a.xp_day !== today) { a.xp_day = today; a.xp_today = 0; }
        const before = levelInfo(Number(a.xp)).level;
        const earned = xpForSession(s);
        const room = Math.max(0, DAILY_XP_CAP - Number(a.xp_today));
        const maxXp = totalXpFor(MAX_LEVEL);
        const gained = Math.min(earned, room, Math.max(0, maxXp - Number(a.xp)));
        a.xp = Number(a.xp) + gained; a.xp_today = Number(a.xp_today) + gained;
        a.kills = Number(a.kills) + s.kills; a.deaths = Number(a.deaths) + s.deaths; a.headshots = Number(a.headshots) + s.headshots;
        a.play_seconds = Number(a.play_seconds) + s.seconds; a.last_seen = new Date();
        return { gained, earned, capped: gained < earned, levelBefore: before, levelAfter: levelInfo(a.xp).level };
      });
    }
  };
}

// ---------------- Postgres ----------------
async function createPg(url) {
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false }, max: 4 });
  await pool.query(`
    CREATE TABLE IF NOT EXISTS wa_players (
      pid TEXT PRIMARY KEY, name TEXT, device TEXT,
      first_seen TIMESTAMPTZ NOT NULL DEFAULT now(), last_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
      sessions INT NOT NULL DEFAULT 0, play_seconds INT NOT NULL DEFAULT 0,
      kills INT NOT NULL DEFAULT 0, deaths INT NOT NULL DEFAULT 0, headshots INT NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS wa_sessions (
      id BIGSERIAL PRIMARY KEY, pid TEXT NOT NULL, name TEXT, device TEXT, mode TEXT,
      started_at TIMESTAMPTZ NOT NULL, ended_at TIMESTAMPTZ, seconds INT,
      kills INT NOT NULL DEFAULT 0, deaths INT NOT NULL DEFAULT 0, headshots INT NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS wa_sessions_started ON wa_sessions (started_at DESC);
    CREATE INDEX IF NOT EXISTS wa_sessions_pid ON wa_sessions (pid);
    CREATE TABLE IF NOT EXISTS wa_accounts (
      id BIGINT PRIMARY KEY, token_hash TEXT NOT NULL, name TEXT NOT NULL, device TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(), last_seen TIMESTAMPTZ NOT NULL DEFAULT now(), name_changed_at TIMESTAMPTZ,
      xp BIGINT NOT NULL DEFAULT 0, xp_day TEXT NOT NULL DEFAULT '', xp_today INT NOT NULL DEFAULT 0,
      kills INT NOT NULL DEFAULT 0, deaths INT NOT NULL DEFAULT 0, headshots INT NOT NULL DEFAULT 0, play_seconds INT NOT NULL DEFAULT 0,
      google_sub TEXT UNIQUE
    );
  `);
  // Sessions left open by a server restart: close them at their start time (0 seconds)
  await pool.query(`UPDATE wa_sessions SET ended_at = started_at, seconds = 0 WHERE ended_at IS NULL`);

  async function addToPlayer(s) {
    await pool.query(`
      INSERT INTO wa_players (pid, name, device, first_seen, last_seen, sessions, play_seconds, kills, deaths, headshots)
      VALUES ($1, $2, $3, $4, $5, 1, $6, $7, $8, $9)
      ON CONFLICT (pid) DO UPDATE SET name = EXCLUDED.name, device = EXCLUDED.device, last_seen = EXCLUDED.last_seen,
        sessions = wa_players.sessions + 1, play_seconds = wa_players.play_seconds + EXCLUDED.play_seconds,
        kills = wa_players.kills + EXCLUDED.kills, deaths = wa_players.deaths + EXCLUDED.deaths, headshots = wa_players.headshots + EXCLUDED.headshots`,
      [s.pid, s.name, s.device, s.started, s.ended, s.seconds, s.kills, s.deaths, s.headshots]);
  }

  const accounts = accountApi({
    async insert(a) {
      const r = await pool.query(`INSERT INTO wa_accounts (id, token_hash, name, device, created_at, last_seen) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (id) DO NOTHING`,
        [a.id, a.token_hash, a.name, a.device, a.created_at, a.last_seen]);
      return r.rowCount === 1;
    },
    async load(id) { const r = await pool.query(`SELECT * FROM wa_accounts WHERE id = $1`, [id]); return r.rows[0] || null; },
    async touch(id) { await pool.query(`UPDATE wa_accounts SET last_seen = now() WHERE id = $1`, [id]); },
    async setName(id, name, at) { await pool.query(`UPDATE wa_accounts SET name = $2, name_changed_at = $3 WHERE id = $1`, [id, name, at]); },
    async update(id, fn) {
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        const r = await c.query(`SELECT * FROM wa_accounts WHERE id = $1 FOR UPDATE`, [id]);
        if (!r.rows[0]) { await c.query('ROLLBACK'); return null; }
        const a = r.rows[0], out = fn(a);
        await c.query(`UPDATE wa_accounts SET xp=$2, xp_day=$3, xp_today=$4, kills=$5, deaths=$6, headshots=$7, play_seconds=$8, last_seen=$9 WHERE id=$1`,
          [id, a.xp, a.xp_day, a.xp_today, a.kills, a.deaths, a.headshots, a.play_seconds, a.last_seen]);
        await c.query('COMMIT');
        return out;
      } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
    }
  });

  return {
    kind: 'postgres', accounts,
    async accountList() {
      const r = await pool.query(`SELECT id, name, xp, kills, deaths, play_seconds, created_at, last_seen FROM wa_accounts ORDER BY xp DESC, last_seen DESC LIMIT 50`);
      const n = await pool.query(`SELECT COUNT(*)::int AS n FROM wa_accounts`);
      return { total: n.rows[0].n, list: r.rows.map(a => ({ id: String(a.id), name: a.name, xp: Number(a.xp), level: levelInfo(Number(a.xp)).level, kills: a.kills, deaths: a.deaths, play_seconds: a.play_seconds, created_at: a.created_at, last_seen: a.last_seen })) };
    },
    async start(s) {
      const r = await pool.query(`INSERT INTO wa_sessions (pid, name, device, mode, started_at) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [s.pid, s.name, s.device, s.mode, s.started]);
      return r.rows[0].id;
    },
    async end(id, s) {
      await pool.query(`UPDATE wa_sessions SET ended_at = $2, seconds = $3, kills = $4, deaths = $5, headshots = $6, name = $7 WHERE id = $1`,
        [id, s.ended, s.seconds, s.kills, s.deaths, s.headshots, s.name]);
      await addToPlayer(s);
    },
    async report(s) { // a finished vs-bots session sent by the game
      await pool.query(`INSERT INTO wa_sessions (pid, name, device, mode, started_at, ended_at, seconds, kills, deaths, headshots) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [s.pid, s.name, s.device, s.mode, s.started, s.ended, s.seconds, s.kills, s.deaths, s.headshots]);
      await addToPlayer(s);
    },
    async stats() {
      const q = (sql, p) => pool.query(sql, p).then(r => r.rows);
      const range = iv => q(`SELECT COUNT(DISTINCT pid)::int AS players, COUNT(*)::int AS sessions, COALESCE(SUM(seconds),0)::int AS seconds, COALESCE(SUM(kills),0)::int AS kills
        FROM wa_sessions WHERE started_at >= ${iv}`).then(r => r[0]);
      const todayStart = `(date_trunc('day', now() AT TIME ZONE '${TZ}') AT TIME ZONE '${TZ}')`;
      const [today, week, month, all, newToday, daily, top, recent] = await Promise.all([
        range(todayStart), range(`now() - interval '7 days'`), range(`now() - interval '30 days'`),
        q(`SELECT COUNT(*)::int AS players, COALESCE(SUM(play_seconds),0)::int AS seconds, COALESCE(SUM(kills),0)::int AS kills, COALESCE(SUM(sessions),0)::int AS sessions FROM wa_players`).then(r => r[0]),
        q(`SELECT COUNT(*)::int AS n FROM wa_players WHERE first_seen >= ${todayStart}`).then(r => r[0].n),
        q(`SELECT to_char(date_trunc('day', started_at AT TIME ZONE '${TZ}'), 'YYYY-MM-DD') AS day, COUNT(DISTINCT pid)::int AS players, COALESCE(SUM(seconds),0)::int AS seconds
           FROM wa_sessions WHERE started_at >= now() - interval '14 days' GROUP BY 1 ORDER BY 1`),
        q(`SELECT pid, name, device, sessions, play_seconds, kills, deaths, headshots, first_seen, last_seen FROM wa_players ORDER BY play_seconds DESC LIMIT 25`),
        q(`SELECT pid, name, device, mode, started_at, ended_at, seconds, kills, deaths, headshots FROM wa_sessions ORDER BY started_at DESC LIMIT 60`)
      ]);
      all.newToday = newToday;
      return { today, week, month, all, daily, top, recent };
    }
  };
}

// ---------------- Memory (no database) ----------------
function createMemory() {
  const sessions = [], players = new Map();
  let nextId = 1;
  function addToPlayer(s) {
    const p = players.get(s.pid) || { pid: s.pid, first_seen: s.started, sessions: 0, play_seconds: 0, kills: 0, deaths: 0, headshots: 0 };
    Object.assign(p, { name: s.name, device: s.device, last_seen: s.ended });
    p.sessions++; p.play_seconds += s.seconds; p.kills += s.kills; p.deaths += s.deaths; p.headshots += s.headshots;
    players.set(s.pid, p);
  }
  const dayKey = d => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const accs = new Map();
  const accounts = accountApi({
    async insert(a) { if (accs.has(String(a.id))) return false; accs.set(String(a.id), a); return true; },
    async load(id) { return accs.get(String(id)) || null; },
    async touch(id) { const a = accs.get(String(id)); if (a) a.last_seen = new Date(); },
    async setName(id, name, at) { const a = accs.get(String(id)); if (a) { a.name = name; a.name_changed_at = at; } },
    async update(id, fn) { const a = accs.get(String(id)); return a ? fn(a) : null; }
  });
  return {
    kind: 'memory', accounts,
    async accountList() {
      const list = [...accs.values()].sort((a, b) => b.xp - a.xp).slice(0, 50).map(a => ({ id: String(a.id), name: a.name, xp: a.xp, level: levelInfo(a.xp).level, kills: a.kills, deaths: a.deaths, play_seconds: a.play_seconds, created_at: a.created_at, last_seen: a.last_seen }));
      return { total: accs.size, list };
    },
    async start(s) { const id = nextId++; sessions.push(Object.assign({ id, ended_at: null, seconds: null, kills: 0, deaths: 0, headshots: 0 }, { pid: s.pid, name: s.name, device: s.device, mode: s.mode, started_at: s.started })); return id; },
    async end(id, s) { const r = sessions.find(x => x.id === id); if (r) Object.assign(r, { ended_at: s.ended, seconds: s.seconds, kills: s.kills, deaths: s.deaths, headshots: s.headshots, name: s.name }); addToPlayer(s); },
    async report(s) { sessions.push({ id: nextId++, pid: s.pid, name: s.name, device: s.device, mode: s.mode, started_at: s.started, ended_at: s.ended, seconds: s.seconds, kills: s.kills, deaths: s.deaths, headshots: s.headshots }); addToPlayer(s); },
    async stats() {
      const now = Date.now(), today = dayKey(new Date());
      const range = from => { const rs = sessions.filter(r => from(r.started_at)); return { players: new Set(rs.map(r => r.pid)).size, sessions: rs.length, seconds: rs.reduce((a, r) => a + (r.seconds || 0), 0), kills: rs.reduce((a, r) => a + r.kills, 0) }; };
      const ps = [...players.values()];
      const daily = {};
      for (const r of sessions) { if (now - r.started_at > 14 * 864e5) continue; const k = dayKey(r.started_at); (daily[k] = daily[k] || { day: k, pids: new Set(), seconds: 0 }); daily[k].pids.add(r.pid); daily[k].seconds += r.seconds || 0; }
      return {
        today: range(d => dayKey(d) === today), week: range(d => now - d < 7 * 864e5), month: range(d => now - d < 30 * 864e5),
        all: { players: ps.length, seconds: ps.reduce((a, p) => a + p.play_seconds, 0), kills: ps.reduce((a, p) => a + p.kills, 0), sessions: ps.reduce((a, p) => a + p.sessions, 0), newToday: ps.filter(p => dayKey(p.first_seen) === today).length },
        daily: Object.values(daily).sort((a, b) => a.day < b.day ? -1 : 1).map(d => ({ day: d.day, players: d.pids.size, seconds: d.seconds })),
        top: ps.sort((a, b) => b.play_seconds - a.play_seconds).slice(0, 25),
        recent: sessions.slice().sort((a, b) => b.started_at - a.started_at).slice(0, 60)
      };
    }
  };
}

async function createStore() {
  const url = process.env.DATABASE_URL;
  if (url) {
    try { const s = await createPg(url); console.log('Tracking: connected to Postgres'); return s; }
    catch (e) { console.error('Tracking: could not connect to the database, using memory instead:', e.message); }
  } else console.log('Tracking: DATABASE_URL not set, keeping stats in memory');
  return createMemory();
}

module.exports = { createStore, clampInt, cleanText, levelInfo, xpForSession, MAX_LEVEL, DAILY_XP_CAP };
