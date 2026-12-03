// 战场事件：隔一会儿随机来一个 —— 墨水快递、滚动的巨型铅笔、胶水滩。
import * as THREE from 'three';
import { TEAM, TEAM_INFO } from './config.js';

let propCache = null;
function props() {
  if (propCache) return propCache;
  const flat = (color) => new THREE.MeshLambertMaterial({ color, flatShading: true });
  // 墨水快递：牛皮纸小包裹 + 缎带
  const crate = new THREE.Group();
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.7, 0.9), flat('#d8b98a'));
  box.castShadow = true;
  const band = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.2, 0.94), flat('#3f7df2'));
  const bow = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 0.3), flat('#3f7df2'));
  bow.position.y = 0.4;
  crate.add(box, band, bow);
  // 巨型铅笔：沿 Z 轴横躺，滚动时绕自身的轴转
  const pencil = new THREE.Group();
  const roll = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.25, 38, 10), flat('#f2b632'));
  body.rotation.x = Math.PI / 2;
  body.castShadow = true;
  const tipWood = new THREE.Mesh(new THREE.ConeGeometry(1.25, 3.2, 10), flat('#e6c79a'));
  tipWood.rotation.x = Math.PI / 2;
  tipWood.position.z = 20.6;
  const lead = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.5, 8), flat('#2d2a2e'));
  lead.rotation.x = Math.PI / 2;
  lead.position.z = 22.9;
  const eraser = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.25, 2.4, 10), flat('#f08a9b'));
  eraser.rotation.x = Math.PI / 2;
  eraser.position.z = -20.2;
  roll.add(body, tipWood, lead, eraser);
  pencil.add(roll);
  // 订书机
  propCache = { crate, pencil, roll };
  return propCache;
}

export class BattleEvents {
  constructor(game, scene, fx, sound) {
    this.game = game;
    this.scene = scene;
    this.fx = fx;
    this.sound = sound;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.list = [];
    this.zones = []; // 胶水滩 {x, z, r, until}
    this.timer = 35;
    this.count = 0;
  }

  clear() {
    for (const e of this.list) this.remove(e);
    this.list.length = 0;
    this.zones.length = 0;
    this.timer = 35;
    this.count = 0;
  }

  remove(e) {
    // mesh 是共用几何体的道具（快递盒、铅笔），只从场景里拿掉；
    // decal / band / ring 是每次新建的贴花，连同材质和几何体一起释放
    if (e.mesh) this.group.remove(e.mesh);
    for (const key of ['decal', 'band', 'ring']) {
      const o = e[key];
      if (!o) continue;
      this.group.remove(o);
      o.material.dispose();
      o.geometry.dispose();
    }
    e.dead = true;
  }

  // 站在胶水里走不快
  zoneSpd(u) {
    for (const z of this.zones) {
      const d = Math.hypot(u.x - z.x, u.z - z.z);
      if (d < z.r) return 0.42;
    }
    return 1;
  }

