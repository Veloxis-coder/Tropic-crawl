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
    const fur = new THREE.MeshStandardMaterial({ color: 0x3a3a42, roughness: 0.95 });
    const chestMat = new THREE.MeshStandardMaterial({ color: 0x4a4a55, roughness: 0.95 });
    const faceMat = new THREE.MeshStandardMaterial({ color: 0x8a7a6a, roughness: 0.9 });
    const white = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const black = new THREE.MeshBasicMaterial({ color: 0x000000 });
    this.model = new THREE.Group();
    this.scene.add(this.model);

    this.headMesh = new THREE.Mesh(new THREE.SphereGeometry(0.14, 24, 16), fur);
    const muzzle = new THREE.Mesh(new THREE.SphereGeometry(0.075, 16, 12), faceMat);
    muzzle.position.set(0, -0.04, -0.1);
    muzzle.scale.set(1.2, 0.85, 0.8);
    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.03, 0.05), fur);
    brow.position.set(0, 0.045, -0.12);
    this.headMesh.add(muzzle, brow);
    for (const sx of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.02, 10, 8), white);
      eye.position.set(sx * 0.05, 0.015, -0.125);
      const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.01, 8, 6), black);
      pupil.position.set(sx * 0.05, 0.015, -0.14);
      const nostril = new THREE.Mesh(new THREE.SphereGeometry(0.008, 8, 6), black);
      nostril.position.set(sx * 0.02, -0.03, -0.17);
      this.headMesh.add(eye, pupil, nostril);
    }

    this.torso = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), chestMat);
    this.torso.scale.set(0.19, 0.3, 0.12);
    this.shoulders = [0, 1].map(() => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.055, 16, 12), fur);
      this.model.add(m);
      return m;
    });
    this.model.add(this.headMesh, this.torso);

    this.handMeshes = [0, 1].map((i) => {
      const mat = new THREE.MeshStandardMaterial({ color: i === 0 ? 0x4c80ff : 0xff6650, roughness: 0.8 });
      const grp = new THREE.Group();
      const side = i === 0 ? -1 : 1;
      grp.add(new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.025, 0.08), mat));
      [0.055, 0.06].forEach((L, k) => {
        const f = new THREE.Mesh(new THREE.CapsuleGeometry(0.0115, L, 4, 8), mat);
        f.rotation.x = Math.PI / 2;
        f.position.set((k - 0.5) * 0.028, 0, -0.04 - L / 2);
        grp.add(f);
      });
      const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.012, 0.035, 4, 8), mat);
      thumb.rotation.set(Math.PI / 2, 0, side * 0.9);
      thumb.position.set(-side * 0.045, 0, -0.02);
      grp.add(thumb);
      this.model.add(grp);
      return grp;
    });

    this.headMesh.visible = false;

    const armGeo = new THREE.CylinderGeometry(0.032, 0.026, 1, 12);
    this.arms = [0, 1].map(() => {
      const a = new THREE.Mesh(armGeo, fur);
      this.model.add(a);
      return a;
    });
    this.model.traverse((o) => { if (o.isMesh) o.castShadow = true; });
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
      const shoulder = new THREE.Vector3(side * 0.2, 0.1, 0).applyQuaternion(yawQ).add(chest);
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

    // Visual-only foam ring around the island (no collider)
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
      this.addBox('trunk', x, th / 2, z, 0.4, th, 0.4, trunkMat);
      this.addBox('leafA', x, th + 0.1, z, 3.4, 0.15, 0.7, leaf);
      this.addBox('leafB', x, th + 0.1, z, 0.7, 0.15, 3.4, leaf);
      this.addBox('leafC', x, th + 0.3, z, 1.2, 0.3, 1.2, leaf);
      // Visual-only extras: diagonal fronds and coconuts
      for (const ry of [Math.PI / 4, -Math.PI / 4]) {
        const f = this.addBox('frond', x, th + 0.05, z, 3.0, 0.1, 0.6, leaf, false);
        f.rotation.y = ry;
      }
      this.addBox('coconut', x + 0.25, th - 0.15, z, 0.22, 0.22, 0.22, 0x5a3b1e, false);
      this.addBox('coconut', x - 0.2, th - 0.15, z + 0.2, 0.22, 0.22, 0.22, 0x5a3b1e, false);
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
    this.updatePlayerModel(head, visHands);
  }
}
