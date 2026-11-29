// 3D 场景：书桌、草稿纸、纸山、纸树、纸城堡、墨水瓶，以及由它们生成的寻路网格。
import * as THREE from 'three';
import { WORLD, TEAM_INFO, BASE, ECON } from './config.js';
import { NavGrid } from './path.js';
import { mulberry32, crumpleGeometry, Pen, makeCanvas, canvasTexture } from './art.js';
import { mapOf } from './maps.js';

const RING_K = 2.19; // 圆环贴图里的环只占平面宽度的 45.7%
const GEO_FLAT = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
const GEO_BAR_BG = new THREE.PlaneGeometry(1, 1);
const GEO_BAR_FG = new THREE.PlaneGeometry(1, 1).translate(0.5, 0, 0);
const MAT_BAR_BG = new THREE.MeshBasicMaterial({ color: 0x2b2521, transparent: true, opacity: 0.85, depthWrite: false });
const GEO_FLAG = new THREE.PlaneGeometry(1.25, 0.78).translate(0.625, 0, 0);

let flagMats = null;
function getFlagMats(T) {
  if (!flagMats) {
    flagMats = [0, 1, 2].map(i => new THREE.MeshLambertMaterial({ map: T.flags[i], alphaTest: 0.5, side: THREE.DoubleSide }));
  }
  return flagMats;
}
const lam = (color, flat = true) => new THREE.MeshLambertMaterial({ color, flatShading: flat });

// 把一堆小盒子合并成一个网格（城垛用）
function mergeBoxes(boxes) {
  const pos = [], nor = [], uv = [];
  for (const [w, h, d, x, y, z] of boxes) {
    const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
    g.translate(x, y, z);
    pos.push(...g.attributes.position.array);
    nor.push(...g.attributes.normal.array);
    uv.push(...g.attributes.uv.array);
    g.dispose();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return geo;
}

const RIDGE_MAT = new THREE.LineBasicMaterial({ color: '#4e5b4a', transparent: true, opacity: 0.6 });

function makeMountain(r, h, seg, color, T, seed) {
  const geo = new THREE.ConeGeometry(r, h, seg, 1);
  const pos = geo.attributes.position;
  // 同一位置的顶点做一致的抖动，折出来的面才不会裂开
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const n = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719 + seed) * 43758.5453;
    const f = 0.9 + (n - Math.floor(n)) * 0.2;
    pos.setXYZ(i, x * f, y, z * f);
  }
  geo.computeVertexNormals();
  const g = new THREE.Group();
  const body = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color, flatShading: true, map: T.grain }));
  body.position.y = h / 2 - 0.02;
  body.castShadow = true;
  body.receiveShadow = true;
  const cap = new THREE.Mesh(
    new THREE.ConeGeometry(r * 0.49, h * 0.43, seg, 1, true),
    new THREE.MeshLambertMaterial({ color: '#fbf8f0', flatShading: true, side: THREE.DoubleSide }),
  );
  cap.position.y = h * 0.58 + h * 0.215 - 0.02;
  cap.castShadow = true;
  // 折痕上的铅笔描边：纸折出来的山，棱上有一道线
  const ridge = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 20), RIDGE_MAT);
  ridge.position.copy(body.position);
  ridge.scale.setScalar(1.004);
  g.add(body, cap, ridge);
  return g;
}

const GREENS = ['#6fae5a', '#86c06a', '#5c9a52', '#a9cf6b'];
function makeTree(kind, scale, T, seed) {
  const rnd = mulberry32(seed);
  const g = new THREE.Group();
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.15, 0.8, 6), lam('#9a6b3c'));
  trunk.position.y = 0.4;
  trunk.castShadow = true;
  g.add(trunk);
  const mat = new THREE.MeshLambertMaterial({ color: GREENS[Math.floor(rnd() * GREENS.length)], flatShading: true, map: T.grain });
  if (kind === 0) {
    const c1 = new THREE.Mesh(new THREE.ConeGeometry(0.85, 1.4, 7), mat);
    c1.position.y = 1.3;
    const c2 = new THREE.Mesh(new THREE.ConeGeometry(0.6, 1.1, 7), mat);
    c2.position.y = 2.05;
    c1.castShadow = c2.castShadow = true;
    g.add(c1, c2);
  } else {
    const c = new THREE.Mesh(rnd() < 0.5 ? new THREE.IcosahedronGeometry(0.85, 0) : new THREE.OctahedronGeometry(0.95, 0), mat);
    c.position.y = 1.45;
    c.rotation.set(rnd(), rnd() * 6, rnd());
    c.castShadow = true;
    g.add(c);
  }
  g.scale.setScalar(scale);
  return g;
}