  update(dt) {
    const g = this.game;
    if (g.state !== 'playing') return;
    this.timer -= dt;
    const pencilBusy = this.list.some(e => e.kind === 'pencil');
    if (this.timer <= 0 && !pencilBusy) {
      this.trigger();
      this.timer = 42 + Math.random() * 26;
    }
    const nav = g.nav;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const e = this.list[i];
      e.t += dt;
      if (e.kind === 'crate') {
        e.mesh.position.y = 0.38 + Math.sin(e.t * 3) * 0.08;
        e.mesh.rotation.y += dt * 1.3;
        e.ring.scale.setScalar(3.1 + Math.sin(e.t * 4) * 0.15);
        let taken = null;
        for (const u of g.units) {
          if (!u.alive) continue;
          if (Math.hypot(u.x - e.x, u.z - e.z) < 1.25 + u.radius * 0.5) { taken = u; break; }
        }
        if (taken) {
          g.ink[taken.team] = Math.min(9999, g.ink[taken.team] + 70);
          this.fx.label('+70 墨水', e.x, 1.6, e.z, TEAM_INFO[taken.team].dark);
          this.fx.burst(e.x, 0.6, e.z, { count: 12, colors: ['#ffffff', '#f6c445', '#d8b98a'], speed: 3, up: 4, size: 0.12, life: 1.2, spread: 0.4 });
          g.say(taken.team, '拿到墨水快递！+70 墨水', '敌军捡走了墨水快递', 'me');
          this.sound.play('pickup');
          this.remove(e);
          this.list.splice(i, 1);
          continue;
        }
        if (e.t > 40) { this.remove(e); this.list.splice(i, 1); }
      } else if (e.kind === 'pencil') {
        if (e.t < 2) {
          // 预警：红色斜纹带闪烁
          e.band.material.opacity = 0.3 + 0.3 * (Math.sin(e.t * 14) > 0 ? 1 : 0);
        } else {
          if (!e.rolling) {
            e.rolling = true;
            e.band.visible = false;
            e.mesh.visible = true;
            this.sound.play('roll');
          }
          const k = e.t - 2;
          const x = e.dir > 0 ? -38 + k * 21 : 38 - k * 21;
          e.mesh.position.set(x, 1.25, e.z);
          e.roll.rotation.z -= e.dir * (21 * dt) / 1.25;
          this.fx.shake(0.05);
          if (Math.random() < dt * 30) this.fx.burst(x + (Math.random() - 0.5) * 3, 0.2, e.z + (Math.random() - 0.5) * 3, { count: 2, colors: ['#ffffff', '#f3efe4'], speed: 3, up: 3, size: 0.14, life: 0.8, spread: 0.5 });
          for (const u of g.units) {
            if (!u.alive || u.crushed || u.T.fly) continue;
            if (Math.abs(u.z - e.z) < 1.15 + u.radius * 0.6 && Math.abs(u.x - x) < 1.9) {
              u.crushed = true; // 每支铅笔只压一次
              const dmg = u.isHero ? 90 : u.type === 'tank' ? 150 : 400;
              this.fx.burst(u.x, 0.6, u.z, { count: 8, colors: ['#ffffff', '#f3efe4'], speed: 4, up: 5, size: 0.13, life: 1.5, spread: 0.3 });
              g.hit({ type: 'tower', team: -1 }, u, dmg);
            }
          }
          if (Math.abs(x) > 38) { this.remove(e); this.list.splice(i, 1); }
        }
      } else if (e.kind === 'glue') {
        e.decal.material.opacity = e.t < 21 ? 0.9 : Math.max(0, 0.9 * (1 - (e.t - 21) / 4));
        if (e.t > 25) { this.remove(e); this.list.splice(i, 1); this.zones = this.zones.filter(z => z !== e.zone); }
      }
    }
  }

  trigger() {
    const g = this.game;
    const r = Math.random();
    const kind = this.count === 0 ? 'crate' : r < 0.4 ? 'crate' : r < 0.7 ? 'pencil' : 'glue';
    this.count++;
    if (kind === 'crate') this.spawnCrate();
    else if (kind === 'pencil') this.spawnPencil();
    else this.spawnGlue();
  }

  spawnCrate() {
    const g = this.game, p = this.props();
    const pos = g.nav.randomFree(-8, 8);
    const mesh = p.crate.clone();
    mesh.position.set(pos.x, 0.38, pos.z);
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const ring = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: this.fx.T.ringDash, transparent: true, depthWrite: false, color: 0xf6c445, opacity: 0.9 }));
    ring.position.set(pos.x, 0.05, pos.z);
    ring.scale.setScalar(3.1);
    ring.renderOrder = 3;
    this.group.add(mesh, ring);
    this.list.push({ kind: 'crate', x: pos.x, z: pos.z, mesh, ring, t: 0 });
    g.emit('toast', { text: '墨水快递！谁先碰到就归谁（+70 墨水）', kind: 'me' });
    this.sound.play('pickup');
  }

  spawnPencil() {
    const g = this.game, p = this.props();
    // 四次里有三次对准某个墨水瓶滚过去（营地里人最多）；剩下一次随便挑一条线
    const pots = g.world.pots, pot = pots.length && Math.random() < 0.75 ? pots[Math.floor(Math.random() * pots.length)] : null;
    const z = pot ? Math.round((pot.z + (Math.random() - 0.5)) * 2) / 2 : (Math.round((Math.random() * 16 - 8) * 2) / 2);
    const dir = Math.random() < 0.5 ? 1 : -1;
    const mesh = p.pencil.clone();
    mesh.position.set(dir > 0 ? -38 : 38, 1.25, z);
    mesh.visible = false;
    // 预警带
    const band = new THREE.Mesh(
      new THREE.PlaneGeometry(70, 2.9).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: this.fx.T.hazard, transparent: true, depthWrite: false, opacity: 0.5 }),
    );
    band.position.set(0, 0.05, z);
    band.renderOrder = 3;
    band.rotation.y = dir > 0 ? 0 : Math.PI;
    this.group.add(mesh, band);
    this.list.push({ kind: 'pencil', z, dir, mesh, roll: mesh.children[0], band, t: 0, rolling: false });
    for (const u of g.units) u.crushed = false;
    g.emit('alert', { text: '⚠ 一支巨大的铅笔正滚过来！快让部队离开红条纹带！' });
    this.sound.play('alert');
  }

  spawnGlue() {
    const g = this.game;
    const pos = g.nav.randomFree(-9, 9);
    const decal = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        map: this.fx.T.splats[1], transparent: true, depthWrite: false, color: 0xf6e9a6, opacity: 0.9,
        polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
      }),
    );
    decal.position.set(pos.x, 0.05, pos.z);
    decal.scale.set(7.6, 1, 7.0);
    decal.rotation.y = Math.random() * 6.28;
    decal.renderOrder = 2;
    this.group.add(decal);
    const zone = { x: pos.x, z: pos.z, r: 3.1, until: g.time + 25 };
    this.zones.push(zone);
    this.list.push({ kind: 'glue', decal, zone, t: 0 });
    g.emit('toast', { text: '有人打翻了胶水！踩进去的部队会走得很慢', kind: '' });
  }

  props() { return props(); }
}
