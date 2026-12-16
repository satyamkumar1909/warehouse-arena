// Realistic soldier character for Warehouse Arena.
// Model: animated soldier from mixamo.com (Idle / Walk / Run), loaded from soldier.glb.
// The rifle-holding pose is added in code by pointing the arm bones at grip points on the gun.
// Skin string: "<unused>-<visorColor 0-7>-<suitColor 0-7>", e.g. "0-1-3".
(function (root) {
  'use strict';
  const THREE = root.THREE;

  const SUIT_COLORS = ['#ffffff', '#8fa36a', '#d2b07a', '#7f8c99', '#55658a', '#9a4a4a', '#4a4a4a', '#b9c9d6'];
  const SUIT_NAMES = ['Original', 'Olive', 'Desert', 'Urban', 'Navy', 'Maroon', 'Black', 'Arctic'];
  const VISOR_COLORS = ['#ffb02e', '#2ec4ff', '#ff3d3d', '#3dff8a', '#c86bff', '#f2f2f2', '#ff7ac8', '#222222'];

  function parse(skin) {
    const m = /^([0-3])-([0-7])-([0-7])$/.exec(String(skin || ''));
    return m ? { style: +m[1], hair: +m[2], outfit: +m[3] } : null;
  }
  function randomSkin() {
    return `0-${Math.floor(Math.random() * 8)}-${Math.floor(Math.random() * 8)}`;
  }

  let base = null, clips = null, sideSign = 1, readyResolve, readyReject;
  const ready = new Promise((res, rej) => { readyResolve = res; readyReject = rej; });
  function load(url) {
    new THREE.GLTFLoader().load(url, g => {
      base = g.scene;
      clips = {};
      for (const a of g.animations) clips[a.name] = a;
      base.traverse(o => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
      // Which side (+x or -x) is the model's right hand on, when it faces -z?
      base.updateMatrixWorld(true);
      const p = new THREE.Vector3();
      base.getObjectByName('mixamorigRightHand').getWorldPosition(p);
      sideSign = p.x >= 0 ? 1 : -1;
      readyResolve();
    }, undefined, e => readyReject(e));
    return ready;
  }

  // ---------- Rifle (simple low-poly model) ----------
  // All parts are merged into one mesh with vertex colours, so each rifle costs a single draw call.
  let rifleGeo = null;
  const rifleMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  function buildRifleGeo() {
    const dark = new THREE.Color('#16181b'), light = new THREE.Color('#2c3036');
    const parts = [
      [0.07, 0.1, 0.5, 0, 0, -0.1, dark],        // body
      [0.03, 0.03, 0.32, 0, 0.02, -0.5, light],  // barrel
      [0.06, 0.12, 0.2, 0, -0.02, 0.24, dark],   // stock
      [0.05, 0.16, 0.07, 0, -0.12, -0.12, dark], // magazine
      [0.04, 0.1, 0.05, 0, -0.09, 0.04, dark],   // grip
      [0.03, 0.05, 0.12, 0, 0.08, -0.06, light]  // sight
    ];
    const pos = [], nor = [], col = [], idx = [];
    for (const [w, h, d, x, y, z, c] of parts) {
      const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z);
      const base = pos.length / 3, P = g.attributes.position.array, N = g.attributes.normal.array;
      for (let i = 0; i < P.length; i++) { pos.push(P[i]); nor.push(N[i]); }
      for (let i = 0; i < P.length / 3; i++) col.push(c.r, c.g, c.b);
      for (const i of g.index.array) idx.push(base + i);
      g.dispose();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    return geo;
  }
  function makeRifle() {
    if (!rifleGeo) rifleGeo = buildRifleGeo();
    const m = new THREE.Mesh(rifleGeo, rifleMat); m.castShadow = true;
    return m;
  }

  // Turn `bone` so that its `child` lies in the direction of `target` (world space)
  const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion(), _qw = new THREE.Quaternion(), _qp = new THREE.Quaternion();
  function pointBone(bone, child, target) {
    bone.getWorldPosition(_a);
    child.getWorldPosition(_b);
    const cur = _b.sub(_a).normalize();
    const want = _w.copy(target).sub(_a).normalize();
    _q.setFromUnitVectors(cur, want);
    bone.getWorldQuaternion(_qw);
    _qw.premultiply(_q);
    bone.parent.getWorldQuaternion(_qp);
    bone.quaternion.copy(_qp.invert().multiply(_qw));
    bone.updateMatrixWorld(true);
  }

  // Returns { root, body, legs, update(dt, mv, pitch, dead) }
  function build(skin) {
    const s = parse(skin) || { style: 0, hair: 0, outfit: 0 };
    const rootG = new THREE.Group(), body = new THREE.Group();
    rootG.add(body);
    const model = THREE.SkeletonUtils.clone(base);
    body.add(model);

    // Tint suit and visor
    model.traverse(o => {
      if (!o.isMesh) return;
      o.material = o.material.clone();
      if (/visor/i.test(o.name)) { o.material.color = new THREE.Color(VISOR_COLORS[s.hair]); if (o.material.emissive) o.material.emissive = new THREE.Color(VISOR_COLORS[s.hair]).multiplyScalar(0.35); }
      else o.material.color = new THREE.Color(SUIT_COLORS[s.outfit]);
    });

    const bone = n => model.getObjectByName('mixamorig' + n);
    const B = { ra: bone('RightArm'), rf: bone('RightForeArm'), rh: bone('RightHand'), la: bone('LeftArm'), lf: bone('LeftForeArm'), lh: bone('LeftHand'),
      rul: bone('RightUpLeg'), rl: bone('RightLeg'), rft: bone('RightFoot'), lul: bone('LeftUpLeg'), ll: bone('LeftLeg'), lft: bone('LeftFoot') };

    const rifle = makeRifle();
    body.add(rifle);

    const mixer = new THREE.AnimationMixer(model);
    const act = {}, w = { Idle: 1, Walk: 0, Run: 0 };
    for (const n of ['Idle', 'Walk', 'Run']) { act[n] = mixer.clipAction(clips[n]); act[n].play(); act[n].setEffectiveWeight(w[n]); }
    mixer.update(Math.random() * 2);

    const sx = sideSign, pivot = new THREE.Vector3(0, 1.4, 0);
    let crouchAmt = 0, yOff = 0;
    const rot = (x, y, z, pitch) => { // tilt a body-space point up/down around the shoulders
      const dy = y - pivot.y, dz = z - pivot.z, c = Math.cos(pitch), sn = Math.sin(pitch);
      return new THREE.Vector3(x, pivot.y + dy * c - dz * sn + yOff, pivot.z + dy * sn + dz * c);
    };
    const toWorld = v => body.localToWorld(v);

    function update(dt, mv, pitch, dead, crouch) {
      // Blend Idle / Walk / Run by movement speed
      const tgt = dead || mv <= 0.05 ? 'Idle' : mv > 0.6 ? 'Run' : 'Walk';
      const k = Math.min(1, dt * 8);
      for (const n in act) { w[n] += ((n === tgt ? 1 : 0) - w[n]) * k; act[n].setEffectiveWeight(w[n]); }
      act.Run.timeScale = 0.85 + mv * 0.3;
      mixer.update(dt);
      // Crouch: lower the whole body, then bend the legs into a kneel
      crouchAmt += ((crouch && !dead ? 1 : 0) - crouchAmt) * Math.min(1, dt * 10);
      yOff = -0.45 * crouchAmt;
      model.position.y = yOff;
      model.updateMatrixWorld(true);
      if (crouchAmt > 0.5 && !dead) {
        const lx = -sx * 0.12, rx = sx * 0.14;
        pointBone(B.lul, B.ll, toWorld(new THREE.Vector3(lx, 0.52, -0.38)));   // left knee up
        pointBone(B.ll, B.lft, toWorld(new THREE.Vector3(lx, 0.08, -0.32)));   // left foot flat
        pointBone(B.rul, B.rl, toWorld(new THREE.Vector3(rx, 0.1, 0.02)));     // right knee on the ground
        pointBone(B.rl, B.rft, toWorld(new THREE.Vector3(rx, 0.12, 0.42)));    // right foot behind
      }
      rifle.visible = !dead;
      if (dead) return;

      // Rifle at chest height, tilted with the aim
      const p = -(pitch || 0) * 0.9;
      rifle.position.copy(rot(sx * 0.13, 1.33, -0.32, p));
      rifle.rotation.set(-p, 0, 0);

      // Arms: elbow first, then the hand onto the grip points
      pointBone(B.ra, B.rf, toWorld(rot(sx * 0.3, 1.12, -0.12, p)));
      pointBone(B.rf, B.rh, toWorld(rot(sx * 0.13, 1.25, -0.28, p)));
      pointBone(B.la, B.lf, toWorld(rot(-sx * 0.08, 1.12, -0.42, p)));
      pointBone(B.lf, B.lh, toWorld(rot(sx * 0.12, 1.3, -0.62, p)));
    }

    return { root: rootG, body, legs: [], update, muzzle: new THREE.Vector3(sx * 0.13, 1.35, -0.98) };
  }

  root.AnimeChar = { load, ready: () => ready, build, parse, randomSkin, SUIT_COLORS, SUIT_NAMES, VISOR_COLORS };
})(typeof self !== 'undefined' ? self : this);
