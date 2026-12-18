// Realistic soldier character for Warehouse Arena.
// Model: "Swat Guy" from mixamo.com with rifle animations, packed into swat.glb.
// Clips: Idle, Walk, Run, Back, SideA (strafe right; played backwards for left), CrouchWalk, CrouchIdle, Death.
// Each clip is split into lower body (legs) and upper body (spine, arms, head), so the player can
// strafe or walk backwards while the upper body keeps aiming.
// Skin string: "<unused>-<unused 0-7>-<suitColor 0-7>", e.g. "0-1-3".
(function (root) {
  'use strict';
  const THREE = root.THREE;

  const SUIT_COLORS = ['#ffffff', '#b7c49a', '#e2c79a', '#aeb8c2', '#8f9cc0', '#c48a8a', '#7a7a7a', '#dfe8ef'];
  const SUIT_NAMES = ['Original', 'Olive', 'Desert', 'Urban', 'Navy', 'Maroon', 'Black', 'Arctic'];
  const VISOR_COLORS = ['#ffb02e', '#2ec4ff', '#ff3d3d', '#3dff8a', '#c86bff', '#f2f2f2', '#ff7ac8', '#222222'];

  function parse(skin) {
    const m = /^([0-3])-([0-7])-([0-7])$/.exec(String(skin || ''));
    return m ? { style: +m[1], hair: +m[2], outfit: +m[3] } : null;
  }
  function randomSkin() {
    return `0-${Math.floor(Math.random() * 8)}-${Math.floor(Math.random() * 8)}`;
  }

  const LOWER = /(Hips|UpLeg|Leg|Foot|ToeBase|Toe_End)\./;
  let base = null, clips = null, readyResolve, readyReject;
  const ready = new Promise((res, rej) => { readyResolve = res; readyReject = rej; });
  // Extra textures for the soldier (loaded next to swat.glb)
  const detailMaps = { normal: null, spec: null }, baseMat = {};
  let useDetail = true;
  const allChars = new Set();
  function loadDetail(url) {
    return new Promise(res => new THREE.TextureLoader().load(url, t => res(t), undefined, () => res(null)));
  }
  let gunMesh = null; // the textured M4 from m4.glb (falls back to the built-in model if it fails to load)
  function loadGun(url) {
    return new Promise(res => new THREE.GLTFLoader().load(url, g => {
      g.scene.traverse(o => {
        if (!o.isMesh || gunMesh) return;
        const m = o.material;
        gunMesh = new THREE.Mesh(o.geometry, new THREE.MeshPhongMaterial({ map: m.map, normalMap: m.normalMap, color: new THREE.Color(0.72, 0.72, 0.72), shininess: 30, specular: new THREE.Color('#2a2a2a') }));
      });
      res();
    }, undefined, () => res()));
  }
  function load(url, gunUrl) {
    const gunReady = Promise.all([gunUrl ? loadGun(gunUrl) : null,
      loadDetail('swat_n.jpg').then(t => { detailMaps.normal = t; }),
      loadDetail('swat_s.jpg').then(t => { detailMaps.spec = t; })]);
    new THREE.GLTFLoader().load(url, g => gunReady.then(() => {
      base = g.scene;
      base.rotation.y = Math.PI; // the model faces +z; the game's forward is -z
      clips = {};
      for (const a of g.animations) {
        clips[a.name] = a;
        clips[a.name + ':L'] = new THREE.AnimationClip(a.name + ':L', a.duration, a.tracks.filter(t => LOWER.test(t.name)));
        clips[a.name + ':U'] = new THREE.AnimationClip(a.name + ':U', a.duration, a.tracks.filter(t => !LOWER.test(t.name)));
      }
      base.traverse(o => {
        if (!o.isMesh) return;
        o.castShadow = true; o.frustumCulled = false;
        const m = o.material; // cheaper lighting than the exported PBR material
        // Detailed look: the model's own bump (normal) and shine (specular) maps.
        // On Low graphics a plain, cheaper material is used instead.
        baseMat.detail = new THREE.MeshPhongMaterial({ map: m.map, skinning: true, normalMap: detailMaps.normal, specularMap: detailMaps.spec,
          specular: new THREE.Color('#6b6b6b'), shininess: 22, normalScale: new THREE.Vector2(1, 1) });
        baseMat.plain = new THREE.MeshLambertMaterial({ map: m.map, skinning: true });
        o.material = useDetail ? baseMat.detail : baseMat.plain;
      });
      readyResolve();
    }), undefined, e => readyReject(e));
    return ready;
  }

  // ---------- M4 rifle (low-poly, one mesh with vertex colours = one draw call) ----------
  // Rifle space: barrel along -z, top is +y. The right hand holds the pistol grip near GRIP,
  // the left hand holds the handguard about 0.38 m further forward.
  let rifleGeo = null;
  const rifleMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  function buildRifleGeo() {
    const BLK = new THREE.Color('#141518'), DARK = new THREE.Color('#23262b'), MID = new THREE.Color('#3a3e45'),
      RAIL = new THREE.Color('#2d3036'), RED = new THREE.Color('#ff3b2f'), GLASS = new THREE.Color('#4a6a73');
    for (const c of [BLK, DARK, MID, RAIL, RED, GLASS]) c.convertSRGBToLinear();
    const pos = [], nor = [], col = [], idx = [];
    const tmp = new THREE.Object3D();
    // add a geometry with an optional transform and a colour
    function add(g, c, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
      tmp.position.set(x, y, z); tmp.rotation.set(rx, ry, rz); tmp.updateMatrix();
      g = g.index ? g : g; g.applyMatrix4(tmp.matrix);
      const base = pos.length / 3, P = g.attributes.position.array, N = g.attributes.normal.array;
      for (let i = 0; i < P.length; i++) { pos.push(P[i]); nor.push(N[i]); }
      for (let i = 0; i < P.length / 3; i++) col.push(c.r, c.g, c.b);
      if (g.index) for (const i of g.index.array) idx.push(base + i);
      else for (let i = 0; i < P.length / 3; i++) idx.push(base + i);
      g.dispose();
    }
    const box = (w, h, d, c, x, y, z, rx, ry, rz) => add(new THREE.BoxGeometry(w, h, d), c, x, y, z, rx, ry, rz);
    const cyl = (r1, r2, len, c, x, y, z, seg = 10) => add(new THREE.CylinderGeometry(r1, r2, len, seg), c, x, y, z, Math.PI / 2, 0, 0);
    // side profile (y,z points) extruded across x
    const prof = (pts, w, c) => {
      const sh = new THREE.Shape(); pts.forEach(([z, y], i) => i ? sh.lineTo(z, y) : sh.moveTo(z, y));
      const g = new THREE.ExtrudeGeometry(sh, { depth: w, bevelEnabled: false });
      g.translate(0, 0, -w / 2); g.rotateY(-Math.PI / 2); // shape x -> rifle z, extrude -> rifle x
      add(g.toNonIndexed ? g : g, c);
    };

    // Upper receiver + flat-top rail
    box(0.05, 0.055, 0.30, DARK, 0, 0.028, -0.05);
    box(0.026, 0.012, 0.42, RAIL, 0, 0.061, -0.12);
    for (let z = 0.08; z > -0.33; z -= 0.025) box(0.03, 0.006, 0.008, BLK, 0, 0.069, z); // rail teeth
    box(0.012, 0.016, 0.025, MID, -0.026, 0.035, -0.02);   // ejection port cover (right side)
    box(0.02, 0.012, 0.03, MID, 0.0, 0.047, 0.105);        // charging handle
    box(0.012, 0.02, 0.02, MID, 0.028, 0.03, 0.03);        // forward assist
    // Lower receiver with magwell and trigger guard
    prof([[0.1, 0.0], [0.1, -0.035], [0.03, -0.035], [-0.05, -0.06], [-0.13, -0.06], [-0.15, -0.035], [-0.17, 0.0]], 0.048, BLK);
    box(0.008, 0.008, 0.075, BLK, 0, -0.065, -0.005);       // trigger guard
    box(0.006, 0.022, 0.006, MID, 0, -0.048, 0.005, 0.3);   // trigger
    // Pistol grip, raked back
    prof([[0.03, -0.035], [0.075, -0.035], [0.115, -0.15], [0.07, -0.155]], 0.032, BLK);
    // Curved 30-round magazine
    prof([[-0.04, -0.055], [-0.105, -0.055], [-0.115, -0.13], [-0.13, -0.21], [-0.075, -0.225], [-0.055, -0.14]], 0.026, DARK);
    box(0.03, 0.012, 0.072, BLK, 0, -0.222, -0.1, -0.2);   // mag base plate
    // Buffer tube + adjustable stock
    cyl(0.015, 0.015, 0.2, DARK, 0, 0.02, 0.2);
    prof([[0.2, 0.045], [0.33, 0.04], [0.345, 0.03], [0.345, -0.085], [0.32, -0.09], [0.27, -0.02], [0.2, -0.005]], 0.042, BLK);
    box(0.046, 0.13, 0.012, MID, 0, -0.022, 0.348);        // butt pad
    // Quad-rail handguard
    box(0.058, 0.06, 0.26, DARK, 0, 0.012, -0.33);
    for (const [x, y, w, h] of [[0, 0.046, 0.024, 0.01], [0, -0.022, 0.024, 0.01], [0.033, 0.012, 0.01, 0.024], [-0.033, 0.012, 0.01, 0.024]])
      box(w, h, 0.24, RAIL, x, y, -0.33);
    box(0.06, 0.064, 0.014, BLK, 0, 0.012, -0.205);        // handguard cap
    // Barrel, gas block, front sight, flash hider
    cyl(0.011, 0.011, 0.2, BLK, 0, 0.012, -0.56);
    box(0.03, 0.03, 0.03, DARK, 0, 0.012, -0.475);
    box(0.008, 0.045, 0.012, BLK, 0, 0.055, -0.455);       // folding front sight
    cyl(0.017, 0.015, 0.07, BLK, 0, 0.012, -0.675, 8);
    // Red dot sight
    box(0.028, 0.012, 0.05, BLK, 0, 0.074, -0.02);
    box(0.036, 0.044, 0.012, BLK, 0, 0.1, -0.045);
    box(0.036, 0.044, 0.012, BLK, 0, 0.1, 0.005);
    box(0.036, 0.008, 0.062, BLK, 0, 0.126, -0.02);
    box(0.026, 0.03, 0.004, GLASS, 0, 0.1, -0.044);
    box(0.006, 0.006, 0.003, RED, 0, 0.1, -0.05);
    // Rear sight
    box(0.02, 0.022, 0.02, BLK, 0, 0.078, 0.07);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    return geo;
  }
  function makeRifle() {
    if (gunMesh) {
      // M4 model: "M4 (Free)" by Skabl on Sketchfab, CC BY 4.0 (https://skfb.ly/oqyPp)
      const m = new THREE.Mesh(gunMesh.geometry, gunMesh.material); m.castShadow = true; m.name = 'M4';
      return m;
    }
    if (!rifleGeo) rifleGeo = buildRifleGeo();
    const m = new THREE.Mesh(rifleGeo, rifleMat); m.castShadow = true; m.name = 'M4';
    return m;
  }

  const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _f = new THREE.Vector3(), _u = new THREE.Vector3(), _r = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _qa = new THREE.Quaternion(), _qp = new THREE.Quaternion();
  const UP = new THREE.Vector3(0, 1, 0);
  const GRIP = new THREE.Vector3(0, -0.12, 0.085);   // where the right hand holds the rifle (rifle space)
  const TIP = new THREE.Vector3(0, 0.012, -0.71);    // end of the barrel (rifle space)
  const GRIP_M4 = new THREE.Vector3(0, -0.065, 0.16), TIP_M4 = new THREE.Vector3(0, 0.035, -0.43); // same points on the textured M4
  // Rotate a bone by `q` given in world space
  function worldRotate(bone, q) {
    bone.getWorldQuaternion(_qa); _qa.premultiply(q);
    bone.parent.getWorldQuaternion(_qp);
    bone.quaternion.copy(_qp.invert().multiply(_qa));
  }

  // Returns { root, body, legs, update(dt, mv, pitch, dead, crouch, rel, aiming), muzzle }
  function build(skin) {
    const s = parse(skin) || { style: 0, hair: 0, outfit: 0 };
    const rootG = new THREE.Group(), body = new THREE.Group();
    rootG.add(body);
    const model = THREE.SkeletonUtils.clone(base);
    body.add(model);
    const tint = new THREE.Color('#ffffff').lerp(new THREE.Color(SUIT_COLORS[s.outfit]), 0.7).multiplyScalar(1.35); // the camo texture is dark; brighten it a bit
    const mats = {};
    model.traverse(o => {
      if (!o.isMesh) return;
      mats.detail = baseMat.detail.clone(); mats.detail.color = tint;
      mats.plain = baseMat.plain.clone(); mats.plain.color = tint;
      o.material = useDetail ? mats.detail : mats.plain;
      mats.mesh = o;
    });
    const entry = { mats }; allChars.add(entry);

    const bone = n => model.getObjectByName('mixamorig' + n);
    const B = { rh: bone('RightHand'), lh: bone('LeftHand'), sp: [bone('Spine'), bone('Spine1'), bone('Spine2')] };

    const rifle = makeRifle();
    const grip = gunMesh ? GRIP_M4 : GRIP, tip = gunMesh ? TIP_M4 : TIP;
    body.add(rifle);
    const muzzle = new THREE.Vector3(0.13, 1.35, -0.98);

    const mixer = new THREE.AnimationMixer(model);
    const NAMES = ['Idle', 'Walk', 'Run', 'Back', 'SideA', 'CrouchWalk', 'CrouchIdle'];
    const L = {}, U = {}, wL = {}, wU = {};
    for (const n of NAMES) {
      L[n] = mixer.clipAction(clips[n + ':L']); U[n] = mixer.clipAction(clips[n + ':U']);
      wL[n] = wU[n] = n === 'Idle' ? 1 : 0;
      for (const a of [L[n], U[n]]) { a.play(); a.setEffectiveWeight(wL[n]); }
    }
    const death = mixer.clipAction(clips.Death);
    death.setLoop(THREE.LoopOnce, 1); death.clampWhenFinished = true;
    let wasDead = false, wasAiming = false, kick = 0;
    mixer.update(Math.random() * 2);

    function update(dt, mv, pitch, dead, crouch, rel, aiming) {
      rel = rel || 0;
      if (dead) {
        if (!wasDead) { wasDead = true; death.reset().setEffectiveWeight(1).play(); for (const n of NAMES) { L[n].setEffectiveWeight(0); U[n].setEffectiveWeight(0); } }
        mixer.update(dt);
        rifle.visible = false;
        return;
      }
      if (wasDead) { wasDead = false; death.stop(); }

      // Pick the leg animation from speed and direction (rel = walking direction relative to the body)
      const a = Math.abs(rel);
      let legs, ts = 1;
      if (crouch) { legs = mv > 0.05 ? 'CrouchWalk' : 'CrouchIdle'; ts = 0.9 + mv * 0.8; }
      else if (mv <= 0.05) legs = 'Idle';
      else if (a < 0.8) { legs = mv < 0.45 ? 'Walk' : 'Run'; ts = legs === 'Run' ? 0.9 + mv * 0.45 : 0.8 + mv; }
      else if (a > 2.35) { legs = 'Back'; ts = 1 + mv * 0.6; }
      else { legs = 'SideA'; ts = (rel < 0 ? 1 : -1) * (1.2 + mv * 0.8); } // rel < 0: moving right
      // Upper body: rifle up and pointing forward all the time (like BGMI). Only while sprinting
      // without shooting is the rifle carried across the chest. When shooting starts the arms
      // snap straight to the aiming pose, so the gun never swings and the flash stays at the barrel.
      const sprint = mv > 1.05 && !crouch;
      const arms = crouch ? 'CrouchIdle' : (sprint && !aiming) ? legs : 'Idle';
      const k = Math.min(1, dt * 10), kU = aiming && !wasAiming ? 1 : Math.min(1, dt * 12);
      wasAiming = aiming;
      for (const n of NAMES) {
        wL[n] += ((n === legs ? 1 : 0) - wL[n]) * k; L[n].setEffectiveWeight(wL[n]);
        wU[n] += ((n === arms ? 1 : 0) - wU[n]) * kU; U[n].setEffectiveWeight(wU[n]);
      }
      L[legs].timeScale = ts;
      if (legs === arms) U[arms].timeScale = ts; else U[arms].timeScale = 1;
      // keep upper and lower halves of the same clip in step
      if (legs === arms) U[legs].time = L[legs].time;
      mixer.update(dt);

      model.updateMatrixWorld(true);
      // The Mixamo aiming pose points the rifle about 20 degrees left of the hips. Twist the spine
      // so the barrel points straight ahead (at the crosshair) whenever the rifle is up.
      const aimW = wU.Idle + wU.CrouchIdle;
      if (aimW > 0.01) {
        B.rh.getWorldPosition(_v1); B.lh.getWorldPosition(_v2);
        _f.copy(_v2).sub(_v1); _f.y = 0; _f.normalize();
        _u.set(0, 0, -1).transformDirection(body.matrixWorld); _u.y = 0; _u.normalize();
        const ang = Math.atan2(_f.z * _u.x - _f.x * _u.z, _f.dot(_u)) * Math.min(1, aimW);
        _q.setFromAxisAngle(UP, ang / 3);
        for (const b of B.sp) { worldRotate(b, _q); b.updateMatrixWorld(true); }
      }
      // Recoil: each shot jolts the upper body back a little, then it settles
      kick = Math.max(0, kick - dt * 9);
      pitch = (pitch || 0) + kick * 0.09;
      // Look up/down by bending the spine
      if (pitch) {
        _r.set(1, 0, 0).transformDirection(body.matrixWorld);
        _q.setFromAxisAngle(_r, pitch / 3);
        for (const b of B.sp) { worldRotate(b, _q); b.updateMatrixWorld(true); }
      }

      // Rifle between the two hands: right hand on the grip, barrel toward the left hand
      body.updateMatrixWorld(true);
      B.rh.getWorldPosition(_v1); body.worldToLocal(_v1);
      B.lh.getWorldPosition(_v2); body.worldToLocal(_v2);
      _f.copy(_v2).sub(_v1).normalize();                // barrel direction (body space)
      _u.copy(UP).addScaledVector(_f, -_f.dot(UP)).normalize();
      _r.crossVectors(_u, _f).normalize();
      _m.makeBasis(_r.negate(), _u, _f.clone().negate()); // rifle looks down its -z axis
      rifle.quaternion.setFromRotationMatrix(_m);
      rifle.position.copy(_v1).sub(grip.clone().applyQuaternion(rifle.quaternion));
      rifle.visible = true;
      rifle.updateMatrix();
      muzzle.copy(tip).applyMatrix4(rifle.matrix);
    }

    return { root: rootG, body, legs: [], update, muzzle, recoil() { kick = Math.min(1.4, kick + 1); }, dispose() { allChars.delete(entry); } };
  }

  // Low graphics: plain material (no bump/shine maps) for every soldier
  function setDetail(on) {
    useDetail = !!on;
    for (const e of allChars) if (e.mats.mesh) e.mats.mesh.material = useDetail ? e.mats.detail : e.mats.plain;
  }
  root.AnimeChar = { load, ready: () => ready, build, parse, randomSkin, setDetail, SUIT_COLORS, SUIT_NAMES, VISOR_COLORS };
})(typeof self !== 'undefined' ? self : this);
