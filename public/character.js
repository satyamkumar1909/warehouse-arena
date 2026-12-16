// Anime-style player character for Warehouse Arena (original design).
// Toon (cel) shading, black outlines, big-eyed face, 4 hairstyles, hair and outfit colours.
// Skin string format: "<hairStyle>-<hairColor>-<outfitColor>", e.g. "0-3-1".
(function (root) {
  'use strict';
  const THREE = root.THREE;

  const STYLES = ['Spiky', 'Long', 'Ponytail', 'Bob'];
  const HAIR_COLORS = ['#22223a', '#f3d36b', '#e5533f', '#4f86ec', '#f29ac2', '#eef0f6', '#7b4a2a', '#4fcf88'];
  const OUTFIT_COLORS = ['#e8553f', '#3f7fe0', '#f2c230', '#3fb866', '#9b5de5', '#2a2e3a', '#f08a2c', '#e9e9ef'];
  const EYE_COLORS = ['#3b5bdb', '#c2861e', '#c0392b', '#1c7ed6', '#d6336c', '#7048e8', '#8a5a2b', '#2b8a3e'];

  function parse(skin) {
    const m = /^([0-3])-([0-7])-([0-7])$/.exec(String(skin || ''));
    return m ? { style: +m[1], hair: +m[2], outfit: +m[3] } : null;
  }
  function randomSkin() {
    return `${Math.floor(Math.random() * 4)}-${Math.floor(Math.random() * 8)}-${Math.floor(Math.random() * 8)}`;
  }

  // ---------- Materials ----------
  let GRAD = null;
  function gradient() {
    if (!GRAD) {
      GRAD = new THREE.DataTexture(new Uint8Array([70, 150, 240]), 3, 1, THREE.LuminanceFormat);
      GRAD.minFilter = GRAD.magFilter = THREE.NearestFilter;
      GRAD.generateMipmaps = false;
      GRAD.needsUpdate = true;
    }
    return GRAD;
  }
  const matCache = {};
  function toon(color) {
    return matCache[color] || (matCache[color] = new THREE.MeshToonMaterial({ color, gradientMap: gradient() }));
  }
  const OUTLINE = new THREE.MeshBasicMaterial({ color: '#16121e', side: THREE.BackSide });
  const faceCache = {};
  function faceMaterial(eye) {
    if (faceCache[eye]) return faceCache[eye];
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const g = c.getContext('2d');
    const eyeAt = (x) => {
      const y = 132;
      g.fillStyle = '#ffffff'; g.beginPath(); g.ellipse(x, y, 25, 35, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = eye; g.beginPath(); g.ellipse(x, y + 4, 20, 29, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = 'rgba(0,0,0,.35)'; g.beginPath(); g.ellipse(x, y - 8, 17, 12, 0, Math.PI, 0); g.fill();
      g.fillStyle = '#141018'; g.beginPath(); g.ellipse(x, y + 6, 8, 13, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#ffffff'; g.beginPath(); g.ellipse(x - 7, y - 6, 7, 9, -0.3, 0, Math.PI * 2); g.fill();
      g.beginPath(); g.arc(x + 7, y + 14, 3.5, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#141018'; g.lineWidth = 6; g.lineCap = 'round';
      g.beginPath(); g.ellipse(x, y, 26, 36, 0, Math.PI * 1.08, Math.PI * 1.92); g.stroke(); // upper lash line
      g.lineWidth = 4; g.beginPath(); g.moveTo(x - 18, y - 54); g.quadraticCurveTo(x, y - 62, x + 18, y - 54); g.stroke(); // brow
    };
    eyeAt(86); eyeAt(170);
    g.fillStyle = 'rgba(255,120,140,.35)'; g.beginPath(); g.ellipse(64, 182, 18, 9, 0, 0, Math.PI * 2); g.ellipse(192, 182, 18, 9, 0, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#7a2e2e'; g.lineWidth = 4; g.lineCap = 'round';
    g.beginPath(); g.moveTo(118, 200); g.quadraticCurveTo(128, 208, 138, 200); g.stroke();
    const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding;
    return (faceCache[eye] = new THREE.MeshBasicMaterial({ map: t, transparent: true }));
  }

  // ---------- Shared geometry ----------
  const G = {
    head: new THREE.SphereGeometry(0.27, 24, 18),
    face: new THREE.SphereGeometry(0.273, 24, 16, Math.PI * 1.5 - 0.95, 1.9, Math.PI / 2 - 0.75, 1.5),
    capTop: new THREE.SphereGeometry(0.298, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.5),
    capBob: new THREE.SphereGeometry(0.305, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.62),
    spike: new THREE.ConeGeometry(0.085, 0.34, 6),
    bang: new THREE.ConeGeometry(0.075, 0.24, 5),
    lock: new THREE.ConeGeometry(0.07, 0.42, 6),
    tail: new THREE.ConeGeometry(0.11, 0.55, 8),
    longBack: new THREE.CylinderGeometry(0.26, 0.31, 0.62, 16, 1, false, 0, Math.PI),
    torso: new THREE.CylinderGeometry(0.24, 0.2, 0.56, 12),
    collar: new THREE.TorusGeometry(0.16, 0.05, 8, 16),
    belt: new THREE.CylinderGeometry(0.205, 0.205, 0.07, 12),
    leg: new THREE.CylinderGeometry(0.085, 0.07, 0.78, 8),
    shoe: new THREE.BoxGeometry(0.17, 0.12, 0.3),
    arm: new THREE.CylinderGeometry(0.065, 0.058, 0.48, 8),
    hand: new THREE.SphereGeometry(0.065, 10, 8),
    gun: new THREE.BoxGeometry(0.08, 0.12, 0.72),
    gunStripe: new THREE.BoxGeometry(0.085, 0.03, 0.4),
    mag: new THREE.BoxGeometry(0.06, 0.2, 0.08),
    tie: new THREE.SphereGeometry(0.06, 10, 8)
  };
  const SKIN = '#ffd9c2', PANTS = '#272b3a', SHOE = '#f4f4f7', DARK = '#2a2d33';

  function add(parent, geo, mat, x, y, z, outline, opts) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    if (opts && opts.rot) m.rotation.set(opts.rot[0], opts.rot[1], opts.rot[2]);
    if (opts && opts.scale) m.scale.set(opts.scale[0], opts.scale[1], opts.scale[2]);
    if (outline) {
      const o = new THREE.Mesh(geo, OUTLINE);
      o.scale.setScalar(1 + outline);
      m.add(o);
    }
    parent.add(m);
    return m;
  }
  // Point a cone (which points +Y by default) along a direction
  function aim(mesh, dir) {
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  }

  function buildHair(head, style, hairMat) {
    // Cap is tilted back so the forehead and eyes stay visible
    if (style === 3) {
      const cap = add(head, G.capBob, hairMat, 0, 0.02, 0.02, 0.05); cap.rotation.x = 0.38;
    } else {
      const cap = add(head, G.capTop, hairMat, 0, 0.02, 0.0, 0.05); cap.rotation.x = 0.5;
    }
    // Bangs over the forehead
    [[-0.17, 0.3], [-0.06, 0.1], [0.06, -0.1], [0.17, -0.3]].forEach(([x, tilt]) => {
      const b = add(head, G.bang, hairMat, x, 0.2, -0.2, 0);
      b.rotation.set(Math.PI - 0.45, 0, tilt);
    });
    if (style === 0) { // Spiky
      for (let i = 0; i < 9; i++) {
        const a = -2.2 + i * 0.55; // around the back and sides
        const dir = new THREE.Vector3(Math.sin(a) * 0.9, 0.55 + 0.25 * Math.cos(i * 1.7), Math.cos(a) * 0.9);
        const s = add(head, G.spike, hairMat, dir.x * 0.22, 0.08 + dir.y * 0.12, dir.z * 0.22, 0.06);
        aim(s, dir);
      }
      const top = add(head, G.spike, hairMat, 0.02, 0.3, 0.05, 0.06); aim(top, new THREE.Vector3(0.15, 1, 0.35));
    } else if (style === 1) { // Long
      add(head, G.longBack, hairMat, 0, -0.22, 0.04, 0.04, { rot: [0, 0, 0] });
      [-1, 1].forEach(sx => { const l = add(head, G.lock, hairMat, sx * 0.25, -0.18, -0.08, 0.05); l.rotation.set(Math.PI, 0, sx * 0.08); });
    } else if (style === 2) { // Ponytail
      add(head, G.tie, toon('#e8553f'), 0, 0.06, 0.29, 0);
      const t = add(head, G.tail, hairMat, 0, -0.2, 0.36, 0.05); t.rotation.set(Math.PI - 0.35, 0, 0);
      [-1, 1].forEach(sx => { const l = add(head, G.bang, hairMat, sx * 0.26, -0.05, -0.1, 0); l.rotation.set(Math.PI, 0, sx * 0.1); });
    } else { // Bob
      [-1, 1].forEach(sx => { const l = add(head, G.lock, hairMat, sx * 0.25, -0.12, -0.02, 0.05); l.rotation.set(Math.PI, 0, sx * -0.12); l.scale.set(1.3, 0.6, 1.3); });
    }
  }

  // Returns { root, body, legs, head }
  function build(skin) {
    const s = parse(skin) || { style: 0, hair: 0, outfit: 0 };
    const hairMat = toon(HAIR_COLORS[s.hair]);
    const outfit = toon(OUTFIT_COLORS[s.outfit]);
    const root = new THREE.Group(), body = new THREE.Group();
    root.add(body);

    // Legs (pivot at the hip for walk animation)
    const legs = [-0.11, 0.11].map(x => {
      const g = new THREE.Group(); g.position.set(x, 0.84, 0); body.add(g);
      add(g, G.leg, toon(PANTS), 0, -0.4, 0, 0.06);
      add(g, G.shoe, toon(SHOE), 0, -0.8, -0.04, 0.05);
      return g;
    });
    // Torso, belt, collar
    add(body, G.torso, outfit, 0, 1.14, 0, 0.04);
    add(body, G.belt, toon(DARK), 0, 0.88, 0, 0);
    add(body, G.collar, toon('#f4f4f7'), 0, 1.43, 0, 0, { rot: [Math.PI / 2, 0, 0] });
    // Arms holding the rifle forward
    add(body, G.arm, outfit, 0.25, 1.33, -0.2, 0.06, { rot: [Math.PI / 2, 0, 0.1] });
    add(body, G.hand, toon(SKIN), 0.2, 1.33, -0.45, 0);
    add(body, G.arm, outfit, -0.12, 1.32, -0.28, 0.06, { rot: [Math.PI / 2, 0, -0.5] });
    add(body, G.hand, toon(SKIN), 0.06, 1.35, -0.56, 0);
    // Rifle
    add(body, G.gun, toon(DARK), 0.15, 1.38, -0.56, 0.04);
    add(body, G.gunStripe, toon(OUTFIT_COLORS[s.outfit]), 0.15, 1.43, -0.6, 0);
    add(body, G.mag, toon(DARK), 0.15, 1.26, -0.44, 0);
    // Head
    const head = new THREE.Group(); head.position.set(0, 1.64, 0); body.add(head);
    add(head, G.head, toon(SKIN), 0, 0, 0, 0.035);
    const face = new THREE.Mesh(G.face, faceMaterial(EYE_COLORS[s.hair])); head.add(face);
    buildHair(head, s.style, hairMat);

    return { root, body, legs, head };
  }

  root.AnimeChar = { build, parse, randomSkin, STYLES, HAIR_COLORS, OUTFIT_COLORS };
})(typeof self !== 'undefined' ? self : this);
