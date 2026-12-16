// Sound and bullet effects for Warehouse Arena.
// All sounds are synthesised with Web Audio (no audio files) and placed in 3D,
// so a shot on your left is heard on your left. Visuals: moving tracers, bullet holes,
// sparks / wood chips / dust / blood particles, ejected shell casings and camera shake.
(function (root) {
  'use strict';
  const THREE = root.THREE;

  function createFx(opts) {
    const { scene, camera, A, volume } = opts;
    const tracersOn = opts.tracers || (() => false), shakeOn = opts.shake || (() => false);

    // ================= AUDIO =================
    let ac = null, master = null, noise = null;
    function audio() {
      if (!ac) {
        try {
          ac = new (root.AudioContext || root.webkitAudioContext)();
          master = ac.createGain(); master.connect(ac.destination);
          noise = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
          const d = noise.getChannelData(0);
          for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
        } catch (e) { ac = null; }
      }
      if (ac && ac.state === 'suspended') ac.resume();
      return ac;
    }
    const ok = () => ac && ac.state === 'running' && volume() > 0;

    // Output node: 3D panner at a world position, or plain (for your own gun / UI)
    function out(pos) {
      master.gain.value = volume() / 100;
      if (!pos) return master;
      const p = ac.createPanner();
      p.panningModel = 'equalpower'; p.distanceModel = 'inverse';
      p.refDistance = 4; p.maxDistance = 90; p.rolloffFactor = 1.3;
      if (p.positionX) { p.positionX.value = pos[0]; p.positionY.value = pos[1]; p.positionZ.value = pos[2]; } else p.setPosition(pos[0], pos[1], pos[2]);
      p.connect(master);
      return p;
    }
    function noiseHit(dest, t, { type = 'bandpass', f = 1000, q = 1, gain = 0.5, dur = 0.1, rate = 1, f2 = 0 }) {
      const s = ac.createBufferSource(); s.buffer = noise; s.playbackRate.value = rate;
      const fl = ac.createBiquadFilter(); fl.type = type; fl.frequency.setValueAtTime(f, t); fl.Q.value = q;
      if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t + dur);
      gain = Math.max(0.001, gain);
      const g = ac.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
      s.connect(fl); fl.connect(g); g.connect(dest);
      s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.05);
    }
    function tone(dest, t, { f = 440, f2 = 0, type = 'sine', gain = 0.3, dur = 0.15, attack = 0.003 }) {
      const o = ac.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t);
      if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
      gain = Math.max(0.001, gain);
      const g = ac.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + attack); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
      o.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + 0.05);
    }

    // Rifle shot: sharp crack + low thump + short warehouse echo
    function gunSound(pos, mine) {
      if (!ok()) return;
      const t = ac.currentTime, d = out(pos);
      const dist = pos ? Math.hypot(pos[0] - camera.position.x, pos[2] - camera.position.z) : 0;
      const far = Math.min(1, dist / 50);
      noiseHit(d, t, { type: 'bandpass', f: 2600 - far * 1600, q: 0.8, gain: mine ? 0.9 : 1.2, dur: 0.16 + far * 0.2 });
      noiseHit(d, t, { type: 'lowpass', f: 700, q: 0.7, gain: mine ? 0.7 : 0.9, dur: 0.28 + far * 0.3 });
      tone(d, t, { f: 160, f2: 42, gain: mine ? 0.8 : 0.6 * (1 - far), dur: 0.16 });
      noiseHit(d, t + 0.09, { type: 'lowpass', f: 900, gain: 0.12, dur: 0.35 }); // echo tail
    }
    function reloadSound() {
      if (!ok()) return;
      const t = ac.currentTime, d = out();
      noiseHit(d, t + 0.15, { type: 'highpass', f: 2500, gain: 0.35, dur: 0.05 }); tone(d, t + 0.15, { f: 320, f2: 180, gain: 0.25, dur: 0.06 });    // mag out
      noiseHit(d, t + 0.85, { type: 'highpass', f: 2000, gain: 0.4, dur: 0.06 }); tone(d, t + 0.85, { f: 260, f2: 140, gain: 0.3, dur: 0.07 });     // mag in
      noiseHit(d, t + 1.3, { type: 'highpass', f: 3000, gain: 0.35, dur: 0.04 }); noiseHit(d, t + 1.42, { type: 'highpass', f: 2600, gain: 0.4, dur: 0.05 }); // charge
    }
    let lastEmpty = 0;
    function emptyClick() {
      if (!ok() || ac.currentTime - lastEmpty < 0.3) return;
      lastEmpty = ac.currentTime;
      noiseHit(out(), ac.currentTime, { type: 'highpass', f: 3500, gain: 0.35, dur: 0.04 });
    }
    function footstep(pos, mine) {
      if (!ok()) return;
      if (!mine && Math.hypot(pos[0] - camera.position.x, pos[2] - camera.position.z) > 28) return;
      const t = ac.currentTime, d = out(mine ? null : pos);
      noiseHit(d, t, { type: 'lowpass', f: 380 + Math.random() * 120, gain: mine ? 0.22 : 0.45, dur: 0.09, rate: 0.8 + Math.random() * 0.4 });
      noiseHit(d, t + 0.01, { type: 'bandpass', f: 2200, q: 2, gain: 0.04, dur: 0.04 });
    }
    function whizz(pos) {
      if (!ok()) return;
      noiseHit(out(pos), ac.currentTime, { type: 'bandpass', f: 4200, f2: 900, q: 5, gain: 0.7, dur: 0.2 });
    }
    function impactSound(pos, kind) {
      if (!ok()) return;
      if (Math.hypot(pos[0] - camera.position.x, pos[2] - camera.position.z) > 35) return;
      const t = ac.currentTime, d = out(pos);
      if (kind === 'metal') { tone(d, t, { f: 1800 + Math.random() * 900, gain: 0.08, dur: 0.18, type: 'triangle' }); noiseHit(d, t, { type: 'highpass', f: 3000, gain: 0.12, dur: 0.05 }); }
      else if (kind === 'wood') noiseHit(d, t, { type: 'bandpass', f: 700, q: 2, gain: 0.25, dur: 0.07 });
      else noiseHit(d, t, { type: 'bandpass', f: 1400, q: 1, gain: 0.15, dur: 0.06 });
    }
    function hitConfirm(head) {
      if (!ok()) return;
      const t = ac.currentTime, d = out();
      noiseHit(d, t, { type: 'bandpass', f: 1100, q: 1.5, gain: 0.3, dur: 0.07 });
      if (head) { tone(d, t, { f: 2100, gain: 0.18, dur: 0.3 }); tone(d, t, { f: 3150, gain: 0.08, dur: 0.25 }); }
      else tone(d, t, { f: 1200, gain: 0.07, dur: 0.05, type: 'square' });
    }
    function killConfirm() {
      if (!ok()) return;
      const t = ac.currentTime, d = out();
      tone(d, t + 0.05, { f: 660, gain: 0.15, dur: 0.12, type: 'triangle' });
      tone(d, t + 0.15, { f: 990, gain: 0.15, dur: 0.18, type: 'triangle' });
    }
    function hurt() {
      if (!ok()) return;
      const t = ac.currentTime, d = out();
      tone(d, t, { f: 110, f2: 50, gain: 0.6, dur: 0.14 });
      noiseHit(d, t, { type: 'lowpass', f: 500, gain: 0.3, dur: 0.1 });
    }
    function casingTink(pos) {
      if (!ok()) return;
      tone(out(pos), ac.currentTime, { f: 3800 + Math.random() * 1200, gain: 0.04, dur: 0.12, type: 'triangle' });
    }
    // The listener follows the camera
    function updateListener() {
      if (!ac) return;
      const L = ac.listener, p = camera.position, f = new THREE.Vector3(); camera.getWorldDirection(f);
      if (L.positionX) {
        L.positionX.value = p.x; L.positionY.value = p.y; L.positionZ.value = p.z;
        L.forwardX.value = f.x; L.forwardY.value = f.y; L.forwardZ.value = f.z; L.upX.value = 0; L.upY.value = 1; L.upZ.value = 0;
      } else { L.setPosition(p.x, p.y, p.z); L.setOrientation(f.x, f.y, f.z, 0, 1, 0); }
    }

    // ================= VISUALS =================
    // Surface at an impact point: normal and material
    function surfaceAt(p) {
      if (p[1] < 0.03) return { n: [0, 1, 0], kind: 'floor' };
      let best = null, bd = 0.06;
      for (const b of A.MAP) {
        const mn = [b.x - b.w / 2, 0, b.z - b.d / 2], mx = [b.x + b.w / 2, b.h, b.z + b.d / 2];
        if (p[0] < mn[0] - bd || p[0] > mx[0] + bd || p[1] < -bd || p[1] > mx[1] + bd || p[2] < mn[2] - bd || p[2] > mx[2] + bd) continue;
        const faces = [[Math.abs(p[0] - mn[0]), [-1, 0, 0]], [Math.abs(p[0] - mx[0]), [1, 0, 0]], [Math.abs(p[1] - mx[1]), [0, 1, 0]], [Math.abs(p[2] - mn[2]), [0, 0, -1]], [Math.abs(p[2] - mx[2]), [0, 0, 1]]];
        faces.sort((a, c) => a[0] - c[0]);
        if (!best || faces[0][0] < best.dist) best = { dist: faces[0][0], n: faces[0][1], k: b.k };
      }
      if (!best) return null;
      const kind = /^cont|shed|rack/.test(best.k) ? 'metal' : best.k === 'crate' ? 'wood' : 'concrete';
      return { n: best.n, kind };
    }

    // Particles (one pooled point cloud)
    const N = 360, pPos = new Float32Array(N * 3), pCol = new Float32Array(N * 3), parts = [];
    for (let i = 0; i < N; i++) { parts.push({ life: 0, v: [0, 0, 0] }); pPos[i * 3 + 1] = -100; }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
    pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
    const pts = new THREE.Points(pGeo, new THREE.PointsMaterial({ size: 0.07, vertexColors: true, sizeAttenuation: true }));
    pts.frustumCulled = false; scene.add(pts);
    let pNext = 0;
    const COLORS = { metal: ['#ffe9a8', '#ffb347'], wood: ['#8a5a2b', '#c08a4a'], concrete: ['#b9b4aa', '#8d8880'], floor: ['#a9a49a', '#7d786f'], blood: ['#b3121f', '#7a0b14'] };
    const tmpC = new THREE.Color();
    function burst(p, n, kind, count, speed) {
      const cols = COLORS[kind] || COLORS.concrete;
      for (let i = 0; i < count; i++) {
        const k = pNext; pNext = (pNext + 1) % N;
        const q = parts[k];
        q.life = 0.25 + Math.random() * 0.35;
        const r = () => (Math.random() - 0.5) * 2;
        q.v = [n[0] * speed + r() * speed * 0.6, n[1] * speed + r() * speed * 0.6 + (kind === 'blood' ? 0.5 : 1), n[2] * speed + r() * speed * 0.6];
        q.g = kind === 'metal' ? 4 : 9.8;
        pPos[k * 3] = p[0] + n[0] * 0.03; pPos[k * 3 + 1] = p[1] + n[1] * 0.03; pPos[k * 3 + 2] = p[2] + n[2] * 0.03;
        tmpC.set(cols[i % 2]); tmpC.toArray(pCol, k * 3);
      }
      pGeo.attributes.color.needsUpdate = true;
    }

    // Bullet holes (pooled)
    const holeMat = new THREE.MeshBasicMaterial({ color: '#141414', transparent: true, opacity: 0.85, polygonOffset: true, polygonOffsetFactor: -2, depthWrite: false });
    const holeGeo = new THREE.CircleGeometry(0.045, 8);
    const holes = []; let holeNext = 0;
    for (let i = 0; i < 60; i++) { const h = new THREE.Mesh(holeGeo, holeMat); h.visible = false; scene.add(h); holes.push(h); }
    function hole(p, n) {
      const h = holes[holeNext]; holeNext = (holeNext + 1) % holes.length;
      h.position.set(p[0] + n[0] * 0.012, p[1] + n[1] * 0.012, p[2] + n[2] * 0.012);
      h.lookAt(p[0] + n[0], p[1] + n[1], p[2] + n[2]);
      h.scale.setScalar(0.8 + Math.random() * 0.5);
      h.visible = true;
    }

    // Moving tracers
    const tracerMat = new THREE.LineBasicMaterial({ color: '#ffe7a0', transparent: true, opacity: 0.85 });
    const tracers = [];
    function tracer(o, e) {
      if (!tracersOn()) return;
      const len = Math.hypot(e[0] - o[0], e[1] - o[1], e[2] - o[2]);
      if (len < 0.5) return;
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
      const line = new THREE.Line(geo, tracerMat); line.frustumCulled = false; scene.add(line);
      tracers.push({ line, o, d: [(e[0] - o[0]) / len, (e[1] - o[1]) / len, (e[2] - o[2]) / len], len, dist: 0 });
    }

    // Shell casings (yours only)
    const shellGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.05, 6);
    const shellMat = new THREE.MeshLambertMaterial({ color: '#c9a640' });
    const shells = [];
    for (let i = 0; i < 16; i++) { const m = new THREE.Mesh(shellGeo, shellMat); m.visible = false; scene.add(m); shells.push({ m, life: 0, v: new THREE.Vector3(), bounced: false }); }
    let shellNext = 0;
    function ejectShell(pos, right) {
      const s = shells[shellNext]; shellNext = (shellNext + 1) % shells.length;
      s.m.position.set(pos[0], pos[1], pos[2]); s.m.visible = true; s.life = 1.6; s.bounced = false;
      s.v.set(right[0] * 2.2 + (Math.random() - 0.5) * 0.6, 1.8 + Math.random(), right[2] * 2.2 + (Math.random() - 0.5) * 0.6);
      s.m.rotation.set(Math.random() * 3, Math.random() * 3, 0);
    }

    // Camera shake
    let shakeAmt = 0;
    function shake(a) { if (shakeOn()) shakeAmt = Math.min(0.12, shakeAmt + a); }
    function shakeOffset() { return shakeAmt > 0.001 ? [(Math.random() - 0.5) * shakeAmt, (Math.random() - 0.5) * shakeAmt] : [0, 0]; }

    // A shot happened: tracer, impact effects and sounds.
    // from: muzzle position, to: end point, hitPlayer: hit a person, mine: your own shot, origin: shooter's eye
    function shot(from, to, hitPlayer, mine, origin, myEye) {
      tracer(from, to);
      gunSound(mine ? null : (origin || from), mine);
      if (mine) shake(0.015);
      if (hitPlayer) {
        const d = [to[0] - from[0], to[1] - from[1], to[2] - from[2]], l = Math.hypot(d[0], d[1], d[2]) || 1;
        burst(to, [-d[0] / l, -d[1] / l, -d[2] / l], 'blood', 10, 1.2);
      } else {
        const s = surfaceAt(to);
        if (s) {
          hole(to, s.n);
          burst(to, s.n, s.kind, s.kind === 'metal' ? 9 : 7, s.kind === 'metal' ? 3 : 1.6);
          impactSound(to, s.kind);
        }
      }
      // A bullet that flew close past your head
      if (!mine && myEye && !hitPlayer) {
        const o = origin || from, d = [to[0] - o[0], to[1] - o[1], to[2] - o[2]], l = Math.hypot(d[0], d[1], d[2]) || 1;
        const u = [d[0] / l, d[1] / l, d[2] / l], v = [myEye[0] - o[0], myEye[1] - o[1], myEye[2] - o[2]];
        const s = Math.max(0, Math.min(l, v[0] * u[0] + v[1] * u[1] + v[2] * u[2]));
        const c = [o[0] + u[0] * s, o[1] + u[1] * s, o[2] + u[2] * s];
        if (s > 2 && Math.hypot(c[0] - myEye[0], c[1] - myEye[1], c[2] - myEye[2]) < 1.6) whizz(c);
      }
    }

    function update(dt) {
      updateListener();
      // tracers travel at 320 m/s with a 4 m streak
      for (let i = tracers.length - 1; i >= 0; i--) {
        const t = tracers[i]; t.dist += dt * 320;
        const head = Math.min(t.len, t.dist), tail = Math.max(0, head - 4);
        const a = t.line.geometry.attributes.position.array;
        for (let k = 0; k < 3; k++) { a[k] = t.o[k] + t.d[k] * tail; a[3 + k] = t.o[k] + t.d[k] * head; }
        t.line.geometry.attributes.position.needsUpdate = true;
        if (tail >= t.len - 0.01) { scene.remove(t.line); t.line.geometry.dispose(); tracers.splice(i, 1); }
      }
      // particles
      let any = false;
      for (let i = 0; i < N; i++) {
        const q = parts[i]; if (q.life <= 0) continue;
        any = true; q.life -= dt;
        if (q.life <= 0) { pPos[i * 3 + 1] = -100; continue; }
        q.v[1] -= q.g * dt;
        pPos[i * 3] += q.v[0] * dt; pPos[i * 3 + 1] += q.v[1] * dt; pPos[i * 3 + 2] += q.v[2] * dt;
        if (pPos[i * 3 + 1] < 0.01) { pPos[i * 3 + 1] = 0.01; q.v[1] *= -0.3; q.v[0] *= 0.5; q.v[2] *= 0.5; }
      }
      if (any) pGeo.attributes.position.needsUpdate = true;
      // shells
      for (const s of shells) {
        if (s.life <= 0) continue;
        s.life -= dt; s.v.y -= 9.8 * dt;
        s.m.position.addScaledVector(s.v, dt); s.m.rotation.x += dt * 14; s.m.rotation.z += dt * 9;
        if (s.m.position.y < 0.012) {
          s.m.position.y = 0.012;
          if (!s.bounced) { s.bounced = true; casingTink([s.m.position.x, 0, s.m.position.z]); }
          s.v.set(s.v.x * 0.3, Math.abs(s.v.y) * 0.25, s.v.z * 0.3);
        }
        if (s.life <= 0) s.m.visible = false;
      }
      shakeAmt *= Math.pow(0.0005, dt);
    }

    return { audio, update, shot, reloadSound, emptyClick, footstep, hitConfirm, killConfirm, hurt, shake, shakeOffset, ejectShell };
  }

  root.WAFX = { createFx };
})(typeof self !== 'undefined' ? self : this);