function makeRulerTexture() {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 140;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f3e2a4';
  ctx.fillRect(0, 0, 1024, 140);
  ctx.strokeStyle = 'rgba(60,50,40,0.75)';
  ctx.lineWidth = 2;
  for (let i = 0; i <= 64; i++) {
    const x = 8 + i * 15.75;
    const big = i % 4 === 0;
    ctx.beginPath();
    ctx.moveTo(x, 140);
    ctx.lineTo(x, 140 - (big ? 44 : i % 2 === 0 ? 30 : 18));
    ctx.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* ---------------- 纸城堡 ---------------- */
class Castle {
  constructor(team, world) {
    this.team = team;
    this.isBase = true;
    this.radius = BASE.radius;
    // 联机的加入者看到的是镜像的世界：自己的城堡在下方、是蓝色。
    // 位置和朝向按“占的是哪个位置”算（pos），颜色和归属按“是哪一方”算（team）
    const pi = this.pos = world.mirror ? 1 - team : team;
    const p = WORLD.basePos[pi];
    this.x = p.x;
    this.z = p.z;
    this.world = world;
    this.T = world.T;
    // 城门朝向（世界的 z 方向）：下方的城堡门朝着战场中央（-z）；上方的相反
    this.facing = pi === 0 ? -1 : 1;
    this.towerCd = 3;
    this.hp = BASE.hp;
    this.maxHp = BASE.hp;
    this.shell = BASE.shell;
    this.maxShell = BASE.shell;
    this.shellAlive = true;
    this.alive = true;
    this.build();
  }

  // 箭塔每局随机放在四座角楼中的一座上
  static pickTower() {
    return [Math.random() < 0.5 ? -1 : 1, Math.random() < 0.5 ? -1 : 1];
  }

  build(tower) {
    const T = this.T, info = TEAM_INFO[this.team];
    const g = this.group = new THREE.Group();
    g.position.set(this.x, 0, this.z);
    g.rotation.y = this.pos === 1 ? Math.PI : 0; // 正面朝向战场中央
    const wallMat = this.wallMat = new THREE.MeshLambertMaterial({ map: T.brick });
    const keepMat = this.keepMat = new THREE.MeshLambertMaterial({ map: T.brickDoor });
    const roofMat = lam(info.roof);
    const darkMat = lam('#5a3d29', false);
    const add = (mesh, x, y, z, shadow = true) => {
      mesh.position.set(x, y, z);
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      g.add(mesh);
      return mesh;
    };
    const Y0 = 0.14, H = 2.1, TH = 0.5, R = 3.2;
    const plate = add(new THREE.Mesh(new THREE.BoxGeometry(9.4, Y0, 9.4), lam('#e7dcc3', false)), 0, Y0 / 2, 0, false);
    // 外壳 = 城墙 + 城垛 + 四角塔楼 + 箭塔 + 门框：外壳被打破时它们一起塌掉（底板不算）
    const shell = this.shellMeshes = [];
    add(new THREE.Mesh(new THREE.BoxGeometry(TH, H, R * 2), wallMat), -R, Y0 + H / 2, 0);
    add(new THREE.Mesh(new THREE.BoxGeometry(TH, H, R * 2), wallMat), R, Y0 + H / 2, 0);
    add(new THREE.Mesh(new THREE.BoxGeometry(R * 2 + TH, H, TH), wallMat), 0, Y0 + H / 2, R);
    const seg = R - 0.9;
    add(new THREE.Mesh(new THREE.BoxGeometry(seg, H, TH), wallMat), -(0.9 + seg / 2), Y0 + H / 2, -R);
    add(new THREE.Mesh(new THREE.BoxGeometry(seg, H, TH), wallMat), 0.9 + seg / 2, Y0 + H / 2, -R);
    // 门洞（正面，院子唯一的出入口）：两根门柱 + 一道门框，门本身是开着的
    add(new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.5, TH + 0.12), darkMat), 0, Y0 + H - 0.25, -R);
    add(new THREE.Mesh(new THREE.BoxGeometry(0.22, H, TH + 0.1), darkMat), -1.0, Y0 + H / 2, -R);
    add(new THREE.Mesh(new THREE.BoxGeometry(0.22, H, TH + 0.1), darkMat), 1.0, Y0 + H / 2, -R);
    // 城垛
    const boxes = [];
    for (let z = -R + 0.35; z <= R - 0.3; z += 0.95) {
      boxes.push([0.46, 0.45, 0.46, -R, Y0 + H + 0.225, z]);
      boxes.push([0.46, 0.45, 0.46, R, Y0 + H + 0.225, z]);
    }
    for (let x = -R + 0.35; x <= R - 0.3; x += 0.95) {
      boxes.push([0.46, 0.45, 0.46, x, Y0 + H + 0.225, R]);
      if (Math.abs(x) > 1.15) boxes.push([0.46, 0.45, 0.46, x, Y0 + H + 0.225, -R]);
    }
    add(new THREE.Mesh(mergeBoxes(boxes), wallMat), 0, 0, 0);
    // 箭塔每局随机架在一座角楼上（射程以它自己的位置算，离它远的那一侧就是突破口）。
    // 这座角楼不戴尖顶，改成平顶炮台，一眼就能看出箭塔在哪
    const [tx, tz] = this.towerCorner = tower || Castle.pickTower();
    // 四角塔楼
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        add(new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.9, 4.0, 8), wallMat), sx * R, Y0 + 2.0, sz * R);
        if (sx === tx && sz === tz) continue;
        add(new THREE.Mesh(new THREE.ConeGeometry(1.14, 1.5, 8), roofMat), sx * R, Y0 + 4.0 + 0.75, sz * R);
      }
    }
    // 炮台：木平台 + 本队颜色的围边
    const deckY = Y0 + 4.0;
    add(new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.22, 1.9), darkMat), tx * R, deckY + 0.11, tz * R);
    const px = tx * R, pz = tz * R, rimY = deckY + 0.22 + 0.13;
    add(new THREE.Mesh(mergeBoxes([
      [1.9, 0.26, 0.26, px, rimY, pz - 0.82], [1.9, 0.26, 0.26, px, rimY, pz + 0.82],
      [0.26, 0.26, 1.38, px - 0.82, rimY, pz], [0.26, 0.26, 1.38, px + 0.82, rimY, pz],
    ]), lam(info.main)), 0, 0, 0);
    // 城门两侧挂的队旗（布面 + 金边 + 一颗白星），尖顶上的小三角旗
    const cloth = lam(info.main, false), trim = lam('#f6c445', false), white = lam('#ffffff', false);
    for (const sx of [-1, 1]) {
      add(new THREE.Mesh(new THREE.BoxGeometry(0.86, 1.25, 0.05), cloth), sx * 2.05, Y0 + 1.2, -R - 0.29, false);
      add(new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.12, 0.08), trim), sx * 2.05, Y0 + 1.86, -R - 0.3, false);
      add(new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.07), white), sx * 2.05, Y0 + 1.25, -R - 0.3, false).rotation.z = Math.PI / 4;
      for (const sz of [-1, 1]) {
        if (sx === tx && sz === tz) continue;
        add(new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.8, 4), darkMat), sx * R, Y0 + 5.85, sz * R, false);
        const pennant = new THREE.Mesh(GEO_FLAG, getFlagMats(T)[this.team]);
        pennant.scale.setScalar(0.48);
        add(pennant, sx * R, Y0 + 6.05, sz * R, false);
      }
    }
    // 到这里为止加进来的（除了底板）都是外壳
    shell.push(...g.children.filter(o => o.isMesh && o !== plate));
    // 主楼 + 尖顶
    add(new THREE.Mesh(new THREE.BoxGeometry(2.9, 3.9, 2.9), keepMat), 0, Y0 + 1.95, 0.5);
    add(new THREE.Mesh(new THREE.ConeGeometry(2.5, 1.9, 4), roofMat), 0, Y0 + 3.9 + 0.95, 0.5).rotation.y = Math.PI / 4;
    // 主楼上的窗户（正面两扇、两侧各一扇）和屋檐下的一圈金边
    const glass = lam('#2f3a52', false);
    for (const [wx, wz, ry] of [[-0.72, -0.96, 0], [0.72, -0.96, 0], [-1.46, 0.5, Math.PI / 2], [1.46, 0.5, Math.PI / 2]]) {
      add(new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.66, 0.06), glass), wx, Y0 + 3.0, wz, false).rotation.y = ry;
      add(new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.1, 0.1), lam('#e7dcc3', false)), wx, Y0 + 2.62, wz, false).rotation.y = ry;
    }
    add(new THREE.Mesh(new THREE.BoxGeometry(3.06, 0.14, 3.06), lam('#f6c445', false)), 0, Y0 + 3.9, 0.5, false);
    // 旗杆 + 旗
    add(new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 2.6, 5), darkMat), 0, Y0 + 3.9 + 1.9 + 1.2, 0.5);
    const flag = this.flag = new THREE.Mesh(GEO_FLAG, getFlagMats(T)[this.team]);
    flag.position.set(0, Y0 + 3.9 + 1.9 + 1.95, 0.5);
    g.add(flag);
    // 炮座 + 炮管：开火时炮管转向目标
    const cannon = this.cannon = new THREE.Group();
    cannon.position.set(tx * R, deckY + 0.22, tz * R);
    const cbase = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.46, 0.5, 8), lam(info.dark));
    cbase.position.y = 0.25;
    cbase.castShadow = true;
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.22, 1.7, 8), lam('#2f333b', false));
    barrel.rotation.x = -Math.PI / 2;
    barrel.position.set(0, 0.62, -0.55);
    cannon.add(cbase, barrel);
    g.add(cannon);
    shell.push(cannon);
    this.towerY = deckY + 0.22 + 0.62; // 炮弹从这里飞出去
    // 血条
    const bar = this.hpBar = new THREE.Group();
    bar.position.set(0, 8.7, 0);
    const bg = new THREE.Mesh(GEO_BAR_BG, MAT_BAR_BG);
    bg.scale.set(5.2, 0.42, 1);
    bg.renderOrder = 7;
    this.hpFill = new THREE.Mesh(GEO_BAR_FG, new THREE.MeshBasicMaterial({ color: info.main }));
    this.hpFill.scale.set(5.1, 0.3, 1);
    this.hpFill.position.set(-2.55, 0, 0.004);
    // 外壳那段血条（石灰色）叠在本体上面：外壳先掉，掉完露出本体的颜色
    this.shellFill = new THREE.Mesh(GEO_BAR_FG, new THREE.MeshBasicMaterial({ color: '#b9b2a2' }));
    this.shellFill.scale.set(5.1 * BASE.shell / (BASE.shell + BASE.hp), 0.3, 1);
    this.shellFill.position.set(-2.55, 0, 0.008);
    bar.add(bg, this.hpFill, this.shellFill);
    g.add(bar);
    this.world.group.add(g);
    // 箭塔在世界的位置（城堡模型整体转了 180° 的敌方城堡，本地坐标要跟着转）
    const tv = new THREE.Vector3(tx * R, 0, tz * R).applyAxisAngle(new THREE.Vector3(0, 1, 0), g.rotation.y);
    this.towerX = this.x + tv.x;
    this.towerZ = this.z + tv.z;
  }

  reset(tower) {
    if (this.group) this.disposeGroup(this.group);
    // 位置、朝向每次重开都重算：联机的加入者要按镜像摆
    const pi = this.pos = this.world.mirror ? 1 - this.team : this.team;
    this.x = WORLD.basePos[pi].x;
    this.z = WORLD.basePos[pi].z;
    this.facing = pi === 0 ? -1 : 1;
    this.hp = BASE.hp;
    this.maxHp = BASE.hp;
    this.shell = BASE.shell;
    this.maxShell = BASE.shell;
    this.shellAlive = true;
    this.alive = true;
    this.towerCd = 3;
    this.flashT = 0;
    this.build(tower);
  }

  // 这一点是不是在院子（城墙）里。门洞在城墙的厚度之内，站在门洞里的守军同样算“在城里”
  inside(x, z) {
    const lx = Math.abs((x - this.x) * this.facing), lz = Math.abs((z - this.z) * this.facing);
    return lx <= 3.2 + 0.25 && lz <= 3.2 + 0.25;
  }

  // 外壳被打破：城墙、角楼、箭塔一起塌成碎砖，主楼留着；之后箭塔不再开火，城门对所有人开放
  breakShell() {
    this.shellAlive = false;
    this.shell = 0;
    const list = this.shellMeshes.filter(m => m.parent === this.group);
    this.cannon.visible = false;
    for (const m of list) {
      if (m === this.cannon) continue;
      this.world.scene.attach(m);
      const a = Math.atan2(m.position.z, m.position.x) + (Math.random() - 0.5) * 0.8, sp = 1.2 + Math.random() * 2.6;
      this.world.debris.push({
        mesh: m, rest: false,
        vx: Math.cos(a) * sp, vz: Math.sin(a) * sp, vy: 1.5 + Math.random() * 3,
        wx: (Math.random() - 0.5) * 5, wy: (Math.random() - 0.5) * 5, wz: (Math.random() - 0.5) * 5,
      });
    }
  }

  disposeGroup(g) {
    g.removeFromParent();
    g.traverse(o => { if (o.geometry && o.geometry !== GEO_FLAG) o.geometry.dispose(); });
  }

  onHit() { this.flashT = 0.15; }
  aimAt(x, z) { this.cannon.rotation.y = Math.atan2(x - this.towerX, z - this.towerZ) - this.group.rotation.y - Math.PI; }
  // 头顶血条分两段：左边石灰色是外壳，右边本队颜色是本体。
  // fracTotal：外壳 + 本体占总血量的比例；fracShell：外壳占总血量的比例
  setHp(fracTotal, fracShell) {
    const sh = Math.max(0, Math.min(fracTotal, fracShell || 0));
    this.shellFill.scale.x = Math.max(0.001, 5.1 * sh);
    this.shellFill.position.x = -2.55;
    this.hpFill.scale.x = Math.max(0.001, 5.1 * Math.max(0, fracTotal - sh));
    this.hpFill.position.x = -2.55 + 5.1 * sh;
  }

  update(dt, camPos, t) {
    if (!this.alive) return;
    this.hpBar.rotation.y = Math.atan2(camPos.x - this.x, camPos.z - this.z) - this.group.rotation.y;
    this.flag.rotation.y = Math.sin(t * 3.1 + this.team) * 0.3;
    if (this.flashT > 0) {
      this.flashT -= dt;
      const f = Math.max(0, this.flashT / 0.15) * 0.5;
      this.wallMat.emissive.setScalar(f);
      this.keepMat.emissive.setScalar(f);
    }
  }

  // 被拆掉：所有零件带着速度飞出去
  explode() {
    this.alive = false;
    this.hp = 0;
    this.shell = 0;
    const list = [];
    this.group.traverse(o => { if (o.isMesh && o.parent !== this.hpBar) list.push(o); });
    this.hpBar.visible = false;
    for (const m of list) {
      this.world.scene.attach(m);
      const a = Math.random() * Math.PI * 2, sp = 2 + Math.random() * 6;
      this.world.debris.push({
        mesh: m, rest: false,
        vx: Math.cos(a) * sp, vz: Math.sin(a) * sp, vy: 5 + Math.random() * 7,
        wx: (Math.random() - 0.5) * 9, wy: (Math.random() - 0.5) * 9, wz: (Math.random() - 0.5) * 9,
      });
    }
    this.group.removeFromParent();
  }
}

