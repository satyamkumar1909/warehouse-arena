// Player tracking storage for Warehouse Arena.
// Uses Postgres (e.g. Supabase) when DATABASE_URL is set; otherwise keeps data in memory
// (lost when the server restarts, fine for local testing).

const TZ = process.env.TZ_NAME || 'Asia/Kolkata'; // days in the admin chart are counted in this time zone

function clampInt(v, lo, hi) { v = Math.round(Number(v) || 0); return Math.max(lo, Math.min(hi, v)); }
function cleanText(v, n) { return String(v || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n); }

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

  return {
    kind: 'postgres',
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
  return {
    kind: 'memory',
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

module.exports = { createStore, clampInt, cleanText };
