import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { CONFIG } from './config.js';

export class Game {
  constructor(scene, camera, renderer) {
    this.scene = scene;
    this.camera = camera;
    this.renderer = renderer;
    this.colliders = [];
    this.rig = new THREE.Group();
    this.rig.position.set(CONFIG.spawn.x, CONFIG.spawn.y, CONFIG.spawn.z);
    scene.add(this.rig);
    this.rig.add(camera);
    camera.position.set(0, 1.6, 0);

    this.hands = [0, 1].map((i) => {
      const c = renderer.xr.getController(i);
      this.rig.add(c);
      return c;
    });

    this.buildPlayerModel();

    this.velocity = new THREE.Vector3();
    this.history = [];
    this.last = [new THREE.Vector3(), new THREE.Vector3()];
    this.tmp = [new THREE.Vector3(), new THREE.Vector3()];
    this.started = false;
    this.grounded = false;

    this.buildRoom();
  }

  // Gorilla Tag style: floating head, chest/torso, arms and hands. No legs.
  buildPlayerModel() {
    const BODY = 0x4c80ff;
    const fur = new THREE.MeshStandardMaterial({ color: BODY, roughness: 0.95 });
    const furDark = new THREE.MeshStandardMaterial({ color: new THREE.Color(BODY).multiplyScalar(0.65), roughness: 0.95 });
    const chestMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(BODY).lerp(new THREE.Color(0xffffff), 0.15), roughness: 0.95 });
    const faceMat = new THREE.MeshStandardMaterial({ color: 0xb59a7a, roughness: 0.9 });
    const white = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const black = new THREE.MeshBasicMaterial({ color: 0x000000 });
    this.model = new THREE.Group();
    this.scene.add(this.model);

    this.headMesh = new THREE.Mesh(new THREE.SphereGeometry(0.14, 24, 16), fur);
    this.headMesh.scale.set(1, 0.95, 1);
    const crest = new THREE.Mesh(new THREE.SphereGeometry(0.1, 16, 12), furDark);
    crest.scale.set(0.6, 0.8, 1);
    crest.position.set(0, 0.1, 0.01);
    const muzzle = new THREE.Mesh(new THREE.SphereGeometry(0.085, 16, 12), faceMat);
    muzzle.position.set(0, -0.045, -0.095);
    muzzle.scale.set(1.25, 0.9, 0.85);
    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.04, 0.06), furDark);
    brow.position.set(0, 0.045, -0.115);
    const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.008, 0.01), black);
    mouth.position.set(0, -0.075, -0.165);
    this.headMesh.add(crest, muzzle, brow, mouth);
    for (const sx of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.02, 10, 8), white);
      eye.position.set(sx * 0.05, 0.012, -0.125);
      const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.01, 8, 6), black);
      pupil.position.set(sx * 0.05, 0.012, -0.14);
      const nostril = new THREE.Mesh(new THREE.SphereGeometry(0.008, 8, 6), black);
      nostril.position.set(sx * 0.02, -0.03, -0.17);
      const ear = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), faceMat);
      ear.scale.set(0.5, 1, 0.8);
      ear.position.set(sx * 0.14, 0, 0.01);
      this.headMesh.add(eye, pupil, nostril, ear);
    }

    this.torso = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), chestMat);
    this.torso.scale.set(0.22, 0.3, 0.13);
    this.shoulders = [0, 1].map(() => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.075, 16, 12), fur);
      this.model.add(m);
      return m;
    });
    this.model.add(this.headMesh, this.torso);

    // Hands: palm, 4 fingers (3 joints each), thumb (2 joints).
    // Local -Z is the pointing direction. Flip CURL_DIR if fingers curl the wrong way.
    this.CURL_DIR = -1;
    this.inputSources = [null, null];
    this.curl = [0, 1].map(() => ({ index: 0, grip: 0, thumb: 0 }));
    const makeChain = (parent, lengths, radius, mat) => {
      const joints = [];
      let p = parent;
      lengths.forEach((len, k) => {
        const j = new THREE.Group();
        if (k > 0) j.position.z = -lengths[k - 1];
        const seg = new THREE.Mesh(new THREE.CapsuleGeometry(radius * (1 - k * 0.08), Math.max(len - radius * 2, 0.002), 4, 8), mat);
        seg.rotation.x = Math.PI / 2;
        seg.position.z = -len / 2;
        j.add(seg);
        p.add(j);
        joints.push(j);
        p = j;
      });
      return joints;
    };
    this.fingerRigs = [0, 1].map((i) => {
      const grp = new THREE.Group();
      const side = i === 0 ? -1 : 1;
      const palm = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.028, 0.085), fur);
      palm.castShadow = true;
      grp.add(palm);
      const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.038, 0.04, 12), furDark);
      cuff.rotation.x = Math.PI / 2;
      cuff.position.z = 0.055;
      grp.add(cuff);
      const lens = [[0.034, 0.026, 0.02], [0.038, 0.03, 0.022], [0.035, 0.027, 0.02], [0.028, 0.021, 0.016]];
      const fingers = lens.map((L, j) => {
        const root = new THREE.Group();
        root.position.set(-side * (0.0285 - j * 0.019), 0, -0.0425);
        grp.add(root);
        return makeChain(root, L, 0.0095, fur);
      });
      const thumbRoot = new THREE.Group();
      thumbRoot.position.set(-side * 0.04, 0, -0.012);
      thumbRoot.rotation.order = 'YXZ';
      grp.add(thumbRoot);
      const thumb = makeChain(thumbRoot, [0.034, 0.026], 0.0115, fur);
      this.model.add(grp);
      return { grp, side, fingers, thumbRoot, thumb };
    });
    this.handMeshes = this.fingerRigs.map((r) => r.grp);

    this.hands.forEach((c, i) => {
      c.addEventListener('connected', (e) => { this.inputSources[i] = e.data; });
      c.addEventListener('disconnected', () => { this.inputSources[i] = null; });
    });

    this.headMesh.visible = false;

    const armGeo = new THREE.CylinderGeometry(0.042, 0.034, 1, 12);
    this.arms = [0, 1].map(() => {
      const a = new THREE.Mesh(armGeo, fur);
      this.model.add(a);
      return a;
    });
    this.model.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    this.applyFingers();
  }

  applyFingers() {
    const D = this.CURL_DIR;
    this.fingerRigs.forEach((r, i) => {
      const c = this.curl[i];
      const set = (finger, t, k) => {
        const rest = 0.12;
        const a = Math.min(1, rest + t * (1 - rest));
        finger[0].rotation.x = D * a * 1.25 * k;
        finger[1].rotation.x = D * a * 1.5 * k;
        finger[2].rotation.x = D * a * 1.0 * k;
      };
      set(r.fingers[0], c.index, 1);
      for (let j = 1; j < 4; j++) set(r.fingers[j], c.grip, 1);
      r.thumbRoot.rotation.y = r.side * (0.35 - 0.85 * c.thumb);
      r.thumbRoot.rotation.x = D * (0.1 + 0.6 * c.thumb);
      r.thumb[1].rotation.x = D * (0.1 + 0.9 * c.thumb);
    });
  }

  updateFingers(dt) {
    const k = 1 - Math.exp(-30 * dt);
    for (let i = 0; i < 2; i++) {
      const b = this.inputSources[i]?.gamepad?.buttons || [];
      const face = (b[3]?.pressed || b[4]?.pressed || b[5]?.pressed) ? 1 : 0;
      const t = { index: b[0]?.value || 0, grip: b[1]?.value || 0, thumb: face };
      const c = this.curl[i];
      for (const key in t) c[key] += (t[key] - c[key]) * k;
    }
    this.applyFingers();
  }

  updatePlayerModel(headPos, visHands) {
    const yawQ = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(0, new THREE.Euler().setFromQuaternion(this.camera.getWorldQuaternion(new THREE.Quaternion()), 'YXZ').y, 0, 'YXZ'));
    this.headMesh.position.copy(headPos);
    this.headMesh.quaternion.copy(yawQ);
    const chest = headPos.clone().add(new THREE.Vector3(0, -0.36, 0));
    this.torso.position.copy(chest);
    this.torso.quaternion.copy(yawQ);

    const up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const shoulder = new THREE.Vector3(side * 0.24, 0.1, 0).applyQuaternion(yawQ).add(chest);
      this.shoulders[i].position.copy(shoulder);
      const hand = visHands[i];
      this.handMeshes[i].position.copy(hand);
      this.handMeshes[i].quaternion.copy(this.hands[i].getWorldQuaternion(new THREE.Quaternion()));
      const dir = new THREE.Vector3().subVectors(hand, shoulder);
      const len = Math.max(dir.length(), 0.001);
      const arm = this.arms[i];
      arm.position.copy(shoulder).addScaledVector(dir, 0.5);
      arm.scale.set(1, len, 1);
      arm.quaternion.setFromUnitVectors(up, dir.divideScalar(len));
    }
  }

  addBox(name, x, y, z, sx, sy, sz, color, collide = true) {
    const c = new THREE.Color(color);
    c.offsetHSL(0, 0, (Math.random() - 0.5) * 0.06);
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(sx, sy, sz),
      new THREE.MeshStandardMaterial({ color: c, roughness: 0.85 })
    );
    mesh.name = name;
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    if (collide) {
      this.colliders.push(new THREE.Box3().setFromCenterAndSize(
        new THREE.Vector3(x, y, z), new THREE.Vector3(sx, sy, sz)));
    }
    return mesh;
  }

  buildRoom() {
    this.buildIsland();
    this.buildMirror();
  }

  animateScenery(t) {
    if (this.waterTex) this.waterTex.offset.set(t * 0.01, t * 0.006);
    if (this.foam) this.foam.material.opacity = 0.45 + Math.sin(t * 1.5) * 0.15;
    if (this.palms) this.palms.forEach((p, i) => { p.rotation.z = Math.sin(t * 0.8 + i) * 0.012; });
  }

  getPalmAssets() {
    if (this.palmAssets) return this.palmAssets;
    const L = 2.3, N = 18;
    const pos = [], col = [], idx = [];
    const base = new THREE.Color(0x1f6b2c), tip = new THREE.Color(0x5fbf4a);
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const x = t * L;
      const y = L * (0.38 * t - 0.62 * t * t);
      const serr = i % 2 === 0 ? 1 : 0.7;
      const w = (0.05 + 0.5 * Math.sin(Math.PI * Math.pow(t, 0.75))) * serr * (t < 0.08 ? 0.3 : 1);
      const c = base.clone().lerp(tip, t);
      for (const sz of [-1, 1]) {
        pos.push(x, y - w * 0.28, sz * w / 2);
        col.push(c.r, c.g, c.b);
      }
      pos.push(x, y + 0.015, 0);
      col.push(c.r * 0.7, c.g * 0.7, c.b * 0.7);
    }
    for (let i = 0; i < N; i++) {
      const o = i * 3, n = o + 3;
      idx.push(o, n, o + 2, n, n + 2, o + 2, o + 2, n + 2, o + 1, n + 2, n + 1, o + 1);
    }
    const frond = new THREE.BufferGeometry();
    frond.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    frond.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    frond.setIndex(idx);
    frond.computeVertexNormals();
    this.palmAssets = {
      frond,
      frondMat: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, side: THREE.DoubleSide }),
      ringGeo: new THREE.CylinderGeometry(1, 1, 1, 10),
      trunkMats: [0x8b5a2b, 0x7a4d24].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.95 })),
      nutGeo: new THREE.SphereGeometry(0.11, 10, 8),
      nutMat: new THREE.MeshStandardMaterial({ color: 0x4a2f16, roughness: 0.8 }),
      budGeo: new THREE.ConeGeometry(0.1, 0.35, 8),
    };
    return this.palmAssets;
  }

  buildPalm(x, z, th, rnd) {
    const A = this.getPalmAssets();
    const palm = new THREE.Group();
    const lean = (rnd() - 0.5) * 0.5;
    const segs = 10, h = th / segs;
    const off = (t) => lean * t * t;
    for (let i = 0; i < segs; i++) {
      const t0 = i / segs, t1 = (i + 1) / segs;
      const rBot = 0.2 - 0.07 * t0 + (i === 0 ? 0.06 : 0);
      const rTop = 0.2 - 0.07 * t1;
      const seg = new THREE.Mesh(A.ringGeo, A.trunkMats[i % 2]);
      seg.scale.set((rBot + rTop) / 2, h * 1.02, (rBot + rTop) / 2);
      seg.position.set(off((t0 + t1) / 2), (i + 0.5) * h, 0);
      seg.rotation.z = -(off(t1) - off(t0)) / h;
      seg.castShadow = seg.receiveShadow = true;
      palm.add(seg);
    }
    const top = new THREE.Group();
    top.position.set(off(1), th, 0);
    palm.add(top);
    const bud = new THREE.Mesh(A.budGeo, A.frondMat);
    bud.position.y = 0.15;
    top.add(bud);
    const n = 9;
    for (let k = 0; k < n; k++) {
      const f = new THREE.Mesh(A.frond, A.frondMat);
      f.scale.setScalar(0.85 + rnd() * 0.35);
      f.rotation.y = (k / n) * Math.PI * 2 + rnd() * 0.3;
      f.rotation.z = (rnd() - 0.5) * 0.35 + (k % 2 ? 0.15 : -0.1);
      f.position.y = 0.05;
      f.castShadow = true;
      top.add(f);
    }
    for (let k = 0; k < 4; k++) {
      const nut = new THREE.Mesh(A.nutGeo, A.nutMat);
      const a = (k / 4) * Math.PI * 2 + rnd();
      nut.position.set(Math.cos(a) * 0.17, -0.12 - rnd() * 0.08, Math.sin(a) * 0.17);
      nut.castShadow = true;
      top.add(nut);
    }
    palm.position.set(x, 0, z);
    palm.rotation.y = rnd() * Math.PI * 2;
    this.scene.add(palm);
    (this.palms = this.palms || []).push(top);
  }

  buildIsland() {
    const sc = this.scene;

    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(280, 32, 16),
      new THREE.ShaderMaterial({
        side: THREE.BackSide, depthWrite: false, fog: false,
        uniforms: {
          top: { value: new THREE.Color(0x2f86d6) },
          mid: { value: new THREE.Color(0x8fd3ff) },
          bot: { value: new THREE.Color(0xfff1d6) },
        },
        vertexShader: 'varying float h; void main(){ h = normalize(position).y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
        fragmentShader: 'uniform vec3 top; uniform vec3 mid; uniform vec3 bot; varying float h; void main(){ vec3 c = h > 0.0 ? mix(mid, top, pow(h, 0.6)) : bot; gl_FragColor = vec4(c, 1.0); }',
      })
    );
    sky.renderOrder = -1;
    sc.add(sky);
    sc.background = new THREE.Color(0x8fd3ff);
    sc.fog = new THREE.Fog(0xbfe6ff, 70, 260);

    sc.add(new THREE.HemisphereLight(0xdff3ff, 0xc9b27a, 0.9));
    const sun = new THREE.DirectionalLight(0xfff0c8, 2.6);
    sun.position.set(30, 60, 20);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 1, far: 140 });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    sc.add(sun);

    const cv = document.createElement('canvas');
    cv.width = cv.height = 256;
    const g = cv.getContext('2d');
    g.fillStyle = '#7fb5d6';
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 160; i++) {
      g.strokeStyle = `rgba(255,255,255,${0.05 + Math.random() * 0.15})`;
      g.lineWidth = 1 + Math.random() * 2;
      const x = Math.random() * 256, y = Math.random() * 256, w = 10 + Math.random() * 30;
      g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + w / 2, y - 4, x + w, y); g.stroke();
    }
    const waterTex = new THREE.CanvasTexture(cv);
    waterTex.colorSpace = THREE.SRGBColorSpace;
    waterTex.wrapS = waterTex.wrapT = THREE.RepeatWrapping;
    waterTex.repeat.set(120, 120);
    waterTex.anisotropy = 8;
    this.waterTex = waterTex;

    const water = new THREE.Mesh(
      new THREE.PlaneGeometry(1200, 1200),
      new THREE.MeshStandardMaterial({
        color: 0x2aa6d8, map: waterTex, roughness: 0.15, metalness: 0.2,
        transparent: true, opacity: 0.88,
      })
    );
    water.rotation.x = -Math.PI / 2;
    water.position.y = -1.2;
    water.receiveShadow = true;
    sc.add(water);

    const foam = new THREE.Mesh(
      new THREE.RingGeometry(21, 24.5, 48),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.45, depthWrite: false })
    );
    foam.rotation.x = -Math.PI / 2;
    foam.position.y = -1.17;
    sc.add(foam);
    this.foam = foam;

    const sand = 0xe8d9a0, grass = 0x4fa65a, rock = 0x7d7d85;
    this.addBox('islandBase', 0, -2, 0, 30, 4, 30, sand);
    this.addBox('islandBase2', 0, -2, 0, 38, 3.2, 22, sand);
    this.addBox('islandBase3', 0, -2, -2, 22, 3.2, 38, sand);
    this.addBox('plateau1', 0, 0.25, -11, 16, 0.5, 9, grass);
    this.addBox('plateau2', 0, 0.75, -13, 9, 1.5, 5, grass);
    this.addBox('plateau3', 0, 1.6, -14, 4, 3.2, 3, rock);

    let s = 11;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const trunkMat = 0x8b5a2b, leaf = 0x2e8b3d;
    let placed = 0, tries = 0;
    while (placed < 14 && tries < 400) {
      tries++;
      const x = (rnd() - 0.5) * 28, z = (rnd() - 0.5) * 28;
      if (Math.hypot(x, z) < 6) continue;
      if (Math.abs(x) < 9 && z < -6 && z > -17) continue;
      const th = 3.5 + rnd() * 2.5;
      for (const m of [
        this.addBox('trunk', x, th / 2, z, 0.4, th, 0.4, trunkMat),
        this.addBox('leafA', x, th + 0.1, z, 3.4, 0.15, 0.7, leaf),
        this.addBox('leafB', x, th + 0.1, z, 0.7, 0.15, 3.4, leaf),
        this.addBox('leafC', x, th + 0.3, z, 1.2, 0.3, 1.2, leaf),
      ]) m.visible = false;
      this.buildPalm(x, z, th, rnd);
      placed++;
    }
    for (let k = 0; k < 10; k++) {
      const a = rnd() * Math.PI * 2, r = 6 + rnd() * 10;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (Math.abs(x) < 9 && z < -6 && z > -17) continue;
      const sz = 0.8 + rnd() * 1.6;
      this.addBox('rock', x, sz / 2, z, sz * 1.3, sz, sz, rock);
    }
  }

  buildMirror() {
    const w = 2, h = 2.4, x = 0, y = 1.5, z = -3.5;
    this.addBox('mirrorFrame', x, y, z - 0.06, w + 0.2, h + 0.2, 0.08, 0x2b2b30);
    this.addBox('mirrorBase', x, 0.15, z - 0.2, w + 0.5, 0.3, 0.4, 0x2b2b30);
    this.mirror = new Reflector(new THREE.PlaneGeometry(w, h), {
      textureWidth: 1024, textureHeight: 1024, color: 0xcccccc,
    });
    this.mirror.position.set(x, y, z);
    this.scene.add(this.mirror);
    const orig = this.mirror.onBeforeRender;
    this.mirror.onBeforeRender = (...args) => {
      this.headMesh.visible = true;
      orig.apply(this.mirror, args);
      this.headMesh.visible = false;
    };
  }

  hitsAnything(c, r) {
    const p = new THREE.Vector3();
    for (const b of this.colliders) {
      p.copy(c).clamp(b.min, b.max);
      if (p.distanceToSquared(c) < r * r) return true;
    }
    return false;
  }

  handBlocked(from, to, r) {
    const dist = from.distanceTo(to);
    const steps = Math.max(1, Math.ceil(dist / 0.03));
    const p = new THREE.Vector3();
    for (let i = 0; i <= steps; i++) {
      p.lerpVectors(from, to, i / steps);
      if (this.hitsAnything(p, r)) return true;
    }
    return false;
  }

  resolveSphere(center, r, onPush) {
    for (let it = 0; it < 4; it++) {
      let any = false;
      for (const b of this.colliders) {
        const p = center.clone().clamp(b.min, b.max);
        const d = center.distanceTo(p);
        if (d >= r) continue;
        let n, depth;
        if (d > 1e-6) {
          n = new THREE.Vector3().subVectors(center, p).divideScalar(d);
          depth = r - d;
        } else {
          const faces = [
            [center.x - b.min.x, new THREE.Vector3(-1, 0, 0)],
            [b.max.x - center.x, new THREE.Vector3(1, 0, 0)],
            [center.y - b.min.y, new THREE.Vector3(0, -1, 0)],
            [b.max.y - center.y, new THREE.Vector3(0, 1, 0)],
            [center.z - b.min.z, new THREE.Vector3(0, 0, -1)],
            [b.max.z - center.z, new THREE.Vector3(0, 0, 1)]
          ].sort((a, c) => a[0] - c[0])[0];
          n = faces[1].clone();
          depth = faces[0] + r;
        }
        const push = n.clone().multiplyScalar(depth);
        center.add(push);
        if (onPush) onPush(n, push);
        any = true;
      }
      if (!any) break;
    }
  }

  // Pushes the whole rig so head and chest spheres are never inside a surface.
  resolveBody() {
    const M = CONFIG.move;
    const onPush = (n, push) => {
      this.rig.position.add(push);
      const vn = this.velocity.dot(n);
      if (vn < 0) this.velocity.addScaledVector(n, -vn);
      if (n.y > 0.6) this.grounded = true;
    };
    for (let k = 0; k < 3; k++) {
      this.rig.updateMatrixWorld(true);
      const head = new THREE.Vector3();
      this.camera.getWorldPosition(head);
      const chest = head.clone().add(new THREE.Vector3(0, -M.chestDrop, 0));
      const before = this.rig.position.clone();
      this.resolveSphere(head, M.headRadius, onPush);
      this.rig.updateMatrixWorld(true);
      this.camera.getWorldPosition(head);
      chest.copy(head).add(new THREE.Vector3(0, -M.chestDrop, 0));
      this.resolveSphere(chest, M.chestRadius, onPush);
      if (before.distanceToSquared(this.rig.position) < 1e-10) break;
    }
  }

  update(dt) {
    dt = Math.min(dt, 0.05);
    const M = CONFIG.move;
    if (!this.renderer.xr.isPresenting) this.camera.position.set(0, 1.6, 0);

    this.rig.updateMatrixWorld(true);
    this.hands.forEach((c, i) => c.getWorldPosition(this.tmp[i]));
    if (!this.started) {
      this.hands.forEach((c, i) => this.last[i].copy(this.tmp[i]));
      this.started = true;
    }

    const move = new THREE.Vector3();
    let touching = false;
    let n = 0;
    for (let i = 0; i < 2; i++) {
      if (this.handBlocked(this.last[i], this.tmp[i], M.handRadius)) {
        move.sub(new THREE.Vector3().subVectors(this.tmp[i], this.last[i]));
        touching = true;
        n++;
      }
    }

    if (touching) {
      move.divideScalar(n);
      this.rig.position.add(move);
      this.history.push(move.clone().divideScalar(Math.max(dt, 1e-4)).multiplyScalar(M.pushMultiplier));
      if (this.history.length > M.smoothFrames) this.history.shift();
      this.velocity.set(0, 0, 0);
      for (const v of this.history) this.velocity.add(v);
      this.velocity.divideScalar(this.history.length);
    } else {
      this.history.length = 0;
      this.velocity.y -= M.gravity * dt;
      this.velocity.multiplyScalar(1 - M.airDrag * dt);
    }
    if (this.velocity.length() > M.maxSpeed) this.velocity.setLength(M.maxSpeed);

    this.grounded = false;
    this.resolveBody();
    const total = this.velocity.length() * dt;
    const steps = Math.max(1, Math.ceil(total / 0.05));
    for (let s = 0; s < steps; s++) {
      this.rig.position.addScaledVector(this.velocity, dt / steps);
      this.resolveBody();
    }

    if (this.grounded && !touching) {
      const f = Math.exp(-M.groundFriction * dt);
      this.velocity.x *= f;
      this.velocity.z *= f;
      if (Math.hypot(this.velocity.x, this.velocity.z) < 0.15) { this.velocity.x = 0; this.velocity.z = 0; }
    }

    if (this.rig.position.y < -4) {
      this.rig.position.set(CONFIG.spawn.x, CONFIG.spawn.y, CONFIG.spawn.z);
      this.velocity.set(0, 0, 0);
    }

    this.rig.updateMatrixWorld(true);
    const visHands = [];
    this.hands.forEach((c, i) => {
      c.getWorldPosition(this.last[i]);
      const vis = this.last[i].clone();
      this.resolveSphere(vis, M.handRadius, null);
      visHands.push(vis);
    });
    const head = new THREE.Vector3();
    this.camera.getWorldPosition(head);
    this.updateFingers(dt);
    this.updatePlayerModel(head, visHands);
  }
}
