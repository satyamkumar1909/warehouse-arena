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
  function load(url) {
    new THREE.GLTFLoader().load(url, g => {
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
        o.material = new THREE.MeshLambertMaterial({ map: m.map, skinning: true });
      });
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

  const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _f = new THREE.Vector3(), _u = new THREE.Vector3(), _r = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _qa = new THREE.Quaternion(), _qp = new THREE.Quaternion();
  const UP = new THREE.Vector3(0, 1, 0);
  const GRIP = new THREE.Vector3(0, -0.1, 0.05);    // where the right hand holds the rifle (rifle space)
  const TIP = new THREE.Vector3(0, 0.02, -0.66);    // end of the barrel (rifle space)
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
    const tint = new THREE.Color('#ffffff').lerp(new THREE.Color(SUIT_COLORS[s.outfit]), 0.7);
    model.traverse(o => { if (o.isMesh) { o.material = o.material.clone(); o.material.color = tint; } });

    const bone = n => model.getObjectByName('mixamorig' + n);
    const B = { rh: bone('RightHand'), lh: bone('LeftHand'), sp: [bone('Spine'), bone('Spine1'), bone('Spine2')] };

    const rifle = makeRifle();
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
    let wasDead = false;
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
      // Upper body: aiming pose while shooting/scoped, otherwise follow the legs
      const arms = aiming ? (crouch ? 'CrouchIdle' : 'Idle') : legs;
      const k = Math.min(1, dt * 10);
      for (const n of NAMES) {
        wL[n] += ((n === legs ? 1 : 0) - wL[n]) * k; L[n].setEffectiveWeight(wL[n]);
        wU[n] += ((n === arms ? 1 : 0) - wU[n]) * k; U[n].setEffectiveWeight(wU[n]);
      }
      L[legs].timeScale = ts;
      if (legs === arms) U[arms].timeScale = ts; else U[arms].timeScale = 1;
      // keep upper and lower halves of the same clip in step
      if (legs === arms) U[legs].time = L[legs].time;
      mixer.update(dt);

      // Look up/down by bending the spine
      model.updateMatrixWorld(true);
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
      rifle.position.copy(_v1).sub(GRIP.clone().applyQuaternion(rifle.quaternion));
      rifle.visible = true;
      rifle.updateMatrix();
      muzzle.copy(TIP).applyMatrix4(rifle.matrix);
    }

    return { root: rootG, body, legs: [], update, muzzle };
  }

  root.AnimeChar = { load, ready: () => ready, build, parse, randomSkin, SUIT_COLORS, SUIT_NAMES, VISOR_COLORS };
})(typeof self !== 'undefined' ? self : this);