/* ---------------- 墨水瓶（占领点） ---------------- */
class InkPot {
  // income：占住以后每秒多给多少墨水。大瓶子（收入高的）画得大一圈、戴金盖子
  constructor(index, x, z, world, income = ECON.potIncome) {
    this.income = income;
    this.rich = income > ECON.potIncome;
    this.index = index;
    this.x = x;
    this.z = z;
    this.radius = 1;
    this.world = world;
    this.T = world.T;
    this.cap = 0;
    this.owner = -1;
    this.shownOwner = -2;
    this.pop = 1;
    this.col = new THREE.Color();
    const T = this.T;
    const g = this.group = new THREE.Group();
    g.position.set(this.x, 0, this.z);
    const glass = lam('#22304f');
    const mk = (geo, mat, y, shadow = true) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.y = y;
      m.castShadow = shadow;
      m.receiveShadow = true;
      g.add(m);
      return m;
    };
    mk(new THREE.CylinderGeometry(0.92, 1.04, 1.3, 8), glass, 0.65);
    this.label = mk(new THREE.CylinderGeometry(1.0, 1.065, 0.5, 8), lam('#f4ecd6'), 0.62, false); // 瓶身的标签：谁占了就变成谁的颜色
    mk(new THREE.CylinderGeometry(0.48, 0.6, 0.42, 8), glass, 1.51);
    mk(new THREE.CylinderGeometry(0.57, 0.57, 0.32, 8), lam(this.rich ? '#f6c445' : '#1b1b1f'), 1.88);
    const pole = mk(new THREE.CylinderGeometry(0.035, 0.035, 3.9, 5), lam('#c9a26b', false), 1.95);
    pole.position.x = 1.35;
    pole.position.z = 0.25;
    this.flag = new THREE.Mesh(GEO_FLAG, getFlagMats(T)[2]);
    this.flag.position.set(1.35, 3.2, 0.25);
    g.add(this.flag);
    this.ring = new THREE.Mesh(GEO_FLAT, new THREE.MeshBasicMaterial({ map: T.ringDash, transparent: true, depthWrite: false, color: 0x8a8f9c, opacity: 0.75 }));
    this.ring.position.y = 0.045;
    this.ring.renderOrder = 2;
    this.ring.scale.set(ECON.capRadius * RING_K, 1, ECON.capRadius * RING_K);
    g.add(this.ring);
    if (this.rich) {
      // 只放大瓶子本身；占领圈的大小不变（规则一样）
      for (const m of g.children) if (m !== this.ring && m !== this.flag && m !== pole) { m.scale.multiplyScalar(1.3); m.position.y *= 1.3; }
      this.flag.position.y += 0.5;
      pole.position.y += 0.5;
    }
    world.group.add(g);
    this.sync();
  }

  dispose() {
    this.group.removeFromParent();
    this.group.traverse(o => { if (o.geometry && o.geometry !== GEO_FLAT && o.geometry !== GEO_FLAG) o.geometry.dispose(); });
  }

  reset() {
    this.stash = 0; // 被占着的时候攒下的墨水：谁把瓶子抢过去就归谁
    this.lastOwner = -1;
    this.cap = 0;
    this.owner = -1;
    this.shownOwner = -2;
    this.pop = 1;
    this.sync();
  }

  // 圆圈颜色 = 中立灰 → 占领方颜色；旗子换成占领方的
  sync() {
    const shown = this.owner >= 0 ? this.owner : 2;
    if (shown !== this.shownOwner) {
      this.shownOwner = shown;
      this.flag.material = getFlagMats(this.T)[shown];
      this.label.material.color.set(this.owner >= 0 ? TEAM_INFO[this.owner].light : '#f4ecd6');
      if (this.owner >= 0) this.pop = 0;
    }
    const t = Math.min(1, Math.abs(this.cap));
    const team = this.cap > 0 ? 0 : 1;
    this.ring.material.color.copy(this.col.set('#8a8f9c').lerp(new THREE.Color(TEAM_INFO[team].main), t));
    this.ring.material.opacity = 0.6 + 0.35 * t;
  }

  update(dt, t) {
    this.flag.rotation.y = Math.sin(t * 3.4 + this.index * 1.7) * 0.32;
    if (this.pop < 1) {
      this.pop = Math.min(1, this.pop + dt / 0.4);
      const k = this.pop, c1 = 1.70158, c3 = c1 + 1;
      const s = 1 + c3 * Math.pow(k - 1, 3) + c1 * Math.pow(k - 1, 2);
      this.flag.scale.set(Math.max(0.01, s), Math.max(0.01, s), 1);
    }
  }
}

