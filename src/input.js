// 输入：镜头（轨道 / 缩放 / 平移）、点选、框选、下令、部署、英雄技能瞄准。
import * as THREE from 'three';
import { UNITS, UNIT_TYPES, UNIT_KEYS, TEAM, SKILLS, BASE, WORLD } from './config.js';

const clamp = THREE.MathUtils.clamp;
// 开局镜头看向哪里（z）：往自己这边偏，让自己的城堡和部署圈露在底部那排卡片的上方，不被界面挡住
export const HOME_Z = 10.5;
const ZMAX = 260; // 镜头最远能拉多远（竖屏要拉得很远才装得下整张图）

export class InputController {
  // app: { renderer, camera, view, game, world, fx, sound, ui, tex, scene, state, time }
  constructor(app) {
    this.app = app;
    this.el = app.renderer.domElement;
    this.onResize(true);
    // flip：联机的加入者从对面看战场（自己的城堡在下方），镜头整体转 180°
    this.cam = { yaw: 0, pitch: 0.9, dist: this.homeDist(), tx: 0, tz: this.homeZ(), dyaw: 0, dpitch: this.homePitch(), ddist: this.homeDist(), dtx: 0, dtz: this.homeZ(), flip: 0 };
    this.menuMode = true;
    this.placing = null; // 正在部署的兵种（'hero' = 英雄）
    this.casting = null; // 正在瞄准的英雄技能
    this.keys = new Set();
    this.pointers = new Map();
    this.drag = null;
    this.pinch = null;
    this.lastClick = { squad: null, t: 0 };
    this.box = document.getElementById('selbox');
    this.ray = new THREE.Raycaster();
    this.ndc = new THREE.Vector2();
    this.plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.hitV = new THREE.Vector3();
    this.projV = new THREE.Vector3();
    this.sphere = new THREE.Sphere();

    // 跟着鼠标走的“幽灵圈”（部署 / 技能瞄准共用）
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.ghost = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: app.tex.ringSketch, transparent: true, depthWrite: false, color: '#3f7df2', opacity: 0.9 }));
    this.ghost.position.y = 0.06;
    this.ghost.renderOrder = 6;
    this.ghost.visible = false;
    app.scene.add(this.ghost);

    // 施法距离圈：瞄准技能时围着英雄画一圈，圈外放不到
    this.rangeRing = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: app.tex.ringDash, transparent: true, depthWrite: false, color: '#f6c445', opacity: 0.55 }));
    this.rangeRing.renderOrder = 5;
    this.rangeRing.visible = false;
    app.scene.add(this.rangeRing);

    this.bind();
  }

  // 技能真正会落在哪：点得比施法距离远，就落在朝那个方向的最远处（和 game.castHero 的算法一致）
  castPoint(type, x, z) {
    const h = this.app.game.hero, S = SKILLS[type];
    if (!h || !S) return { x, z };
    if (!S.cast) return { x: h.x, z: h.z }; // 以自己为中心的技能
    const dx = x - h.x, dz = z - h.z, d = Math.hypot(dx, dz);
    return d > S.cast ? { x: h.x + dx / d * S.cast, z: h.z + dz / d * S.cast } : { x, z };
  }

  // 纸变高了（44 → 52），镜头跟着拉远一点，开局还是能看到整张纸
  // 窗口还没有尺寸时（0×0）宽高比是 NaN，按 1.65 算，免得镜头距离变成 NaN 之后再也回不来
  aspect() { return window.innerWidth / window.innerHeight || 1.65; }
  // 竖屏：整张图按宽度塞进屏幕（地图在屏幕上接近正方形，上下留给界面），俯视角更大一点
  portrait() { return this.aspect() < 0.8; }
  homeZ() { return this.portrait() ? 0.5 : HOME_Z; }
  homePitch() { return this.portrait() ? 1.12 : 0.9; }
  homeDist() {
    if (this.portrait()) return (WORLD.playW + 4) / (2 * Math.tan(this.app.camera.fov * Math.PI / 360) * this.aspect());
    return 54 * (WORLD.paperH / 44) * 1.02 * Math.max(1, 1.65 / this.aspect());
  }

  onResize(init = false) {
    this.fit = Math.max(1, 1.65 / this.aspect());
    if (init || this.menuMode) return;
    // 窗口变窄时保证战场还能装下
    // 转屏 / 改窗口大小：镜头回到这个方向下的默认位置
    Object.assign(this.cam, { ddist: this.homeDist(), dpitch: this.homePitch(), dtz: this.cam.flip ? -this.homeZ() : this.homeZ(), dtx: 0 });
  }

  startGame() {
    this.menuMode = false;
    Object.assign(this.cam, { dyaw: 0, dpitch: this.homePitch(), ddist: this.homeDist(), dtx: 0, dtz: this.homeZ() });
    this.keys.clear();
    this.stopPlacement();
    this.stopCast();
  }

  bind() {
    const el = this.el;
    el.addEventListener('contextmenu', e => e.preventDefault());
    el.addEventListener('pointerdown', e => this.onDown(e));
    el.addEventListener('pointermove', e => this.onMove(e));
    el.addEventListener('pointerup', e => this.onUp(e, false));
    el.addEventListener('pointercancel', e => this.onUp(e, true));
    el.addEventListener('wheel', e => this.onWheel(e), { passive: false });
    window.addEventListener('keydown', e => this.onKey(e, true));
    window.addEventListener('keyup', e => this.onKey(e, false));
    window.addEventListener('blur', () => this.keys.clear());
  }

  /* ---------------- 指针 ---------------- */
  onDown(e) {
    this.app.sound.unlock();
    try { this.el.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.touchPick = e.pointerType === 'touch';
    if (this.pointers.size === 2) {
      // 触屏双指：缩放 + 转视角
      const [a, b] = [...this.pointers.values()];
      this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, dist: this.cam.ddist };
      this.drag = null;
      this.hideBox();
      return;
    }
    const playing = this.app.state === 'playing';
    if (e.button === 2 || e.button === 1) {
      this.drag = playing || this.app.state === 'paused'
        ? { mode: 'orbit', x0: e.clientX, y0: e.clientY, lx: e.clientX, ly: e.clientY, moved: false, button: e.button }
        : null;
    } else if (e.button === 0 && playing) {
      this.drag = { mode: 'maybe', x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY, lx: e.clientX, ly: e.clientY, shift: e.shiftKey, button: 0, touch: e.pointerType === 'touch' };
    } else this.drag = null;
  }

  onMove(e) {
    const p = this.pointers.get(e.pointerId);
    if (p) { p.x = e.clientX; p.y = e.clientY; }
    if (this.pinch && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      this.cam.ddist = clamp(this.pinch.dist * this.pinch.d / Math.max(20, d), 24, ZMAX);
      this.cam.dyaw = clamp(this.cam.dyaw - (mx - this.pinch.mx) * 0.004, -1.3, 1.3);
      this.cam.dpitch = clamp(this.cam.dpitch + (my - this.pinch.my) * 0.004, 0.6, 1.15);
      this.pinch.mx = mx;
      this.pinch.my = my;
      return;
    }
    if (!this.drag) {
      if (this.placing || this.casting) this.updateGhost(e.clientX, e.clientY);
      return;
    }
    const d = this.drag;
    const dist = Math.hypot(e.clientX - d.x0, e.clientY - d.y0);
    if (d.mode === 'orbit') {
      const dx = e.clientX - d.lx, dy = e.clientY - d.ly;
      d.lx = e.clientX;
      d.ly = e.clientY;
      if (dist > 4) d.moved = true;
      if (d.moved) {
        this.cam.dyaw = clamp(this.cam.dyaw - dx * 0.005, -1.3, 1.3);
        this.cam.dpitch = clamp(this.cam.dpitch + dy * 0.004, 0.6, 1.15);
      }
      return;
    }
    if (d.mode === 'maybe') {
      if (dist < 8) return;
      // 触屏：单指拖动 = 拖着地图走（选兵靠点、双击和「全选」）；鼠标：拖动 = 框选
      d.mode = d.touch || this.app.auto.mode === 'lane' ? 'pan' : 'box'; // 分路自动打：没有框选，拖动就是移动镜头
      d.shift = e.shiftKey;
    }
    if (d.mode === 'pan') {
      const c = this.cam, cam = this.app.camera, yaw = c.yaw + c.flip;
      // 屏幕上一像素对应地面上多远（上下方向因为俯视要再除以 sin(俯角)）
      const k = 2 * c.dist * Math.tan(cam.fov * Math.PI / 360) / this.el.clientHeight;
      const mx = -(e.clientX - d.lx) * k, mz = -(e.clientY - d.ly) * k / Math.sin(c.pitch);
      d.lx = e.clientX;
      d.ly = e.clientY;
      c.dtx = clamp(c.dtx + Math.cos(yaw) * mx + Math.sin(yaw) * mz, -22, 22);
      c.dtz = clamp(c.dtz - Math.sin(yaw) * mx + Math.cos(yaw) * mz, -24, 26);
      c.tx = c.dtx;
      c.tz = c.dtz;
      return;
    }
    d.x1 = e.clientX;
    d.y1 = e.clientY;
    this.drawBox(d);
  }

  onUp(e, cancelled) {
    this.pointers.delete(e.pointerId);
    if (this.pinch) {
      if (this.pointers.size < 2) this.pinch = null;
      this.drag = null;
      this.hideBox();
      return;
    }
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    if (d.mode === 'box') {
      this.hideBox();
      if (!cancelled) this.finishBox(d);
      return;
    }
    if (d.mode === 'pan') return;
    if (cancelled) return;
    if (d.mode === 'orbit') {
      // 右键没拖动 = 下命令
      if (!d.moved && d.button === 2 && this.app.state === 'playing') this.orderAt(e.clientX, e.clientY);
      return;
    }
    if (this.app.state === 'playing') this.clickAt(e.clientX, e.clientY, e.shiftKey);
  }

  onWheel(e) {
    e.preventDefault();
    const dir = Math.sign(e.deltaY) || 1;
    this.cam.ddist = clamp(this.cam.ddist * (dir > 0 ? 1.09 : 0.92), 24, ZMAX);
  }

  drawBox(d) {
    const b = this.box;
    b.style.left = Math.min(d.x0, d.x1) + 'px';
    b.style.top = Math.min(d.y0, d.y1) + 'px';
    b.style.width = Math.abs(d.x1 - d.x0) + 'px';
    b.style.height = Math.abs(d.y1 - d.y0) + 'px';
    b.style.display = 'block';
  }
  hideBox() { this.box.style.display = 'none'; }

  finishBox(d) {
    const r = this.el.getBoundingClientRect();
    const x0 = Math.min(d.x0, d.x1), x1 = Math.max(d.x0, d.x1), y0 = Math.min(d.y0, d.y1), y1 = Math.max(d.y0, d.y1);
    const g = this.app.game, cam = this.app.camera, v = this.projV;
    const hit = [];
    for (const s of g.squads) {
      if (s.team !== TEAM.PLAYER) continue;
      const inside = s.units.some(u => {
        v.set(u.x, 0.9, u.z).project(cam);
        const sx = (v.x + 1) / 2 * r.width + r.left, sy = (1 - v.y) / 2 * r.height + r.top;
        return sx >= x0 && sx <= x1 && sy >= y0 && sy <= y1;
      });
      if (inside) hit.push(s);
    }
    if (hit.length) {
      g.select(hit, d.shift);
      this.app.sound.play('select');
    } else if (!d.shift) g.deselect();
  }

  /* ---------------- 拾取 ---------------- */
  pick(cx, cy) {
    const r = this.el.getBoundingClientRect();
    this.ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(this.ndc, this.app.camera);
    const ray = this.ray.ray;
    const out = { ground: null, unit: null, base: null };
    if (ray.intersectPlane(this.plane, this.hitV)) out.ground = { x: this.hitV.x, z: this.hitV.z };
    let best = Infinity;
    for (const u of this.app.game.units) {
      if (!u.alive || u.hidden) continue; // 看不见的潜行敌人也点不到
      const big = u.type === 'tank' || u.type === 'catapult';
      this.sphere.center.set(u.x, (big ? 0.7 : u.isHero ? 1.2 : 0.95) + (u.T.fly ? 2.3 : 0), u.z);
      this.sphere.radius = (big ? 1.5 : u.isHero ? 1.2 : 0.95) * (this.touchPick ? 1.7 : 1); // 手指比鼠标粗：触屏上好点一些
      if (!ray.intersectsSphere(this.sphere)) continue;
      const dd = ray.distanceSqToPoint(this.sphere.center);
      if (dd < best) { best = dd; out.unit = u; }
    }
    if (!out.unit) {
      for (const b of this.app.world.bases) {
        if (b.alive && this.rayHitsBase(ray, b)) { out.base = b; break; }
      }
    }
    return out;
  }

  // 射线有没有穿过城堡。城堡又高又大（带角的塔楼、屋顶、旗子），只拿中心的一个小球来判定不够：
  // 点到屋顶时射线会穿过城堡、落在它“后面”的地上，结果被当成一次移动命令。
  // 这里沿着射线取一圈采样点，只要有一点落在城堡的“圆柱”里（半径 = 城堡半径 + 0.6，高 7.5），就算点中了城堡。
  rayHitsBase(ray, b) {
    const r = BASE.radius + 0.6, o = ray.origin, d = ray.direction;
    for (let t = 2; t < 420; t += 0.4) { // 竖屏时镜头拉得很远，射线要走得够长才碰得到城堡
      const y = o.y + d.y * t;
      if (y < -0.2) break;
      if (y > 7.5) continue;
      const dx = o.x + d.x * t - b.x, dz = o.z + d.z * t - b.z;
      if (dx * dx + dz * dz < r * r) return true;
    }
    return false;
  }

  /* ---------------- 选择与命令 ---------------- */
  clickAt(cx, cy, shift) {
    if (this.casting) {
      const pick = this.pick(cx, cy);
      const type = this.casting;
      this.stopCast();
      if (pick.ground && this.app.game.castHero(type, pick.ground.x, pick.ground.z)) this.app.ui.afterCast(type);
      return;
    }
    if (this.placing) { this.tryPlace(cx, cy, shift); return; }
    const pick = this.pick(cx, cy);
    const g = this.app.game;
    if (pick.unit && pick.unit.team === TEAM.PLAYER) {
      const s = pick.unit.squad;
      const now = performance.now();
      const dbl = this.lastClick.squad === s && now - this.lastClick.t < 380;
      this.lastClick = { squad: dbl ? null : s, t: now };
      if (dbl) g.select(g.squads.filter(o => o.team === TEAM.PLAYER && o.type === s.type));
      else g.select([s], shift);
      this.app.sound.play('select');
      return;
    }
    if (g.selected.size) { this.issueOrder(pick); return; }
    // 什么都没选中、又开着自动指挥：点地图 = 全军去那里；点敌方城堡 = 进攻；点自己的城堡 = 回防
    const auto = this.app.auto, ui = this.app.ui;
    if (auto.mode === 'manual' || auto.mode === 'lane') return;
    if (pick.base) { ui.setAuto(pick.base.team === TEAM.PLAYER ? 'defend' : 'attack'); return; }
    const p = pick.unit ? { x: pick.unit.x, z: pick.unit.z } : pick.ground;
    if (!p || !g.inField(p.x, p.z, 0)) return;
    auto.rallyTo(p.x, p.z);
    ui.setAuto('rally', true, true);
    this.app.fx.marker(p.x, p.z, '#3f7df2', { r: 1.6, dur: 1.4 });
    this.app.fx.ring(p.x, p.z, 2.4, '#3f7df2', 0.7);
    this.app.sound.play('order');
  }

  orderAt(cx, cy) {
    if (this.casting) { this.stopCast(); return; }
    if (this.placing) { this.stopPlacement(); return; }
    const g = this.app.game;
    if (!g.selected.size) return;
    this.issueOrder(this.pick(cx, cy));
  }

  // 潜行开关（快捷键 T / 技能栏按钮）：对选中的部队生效；什么都没选就是全军（手机上不好圈选）
  toggleSneak() {
    if (this.app.state !== 'playing') return;
    const g = this.app.game;
    let list = [...g.selected].filter(s => s.units.length);
    if (!list.length) list = g.squads.filter(s => s.team === TEAM.PLAYER && s.units.length && !g.squadT(s).building);
    if (!list.length) { this.app.ui.toast('场上还没有部队', 'warn'); return; }
    g.toggleSneak(list);
  }

  issueOrder(pick) {
    const g = this.app.game, fx = this.app.fx;
    const list = [...g.selected];
    if (!list.length) return;
    const foe = pick.unit && pick.unit.team !== TEAM.PLAYER ? pick.unit : null;
    const foeBase = pick.base && pick.base.team !== TEAM.PLAYER ? pick.base : null;
    if (foe) {
      g.orderAttack(list, foe);
      fx.marker(foe.x, foe.z, '#ee574c', { follow: foe, r: foe.type === 'tank' || foe.type === 'catapult' ? 1.7 : 1.0, dur: 1.2, tex: 'ringSketch' });
    } else if (foeBase) {
      g.orderAttack(list, foeBase);
      fx.marker(foeBase.x, foeBase.z, '#ee574c', { r: 4.6, dur: 1.2, tex: 'ringSketch' });
    } else if (pick.base && pick.base.team === TEAM.PLAYER) {
      // 右键自己的城堡 = 进驻：部队从正面的门洞走进院子。外壳没破时城里的部队打不到
      g.orderGarrison(list, pick.base);
      list.slice(0, 5).forEach((s, i) => fx.marker(s.dest.x, s.dest.z, '#3f7df2', { r: 1.0, dur: 1.1 + i * 0.05 }));
      const shellUp = pick.base.shellAlive;
      fx.ring(pick.base.x, pick.base.z, 4.6, '#3f7df2', 0.7);
      this.app.ui.toast(shellUp ? '进驻城堡：外壳没破时，城里的部队打不到' : '进驻城堡：外壳已经破了，城里的部队会暴露', 'me', 2600);
    } else if (pick.ground) {
      g.orderMove(list, pick.ground.x, pick.ground.z);
      // 标记画在部队真正会去的位置：点到了边框外或障碍物里时，终点会被挪到最近的可行走点
      list.slice(0, 5).forEach((s, i) => fx.marker(s.dest.x, s.dest.z, '#3f7df2', { r: 1.0, dur: 1.1 + i * 0.05 }));
    } else return;
    this.app.auto.release(list); // 亲手下了命令：这几支部队不再听自动指挥
    this.app.ui.updateSelection();
    this.app.sound.play('order');
    if (!g.firstOrder) { g.firstOrder = true; g.emit('firstOrder'); }
  }

  selectAll() {
    const g = this.app.game;
    const mine = g.squads.filter(s => s.team === TEAM.PLAYER);
    if (!mine.length) return;
    g.select(mine);
    this.app.sound.play('select');
  }

  /* ---------------- 部署 ---------------- */
  startPlacement(type) {
    const app = this.app, g = app.game;
    if (app.state !== 'playing') return;
    if (type === 'hero') {
      // 英雄已经在场上：点卡片 = 选中英雄
      if (g.hero && g.hero.alive) { g.select([g.hero.squad]); app.sound.play('select'); return; }
      if (!g.canSummonHero()) { app.ui.toast(g.heroSpawned ? '英雄正在复活，稍等一下' : `召唤${g.heroDef.name}需要 ${g.heroDef.cost} 墨水`, 'warn'); app.sound.play('error'); return; }
    } else {
      if (this.placing === type) { this.stopPlacement(); return; }
      if (!g.canBuy(TEAM.PLAYER, type)) {
        const why = g.cooldown[TEAM.PLAYER][type] > 0 ? '这一队还在画，稍等一下' : '墨水不够';
        app.ui.toast(why, 'warn');
        app.sound.play('error');
        return;
      }
    }
    this.stopCast();
    this.placing = type;
    g.previewType = type === 'hero' ? null : type; // 敌人脚下亮出克制圈：这个兵克谁、怕谁
    this.ghost.visible = true;
    const r = type === 'hero' ? 1.0 : UNITS[type].spell ? UNITS[type].r : type === 'tank' || type === 'catapult' || UNITS[type].building ? 1.7 : type === 'cavalry' ? 1.8 : 2.0;
    this.ghost.scale.set(r * 2.19, 1, r * 2.19);
    this.ghost.position.set(0, -5, 0);
    this.ghost.material.color.set('#3f7df2');
    app.world.setDeployZones(type !== 'hero' && UNITS[type].spell ? null : g.deployZones(TEAM.PLAYER));
    app.ui.setPlacing(type);
    app.sound.play('click');
  }

  stopPlacement() {
    const was = this.placing || this.ghost.visible;
    this.placing = null;
    this.mergeHint = null;
    this.app.game.previewType = null;
    if (!this.casting) this.ghost.visible = false;
    this.app.world.setDeployZones(null);
    this.app.ui.setPlacing(null);
    return was;
  }

  updateGhost(cx, cy) {
    const pick = this.pick(cx, cy);
    if (!pick.ground) return;
    this.ghost.position.set(pick.ground.x, 0.06, pick.ground.z);
    if (this.casting) {
      // 瞄准圈画在技能真正会落的地方，不是鼠标底下
      const p = this.castPoint(this.casting, pick.ground.x, pick.ground.z);
      this.ghost.position.set(p.x, 0.06, p.z);
      this.ghost.material.color.set('#f6c445');
      return;
    }
    const g = this.app.game, ok = g.canDeploy(TEAM.PLAYER, pick.ground.x, pick.ground.z, this.placing);
    // 拖到同兵种的队伍身上 = 合成：圈变成金色，提示里写清楚会进化成什么
    const mt = this.placing !== 'hero' && !UNITS[this.placing].spell ? g.mergeTarget(TEAM.PLAYER, this.placing, pick.ground.x, pick.ground.z) : null;
    this.ghost.material.color.set(mt ? '#f6c445' : ok ? '#3f7df2' : '#ee574c');
    if (mt !== this.mergeHint) { this.mergeHint = mt; this.app.ui.setMergeHint(mt); }
    this.ghostOk = ok;
  }

  tryPlace(cx, cy, shift) {
    const pick = this.pick(cx, cy);
    if (!pick.ground) return;
    const app = this.app, g = app.game;
    if (!g.canDeploy(TEAM.PLAYER, pick.ground.x, pick.ground.z, this.placing)) {
      app.sound.play('error');
      app.ui.toast('只能画在蓝色虚线圈里', 'warn');
      return;
    }
    if (this.placing === 'hero') {
      const h = g.spawnHero(TEAM.PLAYER, pick.ground.x, pick.ground.z);
      if (h) { g.select([h.squad]); this.afterPlace(h.squad, pick.ground); }
      this.stopPlacement();
      return;
    }
    const s = g.spawnSquad(TEAM.PLAYER, this.placing, pick.ground.x, pick.ground.z);
    if (UNITS[this.placing].spell) { this.stopPlacement(); return; } // 法术：放完就完了
    if (!s) { if (g.mirror) this.stopPlacement(); return; } // 联机的加入者：指令已经发出去了，等房主把人画出来
    g.select([s]);
    this.afterPlace(s, pick.ground);
    // 按住 Shift 可以连续部署
    if (!(shift && g.canBuy(TEAM.PLAYER, this.placing))) this.stopPlacement();
    else this.updateGhost(cx, cy);
  }

  // 放下去之后告诉玩家它走哪一路（合成的那一队早就定过路了，不会再变）
  afterPlace(s, p) {
    const word = this.app.auto.placed(s, p.x, p.z);
    if (word) this.app.fx.label(word, p.x, 2.4, p.z, '#2f62c9');
  }

  /* ---------------- 英雄技能瞄准 ---------------- */
  startCast(type) {
    const app = this.app, g = app.game, S = SKILLS[type];
    if (app.state === 'playing' && !g.hasSkill(type)) { app.ui.toast(`${S.name}还没解锁：打开「英雄」页给它点亮（需要英雄 3 级）`, 'warn'); return; }
    if (app.state !== 'playing' || !g.hero || !g.hero.alive) { app.ui.toast(`${g.heroDef.name}不在场上，先召唤英雄（按 5）`, 'warn'); app.sound.play('error'); return; }
    if (g.skills[type].cd > 0) { app.sound.play('error'); return; }
    if (this.casting === type) { this.stopCast(); return; }
    this.stopPlacement();
    this.casting = type;
    this.ghost.visible = true;
    this.ghost.scale.set(S.r * 2.19, 1, S.r * 2.19);
    this.ghost.position.set(0, -5, 0);
    this.ghost.material.color.set('#f6c445');
    this.rangeRing.visible = S.cast > 0;
    this.rangeRing.scale.set(S.cast * 2.19, 1, S.cast * 2.19);
    app.ui.setCasting(type);
    app.sound.play('click');
  }

  stopCast() {
    const was = this.casting;
    this.casting = null;
    this.rangeRing.visible = false;
    if (!this.placing) this.ghost.visible = false;
    this.app.ui.setCasting(null);
    return was;
  }

  /* ---------------- 键盘 ---------------- */
  onKey(e, down) {
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    const k = e.key.toLowerCase();
    if (down) {
      if (k === ' ' || k.startsWith('arrow')) e.preventDefault();
      if (e.repeat) return;
      // 刚点过卡片/按钮时它还握着焦点，空格会把它再“点”一次 —— 先放开焦点
      if (k === ' ' || k === 'escape' || '12345678'.includes(k)) {
        const el = document.activeElement;
        if (el && el !== document.body && el.blur) el.blur();
      }
      if (UNIT_KEYS.includes(k)) { const t = (this.app.ui.handTypes || this.app.ui.deckTypes)[UNIT_KEYS.indexOf(k)]; if (t) this.startPlacement(t); return; }
      switch (k) {
        case '5': this.startPlacement('hero'); return;
        case 'q': this.startCast(this.app.game.heroDef.skills[0]); return;
        case 'e': this.startCast(this.app.game.heroDef.skills[1]); return;
        case 'r': this.startCast(this.app.game.heroDef.skills[2]); return;
        case 'escape': this.app.ui.escape(); return;
        case ' ': case 'p': this.app.ui.togglePause(); return;
        case 'h': case '?': this.app.ui.toggleHelp(); return;
        case 't': this.toggleSneak(); return;
        case 'o': this.app.ui.openHeroes(); return;
        case 'm': this.app.ui.toggleSound(); return;
        case 'n': this.app.ui.toggleMusic(); return;
        case 'g': this.app.ui.startMiniGame(); return;
        case 'f': Object.assign(this.cam, { dtx: 0, dtz: this.cam.flip ? -this.homeZ() : this.homeZ(), dyaw: 0 }); return;
        case 'z': this.cam.dyaw = clamp(this.cam.dyaw + 0.4, -1.3, 1.3); return;
        case 'x': this.cam.dyaw = clamp(this.cam.dyaw - 0.4, -1.3, 1.3); return;
        case '+': case '=': this.cam.ddist = clamp(this.cam.ddist * 0.85, 24, ZMAX); return;
        case '-': case '_': this.cam.ddist = clamp(this.cam.ddist * 1.18, 24, ZMAX); return;
        case 'a':
          if (e.ctrlKey || e.metaKey) { e.preventDefault(); this.selectAll(); return; }
          break;
      }
      this.keys.add(k);
    } else this.keys.delete(k);
  }

  /* ---------------- 每帧：镜头 ---------------- */
  update(dt) {
    const c = this.cam, app = this.app;
    if (this.menuMode) {
      c.dyaw = Math.sin(app.time * 0.18) * 0.3;
      c.dpitch = this.portrait() ? 1.05 : 0.86;
      c.ddist = this.portrait() ? this.homeDist() * 1.05 : 57 * (WORLD.paperH / 44) * 0.94 * this.fit;
      c.dtx = 0;
      c.dtz = 3;
    }
    // WASD / 方向键平移
    let fx = 0, fz = 0;
    const K = this.keys;
    if (K.has('w') || K.has('arrowup')) fz += 1;
    if (K.has('s') || K.has('arrowdown')) fz -= 1;
    if (K.has('d') || K.has('arrowright')) fx += 1;
    if (K.has('a') || K.has('arrowleft')) fx -= 1;
    if ((fx || fz) && app.state === 'playing') {
      const yaw = c.dyaw + c.flip, sp = 26 * dt; // 平移按镜头朝向来
      c.dtx = clamp(c.dtx + (-Math.sin(yaw) * fz + Math.cos(yaw) * fx) * sp, -22, 22);
      c.dtz = clamp(c.dtz + (-Math.cos(yaw) * fz - Math.sin(yaw) * fx) * sp, -24, 26); // 平移范围放宽：地图上任何一处都能挪到没有界面挡着的地方
    }
    // 施法距离圈跟着英雄走；英雄没了就收起来
    if (this.rangeRing.visible) { const h = app.game.hero; if (h && h.alive) this.rangeRing.position.set(h.x, 0.058, h.z); else this.rangeRing.visible = false; }
    const k = 1 - Math.exp(-dt * 9);
    if (!isFinite(c.dist)) c.dist = c.ddist;
    c.yaw += (c.dyaw - c.yaw) * k;
    c.pitch += (c.dpitch - c.pitch) * k;
    c.dist += (c.ddist - c.dist) * k;
    c.tx += (c.dtx - c.tx) * k;
    c.tz += (c.dtz - c.tz) * k;

    const cp = Math.cos(c.pitch), cam = app.camera, yaw = c.yaw + c.flip;
    cam.position.set(c.tx + Math.sin(yaw) * cp * c.dist, Math.sin(c.pitch) * c.dist, c.tz + Math.cos(yaw) * cp * c.dist);
    const sh = app.fx.shakeAmp;
    if (sh > 0) {
      cam.position.x += (Math.random() - 0.5) * sh;
      cam.position.y += (Math.random() - 0.5) * sh;
      cam.position.z += (Math.random() - 0.5) * sh;
    }
    cam.lookAt(c.tx, 0, c.tz);

    // 逻辑层需要的视角信息：单位始终正对镜头，左右朝向按屏幕方向判断
    const v = app.view;
    v.pos.copy(cam.position);
    v.rightX = Math.cos(yaw);
    v.rightZ = -Math.sin(yaw);
    // 俯视会把直立的纸片压扁，这里把高度补回来
    v.stretch = clamp(0.92 / cp, 1, 1.8);
  }
}
