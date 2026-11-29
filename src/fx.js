// 特效：纸屑粒子、阵亡后揉成的纸团、墨渍贴花、落点标记、技能特效、飘字、镜头震动。
import * as THREE from 'three';
import { crumpleGeometry } from './art.js';
import { TEAM_INFO } from './config.js';

const MAX_PARTS = 900, MAX_BALLS = 150, MAX_DECALS = 90, MAX_MARKERS = 20;
const PAPER = ['#ffffff', '#f3efe4', '#e6e0d2'];

export class FX {
  constructor(scene, T) {
    this.scene = scene;
    this.T = T;
    this.dummy = new THREE.Object3D();
    this.tmp = new THREE.Color();
    this.tmpV = new THREE.Vector3();
    this.shakeAmp = 0;
    this.shakeOn = true; // 设置里可以关掉画面震动
    this.colorDirty = false;
    this.time = 0;
    this.anims = [];
    this.flatGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.planeGeo = new THREE.PlaneGeometry(1, 1);

    // --- 纸屑
    this.pMesh = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }),
      MAX_PARTS,
    );
    this.pMesh.frustumCulled = false;
    this.pMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.pMesh.count = MAX_PARTS;
    this.parts = [];
    for (let i = 0; i < MAX_PARTS; i++) {
      this.parts.push({ on: false, i });
      this.pMesh.setColorAt(i, this.tmp.set('#ffffff'));
    }
    this.pCursor = 0;
    scene.add(this.pMesh);

    // --- 纸团（阵亡的单位）
    this.ballGeo = crumpleGeometry(1, 1, 3);
    this.ballMats = [0, 1].map(t => new THREE.MeshLambertMaterial({ color: new THREE.Color('#ffffff').lerp(new THREE.Color(TEAM_INFO[t].main), 0.42), flatShading: true }));
    this.balls = [];
    for (let i = 0; i < MAX_BALLS; i++) {
      const m = new THREE.Mesh(this.ballGeo, this.ballMats[0]);
      m.castShadow = true;
      m.visible = false;
      scene.add(m);
      this.balls.push({ mesh: m, on: false, rest: true });
    }
    this.ballCursor = 0;

    // --- 墨渍贴花
    this.decals = [];
    for (let i = 0; i < MAX_DECALS; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: T.splats[i % T.splats.length], transparent: true, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
      });
      const m = new THREE.Mesh(this.flatGeo, mat);
      m.visible = false;
      m.renderOrder = 2;
      scene.add(m);
      this.decals.push(m);
    }
    this.decalCursor = 0;

    // --- 落点 / 目标标记
    this.markers = [];
    for (let i = 0; i < MAX_MARKERS; i++) {
      const mat = new THREE.MeshBasicMaterial({ map: T.markerX, transparent: true, depthWrite: false, opacity: 0 });
      const m = new THREE.Mesh(this.flatGeo, mat);
      m.visible = false;
      m.renderOrder = 5;
      scene.add(m);
      this.markers.push({ mesh: m, on: false, t: 0, dur: 1, r: 1, from: 1.35, follow: null });
    }
    this.mCursor = 0;

    // --- 技能道具
    this.eraserPool = [];
    this.staplerPool = [];
    this.boxBody = new THREE.BoxGeometry(1, 0.42, 1.4);
    this.boxSleeve = new THREE.BoxGeometry(1.02, 0.9, 1.42);
    this.boxBase = new THREE.BoxGeometry(2.4, 0.22, 1.1);
    this.boxArm = new THREE.BoxGeometry(2.6, 0.42, 1.1);
    this.mWhite = new THREE.MeshLambertMaterial({ color: '#fbf8f1' });
    this.mPink = new THREE.MeshLambertMaterial({ color: '#f08a9b' });
    this.mDark = new THREE.MeshLambertMaterial({ color: '#3a3f47' });
    this.mRed = new THREE.MeshLambertMaterial({ color: '#ee574c' });

    // --- 飘字
    this.labels = [];
    const box = document.getElementById('labels');
    for (let i = 0; i < 12; i++) {
      const el = document.createElement('div');
      el.className = 'flabel';
      el.style.display = 'none';
      box.appendChild(el);
      this.labels.push({ el, on: false, t: 0, x: 0, y: 0, z: 0 });
    }
  }

  /* ---------- 纸屑 ---------- */
  spawnPart(x, y, z, o, color) {
    let p = null;
    for (let k = 0; k < MAX_PARTS; k++) {
      const i = (this.pCursor + k) % MAX_PARTS;
      if (!this.parts[i].on) { p = this.parts[i]; this.pCursor = (i + 1) % MAX_PARTS; break; }
    }
    if (!p) return;
    const a = Math.random() * Math.PI * 2, sp = o.speed * (0.4 + Math.random() * 0.8), sp2 = o.spread || 0.3;
    p.on = true; p.landed = false; p.life = 0;
    p.x = x + (Math.random() - 0.5) * sp2; p.y = y + (Math.random() - 0.5) * sp2; p.z = z + (Math.random() - 0.5) * sp2;
    p.vx = Math.cos(a) * sp; p.vz = Math.sin(a) * sp; p.vy = (o.up || 2) * (0.5 + Math.random() * 0.9);
    p.rx = Math.random() * 6.28; p.ry = Math.random() * 6.28; p.rz = Math.random() * 6.28;
    p.wx = (Math.random() - 0.5) * 14; p.wy = (Math.random() - 0.5) * 14; p.wz = (Math.random() - 0.5) * 14;
    p.size = o.size * (0.7 + Math.random() * 0.7);
    p.max = o.life * (0.8 + Math.random() * 0.5);
    p.sway = (Math.random() - 0.5) * 2.4;
    p.ph = Math.random() * 6.28;
    this.pMesh.setColorAt(p.i, this.tmp.set(color));
    this.colorDirty = true;
  }

  burst(x, y, z, o) {
    for (let i = 0; i < o.count; i++) this.spawnPart(x, y, z, o, o.colors[i % o.colors.length]);
  }

  hitSpark(x, z) {
    this.burst(x, 0.9, z, { count: 5, colors: ['#ffffff', '#fff3b0'], speed: 2.6, up: 2.2, size: 0.07, life: 0.45, spread: 0.25 });
  }

  arrowPuff(x, z) {
    this.burst(x, 0.3, z, { count: 3, colors: PAPER, speed: 1.8, up: 2, size: 0.06, life: 0.4, spread: 0.15 });
  }

  death(x, z, team, size) {
    const T = TEAM_INFO[team];
    this.burst(x, 0.7, z, { count: 10, colors: [T.main, T.light, '#ffffff'], speed: 3, up: 4.5, size: 0.13, life: 5, spread: 0.5 });
    this.ball(x, z, size, team);
  }

  boom(x, z, team) {
    const T = TEAM_INFO[team];
    this.splat(x, z, T.ink, 2.1 + Math.random() * 0.9);
    this.burst(x, 0.3, z, { count: 18, colors: PAPER, speed: 5, up: 6, size: 0.2, life: 1.0, spread: 0.3 });
    this.burst(x, 0.3, z, { count: 9, colors: [T.ink, T.dark, '#1c2230'], speed: 7, up: 5, size: 0.11, life: 3.5, spread: 0.2 });
    this.shake(0.16);
  }

  blobSplat(x, z, team) {
    const T = TEAM_INFO[team];
    this.splat(x, z, T.ink, 1.0 + Math.random() * 0.5);
    this.burst(x, 0.3, z, { count: 7, colors: PAPER, speed: 3.5, up: 3.5, size: 0.13, life: 0.7, spread: 0.2 });
  }

  spawnInk(x, z, team) {
    this.burst(x, 0.6, z, { count: 11, colors: [TEAM_INFO[team].main, '#ffffff', TEAM_INFO[team].light], speed: 2.6, up: 3.2, size: 0.09, life: 0.9, spread: 0.8 });
  }

  /* ---------- 纸团 ---------- */
  ball(x, z, size, team, kick = 1) {
    const b = this.balls[this.ballCursor++ % MAX_BALLS];
    b.on = true; b.rest = false; b.size = size;
    b.x = x; b.y = 0.5 + size; b.z = z;
    b.vx = (Math.random() - 0.5) * 3.5 * kick; b.vz = (Math.random() - 0.5) * 3.5 * kick; b.vy = (4.2 + Math.random() * 2.5) * kick;
    b.wx = (Math.random() - 0.5) * 12; b.wy = (Math.random() - 0.5) * 12; b.wz = (Math.random() - 0.5) * 12;
    b.mesh.material = this.ballMats[team];
    b.mesh.scale.setScalar(size);
    b.mesh.rotation.set(Math.random() * 6, Math.random() * 6, 0);
    b.mesh.position.set(b.x, b.y, b.z);
    b.mesh.visible = true;
  }

  /* ---------- 贴花 / 标记 / 飘字 / 震动 ---------- */
  splat(x, z, color, size) {
    const m = this.decals[this.decalCursor++ % MAX_DECALS];
    m.material.color.set(color);
    m.position.set(x, 0.014 + (this.decalCursor % 40) * 0.0006, z);
    m.rotation.set(0, Math.random() * Math.PI * 2, 0);
    m.scale.set(size, 1, size * (0.8 + Math.random() * 0.4));
    m.visible = true;
  }

  marker(x, z, color, { follow = null, r = 1.1, dur = 0.9, tex = 'markerX', from = 1.35 } = {}) {
    const m = this.markers[this.mCursor++ % MAX_MARKERS];
    m.on = true; m.t = 0; m.dur = dur; m.follow = follow; m.r = r; m.from = from;
    m.mesh.material.map = this.T[tex];
    m.mesh.material.color.set(color);
    m.mesh.material.opacity = 0.95;
    m.mesh.rotation.set(0, Math.random() * 0.6 - 0.3, 0);
    m.mesh.visible = true;
  }

  // 扩散的圆环（技能落点、升级、冲锋结束）
  ring(x, z, r, color = '#f6c445', dur = 0.6) {
    this.marker(x, z, color, { r, dur, tex: 'ringSketch', from: 0.3 });
  }

  label(text, x, y, z, color = '#2b2521') {
    let L = this.labels.find(l => !l.on);
    if (!L) L = this.labels[0];
    L.on = true; L.t = 0; L.x = x; L.y = y; L.z = z;
    L.el.textContent = text;
    L.el.style.color = color;
    L.el.style.opacity = '1';
    L.el.style.display = 'block';
  }

  shake(a) { if (this.shakeOn) this.shakeAmp = Math.max(this.shakeAmp, a); }

  /* ---------- 技能特效 ---------- */
  getEraser() {
    if (this.eraserPool.length) return this.eraserPool.pop();
    const g = new THREE.Group();
    const a = new THREE.Mesh(this.boxBody, this.mWhite);
    a.position.y = 0.21;
    const b = new THREE.Mesh(this.boxSleeve, this.mPink);
    b.position.y = 0.87;
    a.castShadow = b.castShadow = true;
    g.add(a, b);
    this.scene.add(g);
    return g;
  }

  getStapler() {
    if (this.staplerPool.length) return this.staplerPool.pop();
    const g = new THREE.Group();
    const base = new THREE.Mesh(this.boxBase, this.mDark);
    base.position.y = 0.11;
    base.castShadow = true;
    const top = new THREE.Mesh(this.boxArm, this.mRed);
    top.position.set(0.15, 0.5, 0);
    top.rotation.z = -0.1;
    top.castShadow = true;
    g.add(base, top);
    this.scene.add(g);
    return g;
  }

  // 会慢慢消失的一次性贴花
  decalOnce(x, z, tex, color, size, life) {
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, color, opacity: 0.9, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    const m = new THREE.Mesh(this.flatGeo, mat);
    m.position.set(x, 0.058, z);
    m.rotation.y = Math.random() * 6.28;
    m.scale.set(size, 1, size);
    m.renderOrder = 3;
    this.scene.add(m);
    this.anims.push({
      mesh: m, t: 0, dur: life,
      step: k => { mat.opacity = k < 0.75 ? 0.9 : 0.9 * (1 - (k - 0.75) / 0.25); return true; },
      done: () => { this.scene.remove(m); mat.dispose(); },
    });
  }

  // 橡皮擦：从 A 扫到 B，留下一道擦痕
  eraser(x0, z0, x1, z1, width, dur = 0.5) {
    const mesh = this.getEraser();
    mesh.visible = true;
    mesh.scale.set(width, 1, 1);
    const len = Math.hypot(x1 - x0, z1 - z0);
    const mat = new THREE.MeshBasicMaterial({ map: this.T.streak, transparent: true, depthWrite: false, opacity: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const st = new THREE.Mesh(this.flatGeo, mat);
    st.position.set((x0 + x1) / 2, 0.045, (z0 + z1) / 2);
    st.rotation.y = Math.atan2(x1 - x0, z1 - z0);
    st.scale.set(width, 1, len + 1.6);
    st.renderOrder = 2;
    this.scene.add(st);
    const ang = st.rotation.y;
    this.anims.push({
      mesh, t: 0, dur,
      step: k => {
        const e = 1 - Math.pow(1 - k, 2);
        mesh.position.set(x0 + (x1 - x0) * e, 0.02 + Math.abs(Math.sin(k * Math.PI * 3)) * 0.16, z0 + (z1 - z0) * e);
        mesh.rotation.y = ang + Math.sin(k * Math.PI * 3) * 0.12;
        if (Math.random() < 0.6) this.burst(mesh.position.x, 0.2, mesh.position.z, { count: 2, colors: PAPER, speed: 2, up: 2.5, size: 0.08, life: 0.7, spread: 0.6 });
        return true;
      },
      done: () => { mesh.visible = false; this.eraserPool.push(mesh); },
    });
    this.anims.push({
      mesh: st, t: 0, dur: 6,
      step: k => { mat.opacity = k < 0.7 ? 0.6 : 0.6 * (1 - (k - 0.7) / 0.3); return true; },
      done: () => { this.scene.remove(st); mat.dispose(); },
    });
  }

  // 订书机：从天而降砸一下，再飞走
  stapler(x, z) {
    const g = this.getStapler();
    g.visible = true;
    g.position.set(x, 9, z);
    g.rotation.set(0, Math.random() * 6, 0);
    let hit = false;
    this.anims.push({
      mesh: g, t: 0, dur: 0.8,
      step: (k, a) => {
        if (a.t < 0.2) {
          const q = a.t / 0.2;
          g.position.y = 9 * (1 - q * q);
        } else {
          if (!hit) {
            hit = true;
            this.shake(0.3);
            this.burst(x, 0.3, z, { count: 22, colors: PAPER, speed: 6, up: 4, size: 0.18, life: 1.0, spread: 1.2 });
            this.decalOnce(x, z, this.T.staple, '#3a3f47', 3.0, 9);
          }
          const q = Math.max(0, (a.t - 0.35) / 0.45);
          g.position.y = q * q * 12;
          g.position.x = x + q * 7;
          g.rotation.z = -q * 0.6;
        }
        return true;
      },
      done: () => { g.visible = false; this.staplerPool.push(g); },
    });
  }

  // 英雄挥砍的弧光（始终正对镜头）
  slash(x, z, dx, dz, face) {
    const mat = new THREE.MeshBasicMaterial({ map: this.T.slash, transparent: true, depthWrite: false, color: 0xfff2b0, opacity: 0.95 });
    const m = new THREE.Mesh(this.planeGeo, mat);
    m.position.set(x + dx * 0.9, 1.6, z + dz * 0.9);
    m.rotation.z = face > 0 ? 0 : Math.PI;
    m.renderOrder = 8;
    this.scene.add(m);
    this.anims.push({
      mesh: m, t: 0, dur: 0.2, billboard: true,
      step: k => { const s = 2.4 + k * 2.2; m.scale.set(s, s, 1); mat.opacity = 0.95 * (1 - k); return true; },
      done: () => { this.scene.remove(m); mat.dispose(); },
    });
  }

  /* ---------- 英雄技能特效 ---------- */
  // 一块慢慢淡出的半透明色块：墨雨、满页荧光、胶带
  area(x, z, r, color, dur, tex = 'soft', opacity = 0.5) {
    const map = tex === 'splat' ? this.T.splats[1] : this.T[tex];
    const mat = new THREE.MeshBasicMaterial({
      map, transparent: true, depthWrite: false, color, opacity,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    const m = new THREE.Mesh(this.flatGeo, mat);
    m.position.set(x, 0.04, z);
    m.rotation.y = Math.random() * 6.28;
    const s = r * (tex === 'soft' ? 2.3 : 2.2);
    m.scale.set(s, 1, s * 0.92);
    m.renderOrder = 2;
    this.scene.add(m);
    this.anims.push({
      mesh: m, t: 0, dur,
      step: k => { mat.opacity = k < 0.8 ? opacity : opacity * (1 - (k - 0.8) / 0.2); return true; },
      done: () => { this.scene.remove(m); mat.dispose(); },
    });
  }

  // 荧光跑道：从 A 到 B 的一道荧光笔痕迹
  lane(x0, z0, x1, z1, w, dur, color = '#d6f45a') {
    const mat = new THREE.MeshBasicMaterial({
      map: this.T.streak, transparent: true, depthWrite: false, color, opacity: 0.6,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    const m = new THREE.Mesh(this.flatGeo, mat);
    const len = Math.hypot(x1 - x0, z1 - z0);
    m.position.set((x0 + x1) / 2, 0.045, (z0 + z1) / 2);
    m.rotation.y = Math.atan2(x1 - x0, z1 - z0);
    m.scale.set(w, 1, len + w * 0.6);
    m.renderOrder = 2;
    this.scene.add(m);
    this.anims.push({
      mesh: m, t: 0, dur,
      // 荧光是一笔画出来的：前 0.15 秒从英雄脚下“划”到终点
      step: (k, a) => {
        const q = Math.min(1, a.t / 0.15), e = 1 - Math.pow(1 - q, 2);
        m.scale.set(w * Math.max(0.05, e), 1, (len + w * 0.6) * Math.max(0.05, e));
        mat.opacity = k < 0.8 ? 0.6 : 0.6 * (1 - (k - 0.8) / 0.2);
        return true;
      },
      done: () => { this.scene.remove(m); mat.dispose(); },
    });
  }

  // 治疗：飘一个绿色的数字，撒一点荧光
  heal(x, z, amount) {
    this.label(`+${amount}`, x, 2.3, z, '#2f8f57');
    this.healSpark(x, z, 0.4);
  }

  healSpark(x, z, r) {
    this.burst(x, 0.5, z, { count: r > 1 ? 10 : 5, colors: ['#c8f04a', '#ffffff', '#9fe22f'], speed: 1.6, up: 3.2, size: 0.1, life: 0.8, spread: r * 1.6 });
  }

  // 墨雨：从天上落下一把铅笔，砸在地上溅起纸屑
  rainDrop(x, z, r) {
    this.burst(x, 6.5, z, { count: 12, colors: ['#f2b632', '#2d2a2e', '#e6c79a'], speed: 0.3, up: -2, size: 0.1, life: 1.3, spread: r * 1.7 });
    this.burst(x, 0.25, z, { count: 3, colors: PAPER, speed: 2.5, up: 2.4, size: 0.07, life: 0.5, spread: r * 1.6 });
  }

  clear() {
    for (const p of this.parts) p.on = false;
    for (const b of this.balls) { b.on = false; b.mesh.visible = false; }
    for (const d of this.decals) d.visible = false;
    for (const m of this.markers) { m.on = false; m.mesh.visible = false; m.follow = null; }
    for (const l of this.labels) { l.on = false; l.el.style.display = 'none'; }
    for (const a of this.anims) if (a.done) a.done(a);
    this.anims.length = 0;
    this.shakeAmp = 0;
    this.decalCursor = 0;
  }

  /* ---------- 每帧 ---------- */
  update(dt, camera) {
    this.time += dt;
    const d = this.dummy;

    for (const p of this.parts) {
      if (!p.on) continue;
      p.life += dt;
      if (p.life >= p.max) {
        p.on = false;
        d.position.set(0, -50, 0); d.rotation.set(0, 0, 0); d.scale.set(0.001, 0.001, 0.001); d.updateMatrix();
        this.pMesh.setMatrixAt(p.i, d.matrix);
        continue;
      }
      if (!p.landed) {
        p.vy -= 9.5 * dt;
        const dr = Math.max(0, 1 - 1.6 * dt);
        p.vx *= dr; p.vz *= dr;
        p.x += (p.vx + Math.sin(p.life * 7 + p.ph) * p.sway) * dt;
        p.z += p.vz * dt;
        p.y += p.vy * dt;
        p.rx += p.wx * dt; p.ry += p.wy * dt; p.rz += p.wz * dt;
        if (p.y <= 0.012) {
          p.y = 0.012 + (p.i % 9) * 0.0012;
          p.landed = true;
          p.rx = Math.atan2(Math.sin(p.rx), Math.cos(p.rx));
          p.rz = Math.atan2(Math.sin(p.rz), Math.cos(p.rz));
        }
      } else {
        const k = Math.min(1, dt * 12);
        p.rx += (-Math.PI / 2 - p.rx) * k;
        p.rz += (0 - p.rz) * k;
      }
      const f = p.life > p.max * 0.75 ? 1 - (p.life - p.max * 0.75) / (p.max * 0.25) : 1;
      const s = p.size * Math.max(0.001, f);
      d.position.set(p.x, p.y, p.z);
      d.rotation.set(p.rx, p.ry, p.rz);
      d.scale.set(s, s, s);
      d.updateMatrix();
      this.pMesh.setMatrixAt(p.i, d.matrix);
    }
    this.pMesh.instanceMatrix.needsUpdate = true;
    if (this.colorDirty && this.pMesh.instanceColor) {
      this.pMesh.instanceColor.needsUpdate = true;
      this.colorDirty = false;
    }

    for (const b of this.balls) {
      if (!b.on || b.rest) continue;
      b.vy -= 22 * dt;
      b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
      b.mesh.rotation.x += b.wx * dt; b.mesh.rotation.y += b.wy * dt; b.mesh.rotation.z += b.wz * dt;
      if (b.y < b.size * 0.82) {
        b.y = b.size * 0.82;
        b.vy = -b.vy * 0.32; b.vx *= 0.55; b.vz *= 0.55;
        b.wx *= 0.5; b.wy *= 0.5; b.wz *= 0.5;
        if (Math.abs(b.vy) < 0.9) { b.rest = true; b.vy = 0; }
      }
      b.mesh.position.set(b.x, b.y, b.z);
    }

    for (const m of this.markers) {
      if (!m.on) continue;
      m.t += dt;
      const k = m.t / m.dur;
      if (k >= 1 || (m.follow && !m.follow.alive)) {
        m.on = false; m.mesh.visible = false; m.follow = null;
        continue;
      }
      if (m.follow) m.mesh.position.set(m.follow.x, 0.055, m.follow.z);
      const e = 1 - Math.pow(1 - Math.min(1, k), 2);
      const s = m.r * 2.19 * (m.from + (1 - m.from) * e);
      m.mesh.scale.set(s, 1, s);
      m.mesh.material.opacity = 0.95 * (1 - k);
    }

    // 一次性动画（橡皮擦、订书机、挥砍弧……）
    for (let i = this.anims.length - 1; i >= 0; i--) {
      const a = this.anims[i];
      a.t += dt;
      if (a.billboard && camera) a.mesh.rotation.y = Math.atan2(camera.position.x - a.mesh.position.x, camera.position.z - a.mesh.position.z);
      const keep = a.step ? a.step(Math.min(1, a.t / a.dur), a) : true;
      if (keep === false || a.t >= a.dur) {
        if (a.done) a.done(a);
        this.anims.splice(i, 1);
      }
    }

    if (camera) {
      for (const L of this.labels) {
        if (!L.on) continue;
        L.t += dt;
        if (L.t > 1.7) { L.on = false; L.el.style.display = 'none'; continue; }
        this.tmpV.set(L.x, L.y, L.z).project(camera);
        const sx = (this.tmpV.x + 1) / 2 * window.innerWidth;
        const sy = (1 - this.tmpV.y) / 2 * window.innerHeight - L.t * 40;
        L.el.style.transform = `translate(-50%,-50%) translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px)`;
        L.el.style.opacity = String(Math.max(0, 1 - Math.max(0, (L.t - 1.0) / 0.7)));
      }
    }

    this.shakeAmp *= Math.exp(-dt * 10);
    if (this.shakeAmp < 0.0004) this.shakeAmp = 0;
  }
}