/* ---------------- 整个世界 ---------------- */
// 每局随机一次箭塔在哪座角楼：联机时房主抽好发给加入者
export const pickTowerCorners = () => [Castle.pickTower(), Castle.pickTower()];

export class PaperWorld {
  // opts.headless：不画装饰（Node 里跑数值模拟时用，没有画布）
  constructor(scene, T, opts = {}) {
    this.scene = scene;
    this.T = T;
    this.headless = !!opts.headless;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.nav = new NavGrid(WORLD.playW, WORLD.playH, 0.5);
    this.mirror = false; // 联机的加入者：城堡按镜像摆（自己的在下方）
    this.debris = [];
    this.pots = [];
    this.mountains = [];
    this.buildDesk();
    this.buildPaper();
    this.bases = [new Castle(0, this), new Castle(1, this)];
    for (const b of this.bases) this.groundShade(this.group, b.x, b.z, 14.5, 14.5, 0.34);
    this.buildZones();
    this.loadMap(opts.map || 'classic');
  }

  // 贴地的一团软阴影：让山、树、瓶子、城堡“坐”在纸上，而不是飘着
  groundShade(parent, x, z, sx, sz = sx, opacity = 0.3) {
    if (this.headless) return;
    if (!this.shadeMat) this.shadeMat = {};
    const mat = this.shadeMat[opacity] || (this.shadeMat[opacity] = new THREE.MeshBasicMaterial({ map: this.T.soft, color: '#2a2018', transparent: true, opacity, depthWrite: false }));
    const m = new THREE.Mesh(GEO_FLAT, mat);
    m.position.set(x, 0.024, z);
    m.scale.set(sx, 1, sz);
    m.renderOrder = 1.2;
    parent.add(m);
  }

