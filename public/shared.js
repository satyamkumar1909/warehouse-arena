// Shared game logic for Warehouse Arena.
// Used by the Node.js server (online mode) and by the browser (vs-bots mode).
(function (root) {
  'use strict';

  // ---------- Game constants ----------
  const C = {
    HALF: 32,            // arena is 64m x 64m
    R: 0.42,             // player radius
    EYE: 1.6,            // eye height
    EYE_CROUCH: 1.15,    // eye height when crouching
    SPEED: 6.2,          // walk speed m/s
    JUMP: 7,             // jump velocity
    GRAV: 20,
    STEP: 0.55,          // max step-up height without jumping
    HP: 100,
    DMG_BODY: 25, DMG_HEAD: 50, DMG_LEGS: 18,
    FIRE_MS: 115,
    MAG: 30,
    RELOAD_MS: 1700,
    RESPAWN_MS: 3000,
    KILL_LIMIT: 25,
    MATCH_MS: 6 * 60 * 1000,
    END_PAUSE_MS: 9000,
    MAX_PLAYERS: 8,
    RANGE: 120
  };

  // ---------- Map: boxes {x, z, w (x size), d (z size), h, k (kind)} ----------
  const B = (x, z, w, d, h, k) => ({ x, z, w, d, h, k });
  const MAP = [
    // Outer walls
    B(0, -32.5, 66, 1, 6, 'wall'), B(0, 32.5, 66, 1, 6, 'wall'),
    B(-32.5, 0, 1, 66, 6, 'wall'), B(32.5, 0, 1, 66, 6, 'wall'),

    // Central warehouse shed (door gaps on all four sides)
    B(-7, -8, 10, 0.6, 7, 'shed'), B(7, -8, 10, 0.6, 7, 'shed'),
    B(-7, 8, 10, 0.6, 7, 'shed'), B(7, 8, 10, 0.6, 7, 'shed'),
    B(-12, -5, 0.6, 6.6, 7, 'shed'), B(-12, 5, 0.6, 6.6, 7, 'shed'),
    B(12, -5, 0.6, 6.6, 7, 'shed'), B(12, 5, 0.6, 6.6, 7, 'shed'),

    // Inside the shed
    B(-7.5, -3.5, 2, 2, 2, 'crate'), B(-7.5, 3.5, 2, 2, 1, 'crate'),
    B(7, -3.5, 3, 2, 2, 'crate'), B(7.5, 3.5, 2, 2, 1, 'crate'),
    B(0, 0, 4, 4, 1, 'crate'), B(0, 0, 1.6, 1.6, 2.2, 'crate'),
    B(-4.5, -5.8, 5, 1, 3, 'rack'), B(4.5, 5.8, 5, 1, 3, 'rack'),

    // North yard
    B(-20, -20, 6, 2.5, 5.2, 'cont1'), B(-20, -16.5, 6, 2.5, 2.6, 'cont2'),
    B(20, -22, 2.5, 6, 2.6, 'cont3'), B(23.5, -22, 2.5, 6, 5.2, 'cont1'),
    B(0, -22, 6, 2.5, 2.6, 'cont2'),
    B(-8, -26, 2, 2, 1, 'crate'), B(10, -14, 1.6, 1.6, 1.6, 'crate'), B(-26, -6, 2, 2, 1, 'crate'),

    // South yard (mirrored)
    B(20, 20, 6, 2.5, 5.2, 'cont3'), B(20, 16.5, 6, 2.5, 2.6, 'cont1'),
    B(-20, 22, 2.5, 6, 2.6, 'cont2'), B(-23.5, 22, 2.5, 6, 5.2, 'cont3'),
    B(0, 22, 6, 2.5, 2.6, 'cont1'),
    B(8, 26, 2, 2, 1, 'crate'), B(-10, 14, 1.6, 1.6, 1.6, 'crate'), B(26, 6, 2, 2, 1, 'crate'),

    // Side cover
    B(-24, 0, 2.5, 6, 2.6, 'cont1'), B(24, 0, 2.5, 6, 2.6, 'cont2'),
    B(-17, -9, 2, 2, 1, 'crate'), B(17, 9, 2, 2, 1, 'crate'),
    B(-28.5, -28.5, 3, 3, 2, 'crate'), B(28.5, 28.5, 3, 3, 2, 'crate'),
    B(28.5, -28.5, 3, 3, 1, 'crate'), B(-28.5, 28.5, 3, 3, 1, 'crate'),
    B(-14, 26, 1.2, 4, 1.2, 'barrier'), B(14, -26, 1.2, 4, 1.2, 'barrier'),
    B(-27, 14, 4, 1.2, 1.2, 'barrier'), B(27, -14, 4, 1.2, 1.2, 'barrier')
  ];

  // Bot difficulty presets
  const DIFFICULTY = {
    easy:   { spread: 0.22, reactMin: 750, reactRand: 650, fireMult: 2.6, dmgMult: 0.55, turn: 2.8, sight: 30 },
    normal: { spread: 0.15, reactMin: 520, reactRand: 520, fireMult: 2.1, dmgMult: 0.8,  turn: 3.6, sight: 34 },
    hard:   { spread: 0.09, reactMin: 300, reactRand: 350, fireMult: 1.6, dmgMult: 1.0,  turn: 5.0, sight: 40 }
  };

  const SPAWNS = [
    [-28, -12], [28, 12], [-28, 12], [28, -12], [-12, -28], [12, 28],
    [12, -28], [-12, 28], [-9, 0], [9, 0], [0, -29], [0, 29]
  ];

  // ---------- Geometry helpers ----------
  function overlapsBox(x, z, r, b) {
    return Math.abs(x - b.x) < b.w / 2 + r && Math.abs(z - b.z) < b.d / 2 + r;
  }

  function groundAt(x, z, y) {
    let g = 0;
    for (const b of MAP) {
      if (b.h <= y + C.STEP + 0.01 && b.h > g && overlapsBox(x, z, C.R * 0.6, b)) g = b.h;
    }
    return g;
  }

  function pushOut(p) {
    for (const b of MAP) {
      if (b.h <= p.y + C.STEP) continue; // can step onto it
      const minX = b.x - b.w / 2, maxX = b.x + b.w / 2, minZ = b.z - b.d / 2, maxZ = b.z + b.d / 2;
      const cx = Math.max(minX, Math.min(p.x, maxX)), cz = Math.max(minZ, Math.min(p.z, maxZ));
      const dx = p.x - cx, dz = p.z - cz, d2 = dx * dx + dz * dz;
      if (d2 >= C.R * C.R) continue;
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2), push = C.R - d;
        p.x += dx / d * push; p.z += dz / d * push;
      } else {
        // Center inside the box: push out along the shortest axis
        const l = p.x - minX, r = maxX - p.x, t = p.z - minZ, bt = maxZ - p.z, m = Math.min(l, r, t, bt);
        if (m === l) p.x = minX - C.R; else if (m === r) p.x = maxX + C.R;
        else if (m === t) p.z = minZ - C.R; else p.z = maxZ + C.R;
      }
    }
    const lim = C.HALF - C.R - 0.05;
    p.x = Math.max(-lim, Math.min(lim, p.x)); p.z = Math.max(-lim, Math.min(lim, p.z));
  }

  // Move a character. inp = {f, s, jump, yaw, speed (multiplier: sprint >1, crouch/scope <1)}
  function move(p, inp, dt) {
    p.yaw = inp.yaw;
    const sy = Math.sin(p.yaw), cy = Math.cos(p.yaw);
    let vx = -sy * inp.f + cy * inp.s, vz = -cy * inp.f - sy * inp.s;
    const len = Math.hypot(vx, vz);
    if (len > 1) { vx /= len; vz /= len; }
    const sub = Math.max(1, Math.ceil(dt / 0.02)), h = dt / sub;
    for (let i = 0; i < sub; i++) {
      const sp = C.SPEED * (inp.speed || 1);
      p.x += vx * sp * h; pushOut(p);
      p.z += vz * sp * h; pushOut(p);
    }
    const g = groundAt(p.x, p.z, p.y);
    const onGround = p.y <= g + 0.001;
    if (inp.jump && onGround) p.vy = C.JUMP;
    p.vy -= C.GRAV * dt;
    p.y += p.vy * dt;
    if (p.y <= g) { p.y = g; p.vy = 0; }
    p.mv = Math.min(1, Math.hypot(vx, vz)) * ((inp.speed || 1) > 1.1 ? 1.3 : 1);
  }

  // ---------- Rays ----------
  function rayBox(o, d, b) {
    const mn = [b.x - b.w / 2, 0, b.z - b.d / 2], mx = [b.x + b.w / 2, b.h, b.z + b.d / 2];
    let t0 = 0, t1 = Infinity;
    for (let i = 0; i < 3; i++) {
      if (Math.abs(d[i]) < 1e-9) { if (o[i] < mn[i] || o[i] > mx[i]) return Infinity; continue; }
      let a = (mn[i] - o[i]) / d[i], c = (mx[i] - o[i]) / d[i];
      if (a > c) { const s = a; a = c; c = s; }
      t0 = Math.max(t0, a); t1 = Math.min(t1, c);
      if (t0 > t1) return Infinity;
    }
    return t0;
  }

  function rayWorld(o, d, maxT) {
    let t = maxT;
    if (d[1] < -1e-6) t = Math.min(t, -o[1] / d[1]);
    for (const b of MAP) { const tb = rayBox(o, d, b); if (tb < t) t = tb; }
    return t;
  }

  function raySphere(o, d, c, r) {
    const ox = o[0] - c[0], oy = o[1] - c[1], oz = o[2] - c[2];
    const b = ox * d[0] + oy * d[1] + oz * d[2], cc = ox * ox + oy * oy + oz * oz - r * r;
    const disc = b * b - cc;
    if (disc < 0) return Infinity;
    const t = -b - Math.sqrt(disc);
    return t >= 0 ? t : Infinity;
  }

  // Hit zones per player: head, body, legs
  function rayPlayers(o, d, players, excludeId, maxT) {
    let best = null;
    for (const id in players) {
      const p = players[id];
      if (id === excludeId || p.dead) continue;
      const zones = p.crouch
        ? [['head', [p.x, p.y + 1.17, p.z], 0.25], ['body', [p.x, p.y + 0.78, p.z], 0.42], ['legs', [p.x, p.y + 0.3, p.z], 0.33]]
        : [['head', [p.x, p.y + 1.62, p.z], 0.25], ['body', [p.x, p.y + 1.15, p.z], 0.42], ['legs', [p.x, p.y + 0.5, p.z], 0.36]];
      for (const [zone, c, r] of zones) {
        const t = raySphere(o, d, c, r);
        if (t < maxT && (!best || t < best.t)) best = { t, id, zone };
      }
    }
    return best;
  }

  const norm = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const dirFromAngles = (yaw, pitch) => [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
  const angDiff = (a, b) => { let d = (a - b) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };

  // ---------- Bot waypoints: free points on a grid ----------
  const WAYPOINTS = [];
  for (let x = -28; x <= 28; x += 4) for (let z = -28; z <= 28; z += 4) {
    if (!MAP.some(b => b.h > 0.6 && overlapsBox(x, z, 1.2, b))) WAYPOINTS.push([x, z]);
  }

  // Character look: "<hairStyle 0-3>-<hairColor 0-7>-<outfitColor 0-7>"
  const cleanSkin = sk => /^[0-3]-[0-7]-[0-7]$/.test(String(sk || '')) ? String(sk) : randomSkin();
  const randomSkin = () => `0-${Math.floor(Math.random() * 8)}-${Math.floor(Math.random() * 8)}`;

  const COLORS = ['#e8553f', '#3f8fe8', '#f2c230', '#46c26a', '#b25fe0', '#f08a2c', '#3cc7c2', '#e05fa8', '#9aa0a8', '#7c5c3c'];
  const BOT_NAMES = ['Rocky', 'Viper', 'Ghost', 'Shadow', 'Blaze', 'Tiger', 'Cobra', 'Rider', 'Storm', 'Falcon', 'Hunter', 'Joker'];

  // ---------- World simulation ----------
  class World {
    constructor(opts) {
      opts = opts || {};
      this.setDifficulty(opts.difficulty || 'normal');
      this.players = {};
      this.events = [];
      this.now = 0;
      this.phase = 'play';
      this.matchEnd = C.MATCH_MS;
      this.colorIdx = 0;
      this.botCount = 0;
    }

    setDifficulty(d) {
      this.difficulty = DIFFICULTY[d] ? d : 'normal';
      this.diff = DIFFICULTY[this.difficulty];
    }

    addPlayer(id, name, bot, skin) {
      const p = {
        id, name: String(name || 'Player').slice(0, 14), bot: !!bot, skin: cleanSkin(skin),
        x: 0, y: 0, z: 0, vy: 0, yaw: 0, pitch: 0, mv: 0,
        hp: C.HP, kills: 0, deaths: 0, dead: false, respawnAt: 0,
        ammo: C.MAG, reloadUntil: 0, lastShot: -1e9,
        color: COLORS[this.colorIdx++ % COLORS.length], ai: null
      };
      this.players[id] = p;
      this.spawn(p);
      return p;
    }

    addBot() {
      const id = 'b' + (++this.botCount);
      const name = BOT_NAMES[(this.botCount - 1) % BOT_NAMES.length] + '_bot';
      return this.addPlayer(id, name, true);
    }

    removePlayer(id) { delete this.players[id]; }

    spawn(p) {
      // Pick the spawn point farthest from living players
      let best = SPAWNS[0], bestD = -1;
      for (const s of SPAWNS) {
        let m = 1e9;
        for (const id in this.players) {
          const q = this.players[id];
          if (q === p || q.dead) continue;
          m = Math.min(m, Math.hypot(q.x - s[0], q.z - s[1]));
        }
        m += Math.random() * 6;
        if (m > bestD) { bestD = m; best = s; }
      }
      p.x = best[0]; p.z = best[1]; p.y = groundAt(p.x, p.z, 10); p.vy = 0;
      p.yaw = Math.atan2(p.x, p.z); // face the centre
      p.pitch = 0; p.crouch = false; p.hp = C.HP; p.dead = false; p.ammo = C.MAG; p.reloadUntil = 0;
      p.ai = null;
      this.events.push({ t: 'spawn', id: p.id, x: p.x, y: p.y, z: p.z, yaw: p.yaw });
    }

    // Human players report their own position (online: from the client)
    setState(id, s) {
      const p = this.players[id];
      if (!p || p.dead || this.phase !== 'play') return;
      const lim = C.HALF - C.R;
      const nx = Math.max(-lim, Math.min(lim, +s.x || 0)), nz = Math.max(-lim, Math.min(lim, +s.z || 0));
      // Ignore teleport-like jumps (basic anti-cheat)
      if (Math.hypot(nx - p.x, nz - p.z) > 4) return;
      p.x = nx; p.z = nz; p.y = Math.max(0, Math.min(8, +s.y || 0));
      p.yaw = +s.yaw || 0; p.pitch = Math.max(-1.4, Math.min(1.4, +s.pitch || 0)); p.mv = Math.min(1.3, +s.mv || 0); p.crouch = !!s.cr;
    }

    reload(id) {
      const p = this.players[id];
      if (p && !p.dead && p.ammo < C.MAG && this.now >= p.reloadUntil) p.reloadUntil = this.now + C.RELOAD_MS;
    }

    // claim = { tid, zone }: what the shooter saw under the crosshair (humans only)
    shoot(id, o, d, claim) {
      const p = this.players[id];
      if (!p || p.dead || this.phase !== 'play') return;
      if (this.now - p.lastShot < C.FIRE_MS * 0.8) return;
      if (this.now < p.reloadUntil) return;
      if (p.ammo <= 0) { this.reload(id); return; }
      p.lastShot = this.now;
      p.ammo--;
      if (p.ammo <= 0) this.reload(id);
      const eye = [p.x, p.y + (p.crouch ? C.EYE_CROUCH : C.EYE), p.z];
      if (!Array.isArray(o) || Math.hypot(o[0] - eye[0], o[1] - eye[1], o[2] - eye[2]) > 2) o = eye;
      d = norm(d);
      const tw = rayWorld(o, d, C.RANGE);
      let hit = rayPlayers(o, d, this.players, id, tw);
      // Favour the shooter: the target on their screen is slightly behind its server position,
      // so accept a claimed hit if the shot passes close to the target and no wall is in between.
      if (!hit && claim && !p.bot && claim.tid !== id && this.players[claim.tid] && !this.players[claim.tid].dead) {
        const t = this.players[claim.tid], c = [t.x, t.y + 1.15, t.z];
        const v = [c[0] - o[0], c[1] - o[1], c[2] - o[2]], sAlong = v[0] * d[0] + v[1] * d[1] + v[2] * d[2];
        if (sAlong > 0 && sAlong < tw + 0.3) {
          const off = Math.hypot(c[0] - (o[0] + d[0] * sAlong), c[1] - (o[1] + d[1] * sAlong), c[2] - (o[2] + d[2] * sAlong));
          if (off < 1.3) hit = { t: sAlong, id: claim.tid, zone: claim.zone === 'head' && off < 0.6 ? 'head' : claim.zone === 'legs' ? 'legs' : 'body' };
        }
      }
      const t = hit ? hit.t : tw;
      const e = [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t];
      this.events.push({ t: 'shot', f: id, o: o.map(v => +v.toFixed(2)), e: e.map(v => +v.toFixed(2)), h: hit ? 1 : 0 });
      if (hit) this.damage(this.players[hit.id], p, hit.zone);
    }

    damage(v, a, zone) {
      let dmg = zone === 'head' ? C.DMG_HEAD : zone === 'legs' ? C.DMG_LEGS : C.DMG_BODY;
      if (a.bot) dmg = Math.round(dmg * this.diff.dmgMult);
      v.hp -= dmg;
      this.events.push({ t: 'hit', v: v.id, a: a.id, dmg, head: zone === 'head' });
      if (v.ai) v.ai.hurtBy = a.id;
      if (v.hp <= 0) {
        v.hp = 0; v.dead = true; v.deaths++; v.respawnAt = this.now + C.RESPAWN_MS;
        a.kills++;
        this.events.push({ t: 'kill', k: a.id, v: v.id, head: zone === 'head' });
        if (a.kills >= C.KILL_LIMIT) this.endMatch();
      }
    }

    endMatch() {
      if (this.phase !== 'play') return;
      this.phase = 'end';
      this.resetAt = this.now + C.END_PAUSE_MS;
      const ranking = Object.values(this.players).sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
      this.events.push({ t: 'end', winner: ranking[0] ? ranking[0].id : null });
    }

    newMatch() {
      this.phase = 'play';
      this.matchEnd = this.now + C.MATCH_MS;
      for (const id in this.players) { const p = this.players[id]; p.kills = 0; p.deaths = 0; this.spawn(p); }
      this.events.push({ t: 'start' });
    }

    step(dt) {
      this.now += dt * 1000;
      if (this.phase === 'end') { if (this.now >= this.resetAt) this.newMatch(); return; }
      if (this.now >= this.matchEnd) { this.endMatch(); return; }
      for (const id in this.players) {
        const p = this.players[id];
        if (p.reloadUntil && this.now >= p.reloadUntil) { p.ammo = C.MAG; p.reloadUntil = 0; }
        if (p.dead) { if (this.now >= p.respawnAt) this.spawn(p); continue; }
        if (p.bot) this.botThink(p, dt);
      }
    }

    canSee(a, b) {
      const o = [a.x, a.y + (a.crouch ? C.EYE_CROUCH : C.EYE), a.z], t = [b.x, b.y + (b.crouch ? 0.8 : 1.2), b.z];
      const d = [t[0] - o[0], t[1] - o[1], t[2] - o[2]], dist = Math.hypot(d[0], d[1], d[2]);
      return rayWorld(o, norm(d), dist) >= dist - 0.3;
    }

    botThink(p, dt) {
      const now = this.now;
      const ai = p.ai || (p.ai = { wp: null, think: 0, target: null, react: 0, strafe: 1, strafeT: 0, checkT: now + 1000, lx: p.x, lz: p.z, jump: false });
      // Look for the nearest visible enemy a few times per second
      if (now >= ai.think) {
        ai.think = now + 250;
        let best = null, bestD = this.diff.sight;
        for (const id in this.players) {
          const q = this.players[id];
          if (q === p || q.dead) continue;
          const dd = Math.hypot(q.x - p.x, q.z - p.z);
          const pref = q.id === ai.hurtBy ? dd - 10 : dd;
          if (pref < bestD && this.canSee(p, q)) { bestD = pref; best = q; }
        }
        if (best && (!ai.target || ai.target !== best.id)) ai.react = now + this.diff.reactMin + Math.random() * this.diff.reactRand;
        ai.target = best ? best.id : null;
      }
      const tgt = ai.target && this.players[ai.target];
      const inp = { f: 0, s: 0, jump: false, yaw: p.yaw };

      if (tgt && !tgt.dead) {
        const dx = tgt.x - p.x, dz = tgt.z - p.z, dist = Math.hypot(dx, dz);
        const want = Math.atan2(-dx, -dz), diff = angDiff(want, p.yaw);
        const tr = this.diff.turn;
        inp.yaw = p.yaw + Math.max(-tr * dt, Math.min(tr * dt, diff));
        const wantPitch = Math.atan2((tgt.y + 1.2) - (p.y + C.EYE), dist);
        p.pitch += (wantPitch - p.pitch) * Math.min(1, dt * 6);
        if (now >= ai.strafeT) { ai.strafe = Math.random() < 0.5 ? -1 : 1; ai.strafeT = now + 600 + Math.random() * 900; }
        if (now >= (ai.crT || 0)) { ai.crouch = dist > 10 && Math.random() < 0.25; ai.crT = now + 1500 + Math.random() * 2500; }
        p.crouch = ai.crouch;
        inp.speed = p.crouch ? 0.5 : 1;
        inp.s = ai.strafe * 0.8;
        inp.f = dist > 16 ? 1 : dist < 6 ? -0.6 : 0;
        if (Math.random() < 0.004) inp.jump = true;
        if (now >= ai.react && Math.abs(diff) < 0.15 && now - p.lastShot > C.FIRE_MS * this.diff.fireMult) {
          const spread = this.diff.spread + (dist > 20 ? 0.04 : 0) + (p.mv > 0.5 ? 0.03 : 0);
          const o = [p.x, p.y + (p.crouch ? C.EYE_CROUCH : C.EYE), p.z];
          const aimAt = [tgt.x, tgt.y + (tgt.crouch ? 0.8 : 1.1), tgt.z];
          const d = norm([aimAt[0] - o[0] + (Math.random() - 0.5) * spread * dist, aimAt[1] - o[1] + (Math.random() - 0.5) * spread * dist, aimAt[2] - o[2] + (Math.random() - 0.5) * spread * dist]);
          this.shoot(p.id, o, d);
        }
      } else {
        // Patrol between waypoints
        p.crouch = false;
        if (!ai.wp || Math.hypot(ai.wp[0] - p.x, ai.wp[1] - p.z) < 1.5) ai.wp = WAYPOINTS[Math.floor(Math.random() * WAYPOINTS.length)];
        const want = Math.atan2(-(ai.wp[0] - p.x), -(ai.wp[1] - p.z));
        inp.yaw = p.yaw + Math.max(-5 * dt, Math.min(5 * dt, angDiff(want, p.yaw)));
        p.pitch *= 0.9;
        inp.f = Math.abs(angDiff(want, p.yaw)) < 0.8 ? 1 : 0.3;
        if (p.ammo < C.MAG) this.reload(p.id);
      }
      // Stuck check: if barely moved, jump and pick a new waypoint
      if (now >= ai.checkT) {
        if (Math.hypot(p.x - ai.lx, p.z - ai.lz) < 0.8 && (inp.f !== 0 || !tgt)) { ai.wp = null; inp.jump = true; ai.strafe *= -1; }
        ai.lx = p.x; ai.lz = p.z; ai.checkT = now + 1000;
      }
      move(p, inp, dt);
    }

    snapshot() {
      const ps = [];
      for (const id in this.players) {
        const p = this.players[id];
        ps.push([p.id, p.name, +p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2), +p.yaw.toFixed(3), +p.pitch.toFixed(3),
          p.hp, p.kills, p.deaths, p.dead ? 1 : 0, p.bot ? 1 : 0, p.color, p.ammo, p.reloadUntil ? 1 : 0, +(p.mv || 0).toFixed(2), p.skin, p.crouch ? 1 : 0]);
      }
      return { t: 'snap', p: ps, ph: this.phase, tl: Math.max(0, Math.round(((this.phase === 'end' ? this.resetAt : this.matchEnd) - this.now) / 1000)) };
    }

    takeEvents() { const e = this.events; this.events = []; return e; }
  }

  const API = { C, DIFFICULTY, cleanSkin, randomSkin, MAP, SPAWNS, WAYPOINTS, World, move, groundAt, rayWorld, rayPlayers, rayBox, norm, dirFromAngles, angDiff };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else root.Arena = API;
})(typeof self !== 'undefined' ? self : this);