  // 换地图：地形、墨水瓶、寻路网格全部重建（城堡的位置每张图都一样）
  loadMap(key) {
    const map = mapOf(key), nav = this.nav;
    if (this.map === map) return;
    this.map = map;
    this.mapKey = map.key;
    if (this.terrain) {
      this.terrain.removeFromParent();
      this.terrain.traverse(o => {
        if (o.isLineSegments) o.geometry.dispose();
        if (!o.isMesh) return;
        if (o.geometry !== GEO_FLAT) o.geometry.dispose();
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) { if (m.map && m.userData.ownMap) m.map.dispose(); if (m !== RIDGE_MAT) m.dispose(); }
      });
    }
    for (const p of this.pots) p.dispose();
    this.terrain = new THREE.Group();
    this.group.add(this.terrain);
    nav.clear();
    this.pots = map.pots.map(([x, z, rich], i) => new InkPot(i, x, z, this, rich ? ECON.richIncome : ECON.potIncome));
    this.shadeMat = null; // 上一张图的阴影材质已经跟着地形一起释放了
    for (const p of this.pots) this.groundShade(this.terrain, p.x, p.z, 3.6, 3.6, 0.3);
    for (const b of this.bases) nav.buildCastle(b.team, b.x, b.z, b.facing);
    for (const p of this.pots) nav.blockCircle(p.x, p.z, p.rich ? 1.6 : 1.25);
    this.buildTerrain(map);
    nav.bake();
    if (!this.headless) this.buildMarks(map);
  }

  buildDesk() {
    if (this.headless) return;
    this.deskMat = new THREE.MeshLambertMaterial({ map: this.T.desks.wood });
    const wood = new THREE.Mesh(new THREE.PlaneGeometry(440, 440), this.deskMat);
    wood.rotation.x = -Math.PI / 2;
    wood.position.y = -0.09;
    wood.receiveShadow = true;
    this.group.add(wood);
    const rnd = mulberry32(88);

    // 铅笔：沿本地 Y 轴拼好再放倒
    const pencil = new THREE.Group();
    const part = (geo, color, y) => {
      const m = new THREE.Mesh(geo, lam(color));
      m.position.y = y;
      m.castShadow = true;
      pencil.add(m);
    };
    part(new THREE.CylinderGeometry(0.5, 0.5, 13.7, 6), '#f2b632', 0.15);
    part(new THREE.CylinderGeometry(0.52, 0.52, 1.0, 10), '#c9ccd2', -7.2);
    part(new THREE.CylinderGeometry(0.49, 0.49, 1.3, 10), '#f08a9b', -8.35);
    part(new THREE.ConeGeometry(0.5, 2.0, 8), '#e6c79a', 8.0);
    part(new THREE.ConeGeometry(0.17, 0.8, 8), '#2d2a2e', 9.15);
    pencil.rotation.z = -Math.PI / 2;
    const pg = new THREE.Group();
    pg.add(pencil);
    pg.position.set(40, 0.41, -4);
    pg.rotation.y = -0.32;
    this.group.add(pg);

    // 橡皮
    const eraser = new THREE.Group();
    const eBody = new THREE.Mesh(new THREE.BoxGeometry(4.6, 1.5, 2.1), lam('#fbf8f1', false));
    eBody.position.y = 0.75;
    eBody.castShadow = true;
    const eBand = new THREE.Mesh(new THREE.BoxGeometry(2.0, 1.56, 2.16), lam('#4f86e0', false));
    eBand.position.y = 0.75;
    eBand.castShadow = true;
    eraser.add(eBody, eBand);
    eraser.position.set(-38, -0.09, 10);
    eraser.rotation.y = 0.55;
    this.group.add(eraser);

    // 尺子
    const side = lam('#e3cf8c', false);
    const top = new THREE.MeshLambertMaterial({ map: makeRulerTexture() });
    const ruler = new THREE.Mesh(new THREE.BoxGeometry(24, 0.16, 3.2), [side, side, top, side, side, side]);
    ruler.position.set(42.5, -0.01, 12);
    ruler.rotation.y = -0.1;
    ruler.castShadow = true;
    ruler.receiveShadow = true;
    this.group.add(ruler);

    // 便利贴：几张贴在桌上的小纸片，上面有几道铅笔字
    for (const [x, z, rot, col] of [[-37.5, -9, 0.22, '#ffe873'], [-36.2, -7.6, -0.12, '#ffb3c7'], [37, 4.5, -0.3, '#b9e6ff'], [-39, 19, 0.4, '#c9f0b0']]) {
      const note = new THREE.Group();
      const pad = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.07, 4.2), lam(col, false));
      pad.receiveShadow = true;
      pad.castShadow = true;
      note.add(pad);
      for (let k = 0; k < 3; k++) {
        const line = new THREE.Mesh(new THREE.BoxGeometry(2.2 + rnd() * 1.2, 0.02, 0.12), lam('#5a5046', false));
        line.position.set(-0.3 + rnd() * 0.4, 0.045, -0.9 + k * 0.85);
        note.add(line);
      }
      note.position.set(x, -0.05, z);
      note.rotation.y = rot;
      this.group.add(note);
    }
    // 回形针和图钉
    const clipMat = new THREE.MeshLambertMaterial({ color: '#b9c0cc' });
    for (const [x, z, rot] of [[34, -9.5, 0.6], [35.6, -8.4, -0.9], [-33.5, 2.5, 2.1], [33, 24, 0.2]]) {
      const clip = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.07, 5, 14), clipMat);
      clip.rotation.set(Math.PI / 2, 0, rot);
      clip.scale.set(1, 2.1, 1);
      clip.position.set(x, -0.03, z);
      clip.castShadow = true;
      this.group.add(clip);
    }
    for (const [x, z, col] of [[-34, -17, '#ee574c'], [-32.6, -18.2, '#3f7df2'], [36.5, 14.5, '#f6c445'], [31.5, -22, '#6fae5a']]) {
      const pin = new THREE.Group();
      const head = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.5, 0.3, 10), lam(col, false));
      head.position.y = 0.62;
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.34, 0.5, 8), lam(col, false));
      neck.position.y = 0.3;
      const needle = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.01, 0.6, 5), clipMat);
      needle.position.y = -0.2;
      pin.add(head, neck, needle);
      pin.traverse(o => { o.castShadow = true; });
      pin.position.set(x, 0.2, z);
      pin.rotation.set(1.25, rnd() * 6, 0);
      this.group.add(pin);
    }
    // 一卷胶带
    const tape = new THREE.Mesh(new THREE.TorusGeometry(1.5, 0.62, 8, 22), lam('#f3e9c6', false));
    tape.rotation.x = Math.PI / 2;
    tape.scale.set(1, 1, 1.35);
    tape.position.set(-37, 0.75, -24);
    tape.castShadow = true;
    this.group.add(tape);

    // 桌上散落的纸团和纸屑
    const ballGeo = crumpleGeometry(1, 1, 13);
    const ballMat = lam('#f1ece0');
    for (const [x, s, z] of [[-34, 0.6, -13], [35, 0.5, 20], [-32, 0.45, 25], [41, 0.7, -16]]) {
      const b = new THREE.Mesh(ballGeo, ballMat);
      b.position.set(x, -0.09 + s * 0.82, z);
      b.scale.setScalar(s);
      b.rotation.set(rnd() * 6, rnd() * 6, 0);
      b.castShadow = true;
      this.group.add(b);
    }
    const scrapCols = ['#3f7df2', '#ee574c', '#f6c445', '#ffffff', '#86c06a', '#ee574c'];
    scrapCols.forEach((c, i) => {
      const m = new THREE.Mesh(GEO_FLAT, new THREE.MeshLambertMaterial({ color: c, side: THREE.DoubleSide }));
      const ang = rnd() * Math.PI * 2, d = 30.5 + rnd() * 9;
      m.position.set(Math.cos(ang) * d * 1.15, -0.085, Math.sin(ang) * d * 0.8);
      m.rotation.y = rnd() * Math.PI;
      m.scale.setScalar(0.5 + rnd() * 0.8);
      this.group.add(m);
    });
  }

  buildPaper() {
    const geo = new THREE.PlaneGeometry(WORLD.paperW, WORLD.paperH, 96, 72);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      pos.setY(i, 0.012 * Math.sin(x * 0.55 + 1.3) * Math.cos(z * 0.47) + 0.006 * Math.sin(x * 1.7 - z * 0.9));
    }
    geo.computeVertexNormals();
    this.paperMat = new THREE.MeshLambertMaterial({ map: this.T.papers.grid, alphaTest: 0.5, side: THREE.DoubleSide });
    const paper = new THREE.Mesh(geo, this.paperMat);
    paper.receiveShadow = true;
    paper.castShadow = true;
    this.group.add(paper);
  }

  // 地形：关于中心点对称，两个玩家看到的地图一模一样。
  // 纸山能爬（慢，远程站上去射程更远），墨渍只是走得慢，树、纸团、橡皮墙、墨水河挡路
  buildTerrain(map) {
    const rnd = mulberry32(2024 + map.key.length * 7);
    const nav = this.nav, G = this.terrain, HX = WORLD.playW / 2, HZ = WORLD.playH / 2;
    const cols = ['#8fb98a', '#a7c590', '#d9c69a', '#b9cfa0'];
    this.mountains = [];
    // 墨水河：一条深色的墨带，边缘不齐，中间有几道反光
    const inkMat = new THREE.MeshBasicMaterial({ color: '#1f2a48', transparent: true, opacity: 0.86, depthWrite: false });
    const glintMat = new THREE.MeshBasicMaterial({ color: '#8fa8e6', transparent: true, opacity: 0.28, depthWrite: false });
    for (const [ax, az, bx, bz] of map.rivers) {
      const x0 = Math.min(ax, bx), x1 = Math.max(ax, bx), z0 = Math.min(az, bz), z1 = Math.max(az, bz);
      nav.blockRect(x0, z0, x1, z1);
      const w = x1 - x0, h = z1 - z0, n = Math.max(2, Math.round(w / 0.8));
      const geo = new THREE.PlaneGeometry(w, h, n, 1).rotateX(-Math.PI / 2);
      const pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) pos.setZ(i, pos.getZ(i) + Math.sign(pos.getZ(i)) * (rnd() * 0.34 - 0.08));
      const m = new THREE.Mesh(geo, inkMat);
      m.position.set((x0 + x1) / 2, 0.03, (z0 + z1) / 2);
      m.renderOrder = 1.4;
      G.add(m);
      for (let k = 0; k < Math.round(w / 3); k++) {
        const g = new THREE.Mesh(GEO_FLAT, glintMat);
        g.scale.set(0.9 + rnd() * 1.6, 1, 0.07);
        g.position.set(x0 + 0.8 + rnd() * (w - 1.6), 0.034, z0 + 0.3 + rnd() * (h - 0.6));
        g.renderOrder = 1.5;
        G.add(g);
      }
    }
    // 桥：一把横在河上的尺子（河在这里本来就留了缺口，桥只是画出来的样子）
    const tilts = map.bridges.map(() => (rnd() - 0.5) * 0.05); // 随机数照常取：无界面模拟和浏览器里摆出来的树要一样
    if (map.bridges.length && !this.headless) {
      const side = lam('#e3cf8c', false);
      for (const [i, [x, z, len, wid, upright]] of map.bridges.entries()) {
        const tex = makeRulerTexture();
        const top = new THREE.MeshLambertMaterial({ map: tex });
        top.userData.ownMap = true;
        const b = new THREE.Mesh(new THREE.BoxGeometry(len, 0.07, wid), [side, side, top, side, side, side]);
        b.position.set(x, 0.035, z);
        b.rotation.y = (upright ? Math.PI / 2 : 0) + tilts[i];
        b.receiveShadow = true;
        // 两侧各压一支铅笔当栏杆，桥的轮廓清楚一点
        for (const sd of [-1, 1]) {
          const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, len + 0.5, 6), lam(sd < 0 ? '#f2b632' : '#ee8f5a'));
          rail.rotation.z = Math.PI / 2;
          rail.position.set(0, 0.13, sd * (wid / 2 - 0.05));
          rail.castShadow = true;
          b.add(rail);
        }
        G.add(b);
      }
    }
    // 橡皮墙：一块接一块的橡皮，摆得不太齐
    const ERASERS = [['#fbf8f1', '#4f86e0'], ['#f6a5b3', '#fbf8f1'], ['#fbf8f1', '#ee8f5a'], ['#bfe0c8', '#fbf8f1']];
    for (const [ax, az, bx, bz] of map.walls) {
      const x0 = Math.min(ax, bx), x1 = Math.max(ax, bx), z0 = Math.min(az, bz), z1 = Math.max(az, bz);
      nav.blockRect(x0, z0, x1, z1);
      this.groundShade(G, (x0 + x1) / 2, (z0 + z1) / 2 + 0.25, (x1 - x0) * 1.04, (z1 - z0) * 2.6, 0.3);
      const d = z1 - z0, n = Math.max(1, Math.round((x1 - x0) / 3.1)), len = (x1 - x0) / n;
      for (let i = 0; i < n; i++) {
        const [c0, c1] = ERASERS[Math.floor(rnd() * ERASERS.length)], hgt = 0.95 + rnd() * 0.25;
        const e = new THREE.Group();
        const body = new THREE.Mesh(new THREE.BoxGeometry(len - 0.1, hgt, d - 0.1), lam(c0, false));
        const band = new THREE.Mesh(new THREE.BoxGeometry((len - 0.1) * 0.46, hgt + 0.04, d - 0.06), lam(c1, false));
        body.castShadow = band.castShadow = true;
        body.receiveShadow = true;
        e.add(body, band);
        e.position.set(x0 + len * (i + 0.5), hgt / 2, (z0 + z1) / 2 + (rnd() - 0.5) * 0.12);
        e.rotation.y = (rnd() - 0.5) * 0.07;
        G.add(e);
      }
    }
    map.peaks.forEach(([x, z, r, h], i) => {
      const m = makeMountain(r, h, 5, cols[i % cols.length], this.T, i + 1);
      m.position.set(x, 0, z);
      m.rotation.y = rnd() * 6.28;
      G.add(m);
      this.groundShade(G, x + 0.25, z + 0.2, r * 2.9, r * 2.9, 0.3);
      this.mountains.push({ x, z, r, h });
      nav.roughCircle(x, z, r * 0.92, 1); // 纸山：能走，慢
    });
    // 墨渍：踩上去走得慢。底下一层边缘清晰的不规则墨迹，上面几层柔和的晕染
    const blotMat = new THREE.MeshBasicMaterial({ map: this.T.soft, color: '#232a3a', transparent: true, opacity: 0.4, depthWrite: false });
    const blotCore = new THREE.MeshBasicMaterial({ color: '#1c2130', transparent: true, opacity: 0.34, depthWrite: false });
    for (const [x, z, br] of map.blots) {
      const rr0 = mulberry32(Math.round(Math.abs(x) * 7 + Math.abs(z) * 3) + 999);
      const geo = new THREE.CircleGeometry(br * 0.9, 22).rotateX(-Math.PI / 2);
      const pos = geo.attributes.position;
      for (let i = 1; i < pos.count; i++) { const k = 0.72 + rr0() * 0.42; pos.setX(i, pos.getX(i) * k); pos.setZ(i, pos.getZ(i) * k); }
      const core = new THREE.Mesh(geo, blotCore);
      core.position.set(x, 0.028, z);
      core.rotation.y = rnd() * 6.28;
      core.renderOrder = 1.4;
      G.add(core);
      for (let k = 0; k < 3; k++) {
        const m = new THREE.Mesh(GEO_FLAT, blotMat);
        const rr = br * (0.6 + rnd() * 0.35);
        m.scale.set(rr * 2.19, 1, rr * 2.19);
        m.position.set(x + (rnd() - 0.5) * br * 0.9, 0.03 + k * 0.002, z + (rnd() - 0.5) * br * 0.9);
        m.rotation.y = rnd() * 6.28;
        m.renderOrder = 1.5;
        G.add(m);
      }
      nav.roughCircle(x, z, br * 0.95, 2);
    }
    // 只在四周都空旷的位置放障碍物，免得把通道堵死；也不放在纸山和墨渍上
    const freeAt = (x, z) => !nav.blockedAt(x, z) && !nav.roughAt(x, z);
    const openAt = (x, z) => freeAt(x, z) && [[2.3, 0], [-2.3, 0], [0, 2.3], [0, -2.3]].every(([dx, dz]) => freeAt(x + dx, z + dz));
    const tooClose = (x, z, pots, bases) =>
      map.pots.some(p => Math.hypot(p[0] - x, p[1] - z) < pots) || WORLD.basePos.some(b => Math.hypot(b.x - x, b.z - z) < bases);
    // 挑一个位置，它和它关于中心对称的那个位置都合格才放，两处一起放
    const pair = (x, z, ok) => (ok(x, z) && ok(-x, -z) ? [[x, z], [-x, -z]] : null);
    const feet = map.peaks.length ? map.peaks : [[0, 8, 3, 0]];
    let placed = 0, tries = 0;
    while (placed < map.trees * 2 && tries++ < 1200) {
      const pk = feet[Math.floor(rnd() * feet.length)];
      const a = rnd() * Math.PI * 2, d = pk[2] * (1.05 + rnd() * 0.75);
      const x = pk[0] + Math.cos(a) * d, z = pk[1] + Math.sin(a) * d;
      if (Math.abs(x) > HX - 1 || Math.abs(z) > HZ - 1) continue;
      const spots = pair(x, z, (px, pz) => !tooClose(px, pz, 6.5, 10.5) && openAt(px, pz));
      if (!spots) continue;
      const kind = rnd() < 0.7 ? 0 : 1, sc = 0.75 + rnd() * 0.5, rot = rnd() * 6.28;
      for (const [px, pz] of spots) {
        const t = makeTree(kind, sc, this.T, placed + 3);
        t.position.set(px, 0, pz);
        t.rotation.y = rot;
        G.add(t);
        this.groundShade(G, px, pz, 2.3 * sc, 2.3 * sc, 0.3);
        nav.blockCircle(px, pz, 0.5);
      }
      placed++;
    }
    // 纸张上下边缘外的装饰树（不在战场里，没有碰撞）
    for (let i = 0; i < 20; i++) {
      const x = -26 + rnd() * 52, top = rnd() < 0.5;
      const z = top ? -HZ - 2.7 - rnd() * 0.7 : HZ + 2.6 + rnd() * 0.6;
      const t = makeTree(rnd() < 0.6 ? 0 : 1, 0.7 + rnd() * 0.5, this.T, 100 + i);
      t.position.set(x, 0, z);
      t.rotation.y = rnd() * 6.28;
      G.add(t);
    }
    // 揉皱的纸团当石头
    const rockGeo = crumpleGeometry(0.6, 1, 9);
    let n = 0;
    tries = 0;
    while (n < map.rocks * 2 && tries++ < 600) {
      const x = (rnd() * 2 - 1) * (HX - 2), z = (rnd() * 2 - 1) * (HZ - 4);
      const spots = pair(x, z, (px, pz) => !tooClose(px, pz, 7.5, 9.5) && openAt(px, pz));
      if (!spots) continue;
      const sc = 0.6 + rnd() * 0.8, rot = [rnd() * 3, rnd() * 3, rnd() * 3];
      for (const [px, pz] of spots) {
        const m = new THREE.Mesh(n ? rockGeo.clone() : rockGeo, lam('#e9e4d8'));
        m.position.set(px, 0.3, pz);
        m.scale.setScalar(sc);
        m.rotation.set(rot[0], rot[1], rot[2]);
        m.castShadow = true;
        G.add(m);
        this.groundShade(G, px, pz, 2.1 * sc, 2.1 * sc, 0.3);
        nav.blockCircle(px, pz, 0.62);
      }
      n++;
    }
  }

  // 画在纸上的铅笔记号：战场边框、两边的部署圈、墨水瓶的占领圈、几条行军路线（每张地图一张，盖在纸面上）
  buildMarks(map) {
    const S = 22, W = WORLD.paperW, H = WORLD.paperH, HX = WORLD.playW / 2, HZ = WORLD.playH / 2, nav = this.nav;
    const { canvas, ctx } = makeCanvas(W * S, H * S);
    const pen = new Pen(ctx, x => (x + W / 2) * S, z => (z + H / 2) * S, S, 17);
    const r = mulberry32(31), J = 0.09, PENCIL = a => `rgba(58,60,84,${a})`;
    pen.shape(Pen.rrect(-HX, -HZ, HX, HZ, 0.6), { stroke: PENCIL(0.55), lw: 0.1, jitter: J });
    WORLD.basePos.forEach((b, i) => {
      const col = i === 0 ? 'rgba(63,125,242,0.5)' : 'rgba(238,87,76,0.5)';
      pen.shape(Pen.circle(b.x, b.z, WORLD.deployRadius, 44), { stroke: col, lw: 0.09, jitter: J });
      pen.shape(Pen.star(b.x, b.z, 1.25, 0.52, 5), { stroke: col, lw: 0.08, jitter: 0.05 });
    });
    for (const [px, pz, rich] of map.pots) {
      pen.shape(Pen.circle(px, pz, ECON.capRadius, 40), { stroke: PENCIL(0.45), lw: 0.08, jitter: J });
      if (rich) pen.shape(Pen.star(px, pz, ECON.capRadius + 0.75, ECON.capRadius + 0.3, 16), { stroke: 'rgba(214,160,30,0.6)', lw: 0.08, jitter: 0.05 });
      for (let k = 0; k < 8; k++) {
        const a = r() * 6.283, d = 1.7 + r() * 1.4;
        pen.dot(px + Math.cos(a) * d, pz + Math.sin(a) * d, 0.09 + r() * 0.2, 'rgba(28,36,62,0.5)', { stroke: null, jitter: 0.02 });
      }
    }
    // 行军路线：从我方城门口经每个路口到敌方城门口，照着寻路结果画成虚线
    ctx.setLineDash([S * 0.75, S * 0.55]);
    const A = WORLD.basePos[0], B = WORLD.basePos[1];
    for (const lx of map.lanes) {
      const mid = nav.nearestFree(lx, 0, 12) || { x: lx, z: 0 };
      const leg = (from, to) => [[from.x, from.z], ...nav.extractPath(from.x, from.z, to.x, to.z, nav.computeFlow(to.x, to.z)).map(p => [p.x, p.z])];
      const pts = [...leg({ x: A.x + lx * 0.12, z: A.z - 6.2 }, mid), ...leg(mid, { x: B.x + lx * 0.12, z: B.z + 6.2 }).slice(1)];
      pen.strokeOpen(pts, PENCIL(0.36), 0.09, { smooth: true, jitter: J });
    }
    ctx.setLineDash([]);
    const tex = canvasTexture(canvas, { aniso: 8 });
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
    mat.userData.ownMap = true;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(W, H).rotateX(-Math.PI / 2), mat);
    m.position.y = 0.022;
    m.renderOrder = 1;
    this.terrain.add(m);
  }

  // 这一点的纸面高度：站在纸山上时单位要抬高。按圆锥算，比山的实际表面略低一点
  groundY(x, z) {
    let y = 0;
    for (const m of this.mountains) {
      const d = Math.hypot(x - m.x, z - m.z);
      if (d < m.r) y = Math.max(y, m.h * (1 - d / m.r) * 0.9);
    }
    return y;
  }

  buildZones() {
    this.zoneGroup = new THREE.Group();
    this.zoneGroup.visible = false;
    this.group.add(this.zoneGroup);
    this.zones = [];
    for (let i = 0; i < 7; i++) {
      const m = new THREE.Mesh(GEO_FLAT, new THREE.MeshBasicMaterial({ map: this.T.ringDash, transparent: true, depthWrite: false, color: '#3f7df2', opacity: 0.85 }));
      m.position.y = 0.05;
      m.renderOrder = 3;
      m.visible = false;
      this.zoneGroup.add(m);
      this.zones.push(m);
    }
  }

  setDeployZones(list) {
    this.zoneGroup.visible = !!list;
    if (!list) return;
    this.zones.forEach((m, i) => {
      const z = list[i];
      m.visible = !!z;
      if (z) {
        m.position.set(z.x, 0.05, z.z);
        m.scale.set(z.r * RING_K, 1, z.r * RING_K);
      }
    });
  }

  explodeBase(team) { this.bases[team].explode(); }

  // 切换战场主题（纸张 + 桌面）
  setTheme(th) {
    const paper = this.T.papers[th.paper] || this.T.papers.grid;
    const desk = this.T.desks[th.desk] || this.T.desks.wood;
    if (this.paperMat.map !== paper) { this.paperMat.map = paper; this.paperMat.needsUpdate = true; }
    if (this.deskMat.map !== desk) { this.deskMat.map = desk; this.deskMat.needsUpdate = true; }
  }

  reset(opts) {
    if (opts && opts.map) this.loadMap(opts.map);
    for (const d of this.debris) {
      d.mesh.removeFromParent();
      d.mesh.geometry.dispose();
    }
    this.debris.length = 0;
    // towers：联机时用房主发来的箭塔位置（两边要一样）
    for (const b of this.bases) { b.reset(opts && opts.towers ? opts.towers[b.team] : null); this.nav.buildCastle(b.team, b.x, b.z, b.facing); }
    for (const p of this.pots) p.reset();
    this.setDeployZones(null);
  }

  update(dt, camPos, t) {
    for (const b of this.bases) b.update(dt, camPos, t);
    for (const p of this.pots) p.update(dt, t);
    for (const d of this.debris) {
      if (d.rest) continue;
      d.vy -= 24 * dt;
      const m = d.mesh;
      m.position.x += d.vx * dt;
      m.position.y += d.vy * dt;
      m.position.z += d.vz * dt;
      m.rotation.x += d.wx * dt;
      m.rotation.y += d.wy * dt;
      m.rotation.z += d.wz * dt;
      if (m.position.y < 0.3) {
        m.position.y = 0.3;
        d.vy = -d.vy * 0.25;
        d.vx *= 0.6; d.vz *= 0.6; d.wx *= 0.5; d.wy *= 0.5; d.wz *= 0.5;
        if (Math.abs(d.vy) < 1.2) d.rest = true;
      }
    }
  }
}
