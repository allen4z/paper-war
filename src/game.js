// 玩法核心：经济、部队、战斗、英雄、科技、占领、胜负。
import * as THREE from 'three';
import {
  UNITS, UNIT_TYPES, TEAM, ECON, BASE, dmgMult, DMG_VS_BASE, WORLD, TEAM_INFO,
  HEROES, HERO_BATTLE_XP, HERO_GROW, beats, validDeck, DEFAULT_DECK, PAPER_LIFE, TECHS, SKILLS, DIFFICULTY, SNEAK, aiParamsForRank, STAR, STAR_MAX, EVO, evoStats, LUCK, heroCard, cardHero,
} from './config.js';
import { crumpleGeometry } from './art.js';
import { BattleEvents } from './events.js';

let nextId = 1;
const clamp = THREE.MathUtils.clamp;
// 一支阵营的英雄资料：蓝方 = 本地玩家；红方平时是 AI，联机时是对面那个真人
const newSide = () => ({ heroId: 'knight', def: HEROES.knight, up: {}, level: 1, battle: { xp: 0, level: 1 }, hero: null, spawned: false, deadT: 0, skills: {}, memo: {} });

/* ---------- 联机用的序列化小工具 ---------- */
const MP_HEROES = Object.keys(HEROES);
// 加入者改成“发给房主”的那些方法（联机结束后要删掉，恢复成类上的原方法）
const MP_GUEST_OVERRIDES = ['hit', 'damageBase', 'orderMove', 'orderAttack', 'orderGarrison', 'toggleSneak', 'spawnSquad', 'spawnHero', 'buyTech', 'castHero', 'reroll', 'fillHand', 'nextCard', 'canSummonHero'];
const MP_SKILLS = Object.keys(SKILLS);
const MP_NOOP = new Proxy({}, { get: () => () => {} });
const MP_MISSING = Symbol('missing');
const MP_FX_NAMES = ['spawnPart', 'burst', 'hitSpark', 'arrowPuff', 'death', 'boom', 'blobSplat', 'spawnInk', 'ball', 'splat', 'marker', 'ring', 'label', 'shake', 'decalOnce', 'eraser', 'stapler', 'slash', 'area', 'lane', 'heal', 'healSpark', 'rainDrop', 'spin', 'dart', 'cranes', 'foldPop'];
// 这些特效的第几个参数是阵营号（到了对面要反过来）
const MP_FX_TEAM = { death: 2, boom: 2, blobSplat: 2, spawnInk: 2, ball: 3 };
// 两边的队色互换（对面看自己才是蓝军）
const MP_COLORS = new Map();
for (const k of ['main', 'dark', 'light', 'ink', 'roof']) { MP_COLORS.set(TEAM_INFO[0][k].toLowerCase(), TEAM_INFO[1][k]); MP_COLORS.set(TEAM_INFO[1][k].toLowerCase(), TEAM_INFO[0][k]); }
const flipTeam = t => t === 0 ? 1 : t === 1 ? 0 : -1;
const r3 = v => Math.round(v * 1000) / 1000;
// 特效参数里能发的留下，发不了的（函数、场景对象）整条丢弃
function mpSerArg(a) {
  if (typeof a === 'number') return isFinite(a) ? r3(a) : null;
  if (typeof a === 'string' || typeof a === 'boolean' || a === null || a === undefined) return a === undefined ? null : a;
  if (Array.isArray(a)) return a.map(mpSerArg);
  if (a instanceof Unit) return { $u: a.id };
  if (a.isBase) return { $b: a.team };
  if (a.isVector3) return [r3(a.x), r3(a.y), r3(a.z)];
  if (typeof a === 'object') { const o = {}; for (const k of Object.keys(a)) { const v = a[k]; if (v === undefined || typeof v === 'function') continue; o[k] = mpSerArg(v); } return o; }
  return null;
}
function mpSerArgs(args) { const out = []; for (const a of args) { if (typeof a === 'function') return null; out.push(mpSerArg(a)); } return out; }
function mpDeserArg(a, g) {
  if (a && typeof a === 'object' && !Array.isArray(a)) {
    if (a.$u !== undefined) { const u = g.unitById.get(a.$u); return u || MP_MISSING; }
    if (a.$b !== undefined) return g.world.bases[flipTeam(a.$b)];
    const o = {}; for (const k of Object.keys(a)) { const v = mpDeserArg(a[k], g); if (v === MP_MISSING) return MP_MISSING; o[k] = v; } return o;
  }
  if (Array.isArray(a)) return a.map(v => mpDeserArg(v, g));
  return a;
}
function mpFlipColor(a) { return typeof a === 'string' ? (MP_COLORS.get(a.toLowerCase()) || a) : a; }
// 快照写入 / 读取（小端）
class MpWriter {
  constructor(cap) { this.buf = new ArrayBuffer(cap); this.dv = new DataView(this.buf); this.o = 0; }
  need(k) { if (this.o + k <= this.buf.byteLength) return; let cap = this.buf.byteLength * 2; while (cap < this.o + k) cap *= 2; const nb = new ArrayBuffer(cap); new Uint8Array(nb).set(new Uint8Array(this.buf, 0, this.o)); this.buf = nb; this.dv = new DataView(nb); }
  u8(v) { this.need(1); this.dv.setUint8(this.o, v); this.o++; }
  i8(v) { this.need(1); this.dv.setInt8(this.o, v); this.o++; }
  u16(v) { this.need(2); this.dv.setUint16(this.o, v, true); this.o += 2; }
  i16(v) { this.need(2); this.dv.setInt16(this.o, v, true); this.o += 2; }
  u32(v) { this.need(4); this.dv.setUint32(this.o, v, true); this.o += 4; }
  f32(v) { this.need(4); this.dv.setFloat32(this.o, v, true); this.o += 4; }
  json(obj) { const b = new TextEncoder().encode(JSON.stringify(obj)); this.u16(b.length); this.need(b.length); new Uint8Array(this.buf, this.o, b.length).set(b); this.o += b.length; }
  take() { return this.buf.slice(0, this.o); }
}
class MpReader {
  constructor(buf) { this.dv = new DataView(buf); this.o = 0; }
  u8() { return this.dv.getUint8(this.o++); }
  i8() { return this.dv.getInt8(this.o++); }
  u16() { const v = this.dv.getUint16(this.o, true); this.o += 2; return v; }
  i16() { const v = this.dv.getInt16(this.o, true); this.o += 2; return v; }
  u32() { const v = this.dv.getUint32(this.o, true); this.o += 4; return v; }
  f32() { const v = this.dv.getFloat32(this.o, true); this.o += 4; return v; }
  json() { const n = this.dv.getUint16(this.o, true); this.o += 2; const t = new TextDecoder().decode(new Uint8Array(this.dv.buffer, this.o, n)); this.o += n; return JSON.parse(t); }
}
const UP = new THREE.Vector3(0, 1, 0);
const toArray = v => (Array.isArray(v) ? v : [v]);
// 兵种数值；英雄按 heroId 取（没给就是铅笔骑士）
const stat = (type, heroId) => UNITS[type] || HEROES[heroId || 'knight'];

function distToSeg(px, pz, x0, z0, x1, z1) {
  const dx = x1 - x0, dz = z1 - z0;
  const l2 = dx * dx + dz * dz;
  const t = l2 ? clamp(((px - x0) * dx + (pz - z0) * dz) / l2, 0, 1) : 0;
  return Math.hypot(px - (x0 + dx * t), pz - (z0 + dz * t));
}

/* ---------------- 投射物：铅笔箭、纸团炮弹、墨水弹 ---------------- */
// 铅笔箭：笔杆 + 笔尖 + 橡皮头合并成一个网格（顶点色），一支箭只占 1 次 draw call
function makeArrowGeometry() {
  const pos = [], nor = [], col = [];
  const add = (geo, color, dy) => {
    const g = geo.index ? geo.toNonIndexed() : geo;
    g.translate(0, dy, 0);
    const p = g.attributes.position.array, n = g.attributes.normal.array, c = new THREE.Color(color);
    for (let i = 0; i < p.length; i += 3) {
      pos.push(p[i], p[i + 1], p[i + 2]);
      nor.push(n[i], n[i + 1], n[i + 2]);
      col.push(c.r, c.g, c.b);
    }
  };
  add(new THREE.CylinderGeometry(0.03, 0.03, 0.5, 5), '#f0c24a', 0);
  add(new THREE.ConeGeometry(0.055, 0.13, 5), '#2b2d33', 0.3);
  add(new THREE.CylinderGeometry(0.035, 0.035, 0.07, 5), '#f08a9b', -0.28);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return geo;
}
const ARROW_GEO = makeArrowGeometry();
const SHELL_GEO = crumpleGeometry(0.2, 0, 5);
const BLOB_GEO = new THREE.SphereGeometry(0.15, 8, 6);
// 纸飞机（折纸师的普攻）：机头朝 +Y，两片机翼 + 中间一道折痕
function makePlaneGeometry() {
  const v = [0, 0.34, 0, -0.2, -0.26, 0.05, 0, -0.2, 0, 0, 0.34, 0, 0, -0.2, 0, 0.2, -0.26, 0.05, 0, 0.34, 0, 0, -0.2, 0, 0, -0.24, -0.12];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  geo.computeVertexNormals();
  return geo;
}
const PLANE_GEO = makePlaneGeometry();
const M = {
  arrow: new THREE.MeshLambertMaterial({ vertexColors: true }),
  dark: new THREE.MeshLambertMaterial({ color: '#2b2d33' }),
  shell: new THREE.MeshLambertMaterial({ color: '#f6f3ea', flatShading: true }),
  blob: [0, 1].map(t => new THREE.MeshLambertMaterial({ color: TEAM_INFO[t].ink })),
  plane: new THREE.MeshLambertMaterial({ color: '#fffdf2', side: THREE.DoubleSide, flatShading: true }),
};

class Projectiles {
  constructor(scene) {
    this.scene = scene;
    this.free = { arrow: [], shell: [], blob: [], plane: [] };
  }
  make(kind, team) {
    let mesh;
    if (kind === 'arrow') {
      mesh = new THREE.Mesh(ARROW_GEO, M.arrow);
    } else if (kind === 'plane') {
      mesh = new THREE.Mesh(PLANE_GEO, M.plane);
    } else {
      mesh = new THREE.Mesh(kind === 'shell' ? SHELL_GEO : BLOB_GEO, kind === 'shell' ? M.shell : M.blob[team]);
      mesh.castShadow = true;
    }
    mesh.visible = false;
    this.scene.add(mesh);
    return mesh;
  }
  acquire(kind, team) {
    const m = this.free[kind].pop() || this.make(kind, team);
    if (kind === 'blob') m.material = M.blob[team];
    m.visible = true;
    m.rotation.set(0, 0, 0);
    m.scale.set(1, 1, 1);
    return m;
  }
  release(kind, m) {
    m.visible = false;
    this.free[kind].push(m);
  }
}

export class Unit {
  constructor(game, team, type, x, z, squad, heroId = null, id = 0) {
    const T = stat(type, heroId);
    this.game = game;
    this.id = 0; // 下面马上赋值
    this.isBase = false;
    this.team = team;
    this.type = type;
    this.T = T; // 这一刻的数值表（兵种 / 英雄）
    this.isHero = type === 'hero';
    this.heroId = heroId;
    this.squad = squad;
    this.x = x;
    this.z = z;
    this.radius = T.radius;
    this.acquire = T.acquire;
    this.maxHp = game.maxHpFor(team, type, heroId);
    this.hp = this.maxHp;
    this.alive = true;
    this.target = null;
    this.lastTg = null;
    this.atkCd = 0.3 + Math.random() * 0.5;
    this.atkAnim = -1;
    this.pendingHit = false;
    this.retarget = Math.random() * 0.4;
    // 英雄技能带来的状态：护盾 / 攻速加成 / 加速
    this.shield = 0;
    this.shieldT = 0;
    this.rageT = 0;
    this.hasteT = 0;
    this.markT = 0; // 被荧光笔划过：受到的伤害更高
    // 队形：ox/oz 是相对小队锚点的固定偏移，只在下令时分配一次
    this.ox = 0;
    this.oz = 0;
    this.slot = { x, z };
    this.slotValid = false;
    this.wp = 0;
    this.giveUp = false;
    this.engX = x;
    this.engZ = z;
    this.leashR = T.acquire + 1.5; // 目标跑出这个范围就放弃追击
    this.lastHit = -99;
    this.charged = false;
    this.dirX = 0;
    this.dirZ = team === 0 ? -1 : 1;
    this.move = 0;
    this.speedNow = 0;
    this.vx = 0;
    this.vz = 0;
    this.face = 1;
    this.sx = 0;
    this.sz = 0;
    this.stuckTimer = 0;
    this.stuck = 0;
    this.lastX = x;
    this.lastZ = z;
    this.sideT = 0;
    this.sideDir = 1;
    this.stun = 0;
    this.runDist = 0;
    this.hitN = 0; // 普攻计数（圆规游侠每第 3 下暴击）
    this.dash = null;
    // 纸片木偶：英雄用「hero_名字」区分造型
    this.vis = game.pool.acquire(type === 'hero' ? 'hero_' + heroId : type, team);
    this.vis.reset(x, z);
    this.id = id || nextId++; // 联机的加入者用房主那边的单位编号
  }
}

export class Squad {
  constructor(team, type, id = 0) {
    this.id = id || nextId++; // 联机的加入者用房主那边的小队编号
    this.team = team;
    this.type = type;
    this.units = [];
    this.dest = { x: 0, z: 0 }; // 队形锚点
    this.dirX = 0;
    this.dirZ = -1;
    this.order = 'idle';
    this.focus = null;
    this.focusSquad = null;
    this.flow = null;
    this.path = null;
    this.settled = true;
    this.holding = true;
    this.arrived = true; // 到达目的地并站稳；只在下达新命令时清除
    this.trackT = 0;
    this.pathT = 0;
    this.role = 'idle';
    this.aiTarget = null;
    this.queueTarget = null;
    this.march = false; // 玩家下了“走开”的命令：到地方之前不接战、不还手（见 orderMove）
    this.star = 1; // 星级：同兵种的卡合成上来就升星、进化（见 config 的 EVO）
    this.sneak = false; // 潜行开关（玩家按 T / 敌军偷袭时打开）
    this.exposeT = 0; // 暴露倒计时：出手或挨打后这段时间里谁都能打它；归零后重新隐匿
    this.ambushUntil = -1; // 偷袭窗口的截止时刻：第一击之后的 0.45 秒内，同队跟上的几击也算偷袭
  }
  get strength() {
    const T = this.units[0] && this.units[0].T;
    return T ? this.units.length * T.strength / T.count : 0;
  }
  centroid() {
    let x = 0, z = 0;
    for (const u of this.units) { x += u.x; z += u.z; }
    const n = this.units.length || 1;
    return { x: x / n, z: z / n };
  }
}

export class Game {
  // ctx: { scene, nav, world, fx, sound, pool, layers, view, on }
  constructor(ctx) {
    Object.assign(this, ctx);
    this.units = [];
    this.squads = [];
    this.projectiles = [];
    this.selected = new Set();
    this.state = 'idle';
    this.view = { rightX: 1, rightZ: 0 };
    this.time = 0;
    this.proj = new Projectiles(ctx.scene);
    this.events = new BattleEvents(this, ctx.scene, ctx.fx, ctx.sound);
    this.pending = [];
    this.grid = new Map();
    this.side = [newSide(), newSide()];
    this.reset();
  }

  emit(name, data) { if (this.on) this.on(name, data); }

  // 旧字段名都保留：hero / heroDef / skills … 是蓝方的，aiHero / aiHeroDef / aiSkills … 是红方的
  get hero() { return this.side[0].hero; } set hero(v) { this.side[0].hero = v; }
  get aiHero() { return this.side[1].hero; } set aiHero(v) { this.side[1].hero = v; }
  get heroDef() { return this.side[0].def; } set heroDef(v) { this.side[0].def = v; }
  get aiHeroDef() { return this.side[1].def; } set aiHeroDef(v) { this.side[1].def = v; }
  get heroId() { return this.side[0].heroId; } set heroId(v) { this.side[0].heroId = v; this.side[0].def = HEROES[v]; }
  get aiHeroId() { return this.side[1].heroId; } set aiHeroId(v) { this.side[1].heroId = v; this.side[1].def = HEROES[v]; }
  get heroUp() { return this.side[0].up; } set heroUp(v) { this.side[0].up = v || {}; }
  get heroLevel() { return this.side[0].level; } set heroLevel(v) { this.side[0].level = v; }
  get heroBattle() { return this.side[0].battle; } set heroBattle(v) { this.side[0].battle = v; }
  get skills() { return this.side[0].skills; } set skills(v) { this.side[0].skills = v; }
  get aiSkills() { return this.side[1].skills; } set aiSkills(v) { this.side[1].skills = v; }
  get heroSpawned() { return this.side[0].spawned; } set heroSpawned(v) { this.side[0].spawned = v; }
  get aiHeroSpawned() { return this.side[1].spawned; } set aiHeroSpawned(v) { this.side[1].spawned = v; }
  get heroDeadT() { return this.side[0].deadT; } set heroDeadT(v) { this.side[0].deadT = v; }
  get aiHeroDeadT() { return this.side[1].deadT; } set aiHeroDeadT(v) { this.side[1].deadT = v; }

  reset(opts = {}) {
    for (const u of this.units) if (u.vis) this.pool.release(u.vis);
    this.units.length = 0;
    this.squads.length = 0;
    this.selected.clear();
    for (const p of this.projectiles) this.proj.release(p.kind, p.mesh);
    this.projectiles.length = 0;
    this.fx.clear();
    // 联机：mp = { role: 'host' | 'guest', foe: { id, up, level } }。房主跑整局模拟，加入者只镜像战场
    this.side = [newSide(), newSide()];
    this.mp = opts.mp || null;
    this.mirror = !!this.mp && this.mp.role === 'guest';
    this.aiParams = opts.aiParams || aiParamsForRank(0, DIFFICULTY.normal);
    // 出战卡组：[蓝方, 红方]，各自这一局能出哪几种兵。null = 不限（数值模拟、调试时）
    // 联机时对面的卡组是网络上发来的：不合规就按基础卡组算
    this.decks = [opts.deck || null, opts.mp && opts.mp.foe && opts.mp.role ? (validDeck(opts.mp.foe.deck) ? opts.mp.foe.deck : opts.mp.foe.deck === undefined ? null : DEFAULT_DECK) : opts.aiDeck || null];
    this.world.reset({ towers: opts.mp ? opts.mp.towers : null, map: (opts.mp && opts.mp.map) || opts.map });
    this.events.clear();
    this.time = 0;
    this.state = 'playing';
    this.ink = [ECON.startInk, ECON.startInk];
    this.income = [ECON.baseIncome, ECON.baseIncome];
    this.cooldown = [{}, {}];
    for (const t of UNIT_TYPES) { this.cooldown[0][t] = 0; this.cooldown[1][t] = 0; }
    this.stats = [{ kills: 0, losses: 0, spent: 0 }, { kills: 0, losses: 0, spent: 0 }];
    this.tech = [{ atk: 0, hp: 0, spd: 0 }, { atk: 0, hp: 0, spd: 0 }];
    // 技能冷却：双方各一份，按技能名索引（哪个英雄在场就用哪几个）
    const mkCd = () => { const o = {}; for (const k of Object.keys(SKILLS)) o[k] = { cd: 0 }; return o; };
    this.skills = mkCd(); // 玩家英雄
    this.aiSkills = mkCd(); // 敌方英雄
    this.heroBattle = { xp: 0, level: 1 };
    this.heroUp = opts.heroUp || {}; // 玩家这位英雄的天赋
    this.auraFxT = 0;
    this.heroLevel = opts.heroLevel || 1; // 局外英雄等级，所有英雄共用
    this._fc = null; // 流场缓存：上一局算过的路可能穿过已经“塌掉”的城墙
    this.heroId = HEROES[opts.heroId] ? opts.heroId : 'knight';
    // 这一局带的英雄（0～2 位）和各自的天赋。不给就是老规矩：只有 heroId 那一位，随时能召唤（数值模拟、联机）
    // 两边各一份：[蓝方, 红方]。红方只有联机时（对面是真人）才带英雄卡，打电脑时电脑的英雄还是指挥官自己召
    const heroList = l => (Array.isArray(l) ? l.filter(id => HEROES[id]).slice(0, LUCK.heroes) : null);
    const ff = this.mp && this.mp.foe ? this.mp.foe : {};
    this.heroDecks = [heroList(opts.heroes), heroList(ff.heroes)];
    this.heroUpsBy = [opts.heroUps || {}, ff.ups || {}];
    this.heroDeck = this.heroDecks[0];
    if (this.heroDeck && this.heroDeck.length) { this.heroId = this.heroDeck[0]; this.heroUp = this.heroUpsBy[0][this.heroId] || {}; }
    this.side[0].memo = {}; this.side[1].memo = {};
    // 红方的英雄：平时由指挥官挑选，等级跟着玩家走、没有天赋；联机时是对面那个真人，用自己的英雄、天赋和等级
    if (this.mp) {
      const f = this.mp.foe || {};
      this.aiHeroId = HEROES[f.id] ? f.id : 'knight';
      this.side[1].up = f.up || {};
      if (this.heroDecks[1] && this.heroDecks[1].length) { this.aiHeroId = this.heroDecks[1][0]; this.side[1].up = this.heroUpsBy[1][this.aiHeroId] || {}; }
      this.side[1].level = f.level || 1;
    } else {
      this.aiHeroId = HEROES[opts.aiHeroId] ? opts.aiHeroId : 'knight';
      this.side[1].level = this.aiParams.heroLevel || 0;
    }
    this.zones = []; // 英雄技能留下的区域：墨雨 / 胶带 / 荧光跑道 / 满页荧光
    this.buffRanged = 0;
    this.pending.length = 0;
    this.needClean = false;
    this.squadDirty = false;
    this.firstSpawn = false;
    this.firstOrder = false;
    this.lastBaseHitToast = -99;
    this.lastBaseHitT = [-99, -99];
    this.suddenDeath = false;
    this.rush = false;
    // 手牌：带了卡组才有（数值模拟里不带卡组就是随便出）。玩家的英雄卡也洗在里面
    this.hands = [0, 1].map(t => {
      if (!this.decks[t]) return null;
      const queue = this.decks[t].slice().concat(this.heroDecks[t] ? this.heroDecks[t].map(heroCard) : []).sort(() => Math.random() - 0.5);
      return { hand: [], queue, gold: new Set() };
    });
    for (const t of [0, 1]) this.fillHand(t);
  }

  /* ---------- 手牌 ---------- */
  // 这张卡现在能不能抽上来：英雄卡要等场上没有英雄、这位不在复活、手里也没有别的英雄卡
  drawable(team, card) {
    const id = cardHero(card);
    if (!id) return true;
    const S = this.side[team], H = this.hands[team];
    if ((S.hero && S.hero.alive) || H.hand.some(cardHero)) return false;
    const m = id === S.heroId ? S : S.memo[id];
    return !m || !m.spawned || m.deadT <= 0;
  }
  fillHand(team) {
    const H = this.hands[team];
    if (!H) return;
    while (H.hand.length < LUCK.hand) {
      const i = H.queue.findIndex(c => this.drawable(team, c));
      if (i < 0) break;
      const card = H.queue.splice(i, 1)[0];
      H.hand.push(card);
      // 金卡：打出来直接二星。法术、英雄没有
      if (!cardHero(card) && !UNITS[card].spell && Math.random() < LUCK.gold) H.gold.add(card);
    }
  }
  inHand(team, card) { const H = this.hands && this.hands[team]; return !H || H.hand.includes(card); }
  nextCard(team) { const H = this.hands[team]; return H ? H.queue.find(c => this.drawable(team, c)) || null : null; }
  // 打出一张卡：回到牌堆最底下，再补一张。返回它是不是金卡
  played(team, card) {
    const H = this.hands && this.hands[team];
    if (!H) return false;
    const i = H.hand.indexOf(card);
    if (i < 0) return false;
    H.hand.splice(i, 1);
    H.queue.push(card);
    const gold = H.gold.delete(card);
    this.fillHand(team);
    return gold;
  }
  // 转运：花墨水把手牌全部换掉重抽
  reroll(team) {
    const H = this.hands && this.hands[team];
    if (!H || this.state !== 'playing' || this.ink[team] < LUCK.reroll) return false;
    this.ink[team] -= LUCK.reroll;
    this.stats[team].spent += LUCK.reroll;
    H.queue.push(...H.hand);
    H.hand.length = 0;
    H.gold.clear();
    H.queue.sort(() => Math.random() - 0.5);
    this.fillHand(team);
    return true;
  }

  // 换一位英雄上场（一局带了两位的时候）：各自的「召唤过没有 / 还要复活多久」分开记
  useHero(team, id) {
    const S = this.side[team];
    if (!id || id === S.heroId || !HEROES[id]) return;
    S.memo[S.heroId] = { spawned: S.spawned, deadT: S.deadT };
    const m = S.memo[id] || { spawned: false, deadT: 0 };
    S.heroId = id; S.def = HEROES[id]; S.spawned = m.spawned; S.deadT = m.deadT;
    if (this.heroDecks[team]) S.up = this.heroUpsBy[team][id] || {};
    this.emit('heroSwap');
  }

  /* ---------- 数值 ---------- */
  isAlive(t) { return !!t && t.alive; }
  edgeDist(a, b) { return Math.hypot(b.x - a.x, b.z - a.z) - b.radius; }
  squadCount(team) { let n = 0; for (const s of this.squads) if (s.team === team) n++; return n; }
  // 一支小队的数值表（英雄小队看场上那个人）
  squadT(s) { return s.units[0] ? s.units[0].T : stat(s.type); }

  // 这个阵营的英雄是不是按“真人”的规则算（有天赋、局外等级、战斗升级）：蓝方永远是；联机时红方也是
  humanHero(team) { return team === TEAM.PLAYER || !!this.mp; }
  maxHpFor(team, type, heroId) {
    if (type !== 'hero') return UNITS[type].hp * this.techHp(team);
    const S = this.side[team], H = HEROES[heroId || S.heroId];
    if (this.humanHero(team)) return H.hp * (1 + 0.12 * (S.up.hp || 0)) * this.heroMult(team) * this.techHp(team);
    return H.hp * (1 + HERO_GROW.foeHp * (S.level || 0)) * (1 + HERO_GROW.battle * (S.battle.level - 1)) * this.techHp(team);
  }
  techAtk(team) { return 1 + 0.15 * this.tech[team].atk; }
  techHp(team) { return 1 + 0.15 * this.tech[team].hp; }
  techSpd(team) { return 1 + 0.12 * this.tech[team].spd; }
  // 局外每级 +4%，战斗里每升一级再 +6%（见 HERO_GROW）
  heroMult(team = TEAM.PLAYER) {
    const S = this.side[team];
    return (1 + HERO_GROW.level * (S.level - 1)) * (1 + HERO_GROW.battle * (S.battle.level - 1));
  }

  // 一次攻击的基础伤害（不含克制）
  dmgOf(u) {
    const T = u.T;
    let d = T.dmg * this.techAtk(u.team);
    if (u.isHero) d *= this.humanHero(u.team) ? (1 + 0.1 * (this.side[u.team].up.atk || 0)) * this.heroMult(u.team) : (1 + HERO_GROW.foeDmg * (this.side[u.team].level || 0)) * (1 + HERO_GROW.battle * (this.side[u.team].battle.level - 1));
    else if (T.projectile === 'arrow' && u.team === TEAM.PLAYER && this.buffRanged > 0) d *= 1.3;
    // 守方优势：在自己城堡附近作战伤害更高
    const hb = this.world.bases[u.team];
    if (hb.alive && Math.hypot(u.x - hb.x, u.z - hb.z) < ECON.homeR) d *= ECON.homeBonus;
    return d;
  }

  // 攻击间隔：英雄的「鼓舞」光环让周围友军打得更快；折尺跃之后自己打得更快
  atkIntervalOf(u) {
    let v = u.T.atkInterval;
    // 光环都看本方阵营的英雄（联机时红方英雄的光环只帮红方）
    const S = this.side[u.team], h = S.hero, aura = S.up.aura || 0;
    if (aura && h && h.alive && h.heroId === 'knight' && u !== h && Math.hypot(h.x - u.x, h.z - u.z) < 5) v /= 1 + 0.06 * aura;
    if (u.rageT > 0) v /= 1.6;
    // 荧光军医的「激励」：她活着的时候，身边的友军打得更快
    if (h && h.alive && h.heroId === 'marker' && u !== h && Math.hypot(h.x - u.x, h.z - u.z) < 4.5) v /= 1.1;
    return v;
  }

  // 攻击距离：鹰眼天赋给直尺射手加射程；远程单位站在纸山上，射程 +15%（爬山的回报）
  rangeOf(u) {
    let r = u.T.range + (u.isHero && u.heroId === 'ruler' ? 0.5 * (this.side[u.team].up.eagle || 0) : 0);
    if (r >= 2.5 && !u.T.fly && this.nav.roughAt(u.x, u.z) === 1) r *= 1.15;
    return r;
  }

  /* ---------- 查询 ---------- */
  deployZones(team) {
    const b = this.world.bases[team];
    const list = [{ x: b.x, z: b.z, r: WORLD.deployRadius }];
    for (const p of this.world.pots) if (p.owner === team) list.push({ x: p.x, z: p.z, r: WORLD.potDeployRadius });
    return list;
  }

  inField(x, z, pad = 0.6) { return Math.abs(x) <= WORLD.playW / 2 - pad && Math.abs(z) <= WORLD.playH / 2 - pad; }

  // type：法术可以点在战场上任何地方；其它的只能画在自己的部署圈里
  canDeploy(team, x, z, type = null) {
    if (this.state !== 'playing' || !this.inField(x, z)) return false;
    if (type && UNITS[type] && UNITS[type].spell) return true;
    if (type && this.mergeTarget(team, type, x, z)) return true; // 合成：拖到同兵种的队伍身上，在哪都行
    if (this.nav.blockedAt(x, z, team)) return false;
    for (const zn of this.deployZones(team)) if (Math.hypot(x - zn.x, z - zn.z) <= zn.r) return true;
    return false;
  }

  // 部队数量上限：占了几个名额 / 一共几个名额（0 = 不限）
  squadUsed(team) {
    let n = 0;
    for (const s of this.squads) {
      const u = s.units[0];
      if (s.team === team && u && !u.isHero && !u.T.building && u.life === undefined) n++;
    }
    return n;
  }
  squadCap(team) {
    if (!ECON.capBase) return 0;
    let pots = 0;
    for (const p of this.world.pots) if (p.owner === team) pots++;
    return ECON.capBase + ECON.capPerPot * pots;
  }
  atCap(team) { const c = this.squadCap(team); return c > 0 && this.squadUsed(team) >= c; }

  inDeck(team, type) { return !this.decks[team] || this.decks[team].includes(type); }

  canBuy(team, type) {
    if (!UNITS[type].spell && !UNITS[type].building && this.atCap(team)) return false; // 部队满了：只能放法术、修建筑
    return this.state === 'playing' && this.inDeck(team, type) && this.inHand(team, type) && this.cooldown[team][type] <= 0 && this.ink[team] >= UNITS[type].cost;
  }

  /* ---------- 科技 ---------- */
  buyTech(team, key) {
    const lv = this.tech[team][key];
    if (this.state !== 'playing' || lv >= TECHS[key].costs.length) return false;
    const cost = TECHS[key].costs[lv];
    if (this.ink[team] < cost) return false;
    this.ink[team] -= cost;
    this.stats[team].spent += cost;
    this.tech[team][key]++;
    if (key === 'hp') {
      for (const u of this.units) {
        if (!u.alive || u.team !== team) continue;
        const add = u.maxHp * 0.15;
        u.maxHp += add;
        u.hp += add;
      }
    }
    return true;
  }

  // 指挥官给敌方选一位英雄（英雄名册 + 对应的数值表要一起换）
  pickAiHero(id) {
    if (!HEROES[id]) return;
    this.aiHeroId = id;
    this.aiHeroDef = HEROES[id];
  }

  /* ---------- 城堡：外壳与驻军 ---------- */
  // 城里的驻军：在自己城堡的院子里，而且外壳还没破 —— 外面的敌人打不到（远程兵可以往外射）
  garrisoned(u) {
    const b = this.world.bases[u.team];
    return !u.T.fly && b.shellAlive && b.inside(u.x, u.z); // 天上飞的不算进了城
  }

  /* ---------- 潜行 / 偷袭 ---------- */
  // 潜行中（开着潜行、又没暴露）：敌人要贴得很近才发现得了，箭塔看不见，敌军指挥部也不会回防
  sneaking(u) {
    const s = u.squad;
    return !!(s && s.sneak && s.exposeT <= 0);
  }

  // 对手潜行的部队在玩家这边根本不画出来；自己的兵或城堡贴近了（比发现距离稍远一点）才显形
  hiddenFromPlayer(u) {
    if (u.team === TEAM.PLAYER || !this.sneaking(u)) return false;
    const b = this.world.bases[TEAM.PLAYER];
    if (b.alive && Math.hypot(b.x - u.x, b.z - u.z) < b.radius + SNEAK.reveal + 1.3) return false;
    for (const o of this.units) if (o.alive && o.team === TEAM.PLAYER && this.edgeDist(o, u) < SNEAK.reveal + 1.3) return false;
    return true;
  }

  // 潜行小队此刻打出的一击算不算偷袭（伤害翻倍）：还在隐匿中，或者处在第一击之后的偷袭窗口里
  surprise(from) {
    const s = from && from.squad;
    return !!(s && s.sneak && (s.exposeT <= 0 || s.ambushUntil > this.time));
  }

  // 让一支开了潜行的小队暴露出来
  expose(s) {
    if (!s || !s.sneak) return;
    if (s.exposeT <= 0) {
      const c = s.centroid();
      this.fx.label('暴露', c.x, 2.6, c.z, '#8a5a2b');
    }
    s.exposeT = SNEAK.expose;
  }

  // 开 / 关潜行。选中的小队里只要有一队没开就全部打开；都开着就全部关掉
  toggleSneak(squads) {
    if (this.state !== 'playing') return false;
    const list = toArray(squads).filter(s => s.units.length);
    if (!list.length) return false;
    const on = list.some(s => !s.sneak);
    for (const s of list) s.sneak = on;
    for (const s of list.slice(0, 6)) {
      const c = s.centroid();
      this.fx.ring(c.x, c.z, 1.5, on ? '#8a93a3' : '#ffffff', 0.5);
    }
    this.emit('toast', {
      text: on ? '潜行：移动变慢，敌人贴得很近才发现，箭塔也看不见。第一击伤害翻倍，出手后暴露 6 秒，脱离战斗后自动重新隐匿' : '取消潜行',
      kind: on ? 'me' : '',
    });
    this.emit('select'); // 右下角的选中面板跟着显示「潜行」标签
    return on;
  }

  // 对城堡造成伤害：先扣外壳，外壳破了才扣本体
  damageBase(b, amount, silent = false) {
    if (!b.alive || !(amount > 0)) return;
    if (b.shellAlive) {
      b.shell -= amount;
      if (!silent) b.onHit();
      if (b.shell <= 0) this.breakShell(b);
    } else b.hp -= amount;
    this.syncBaseHp(b);
    if (b.hp <= 0 && !this.noEnd) this.endGame(1 - b.team);
    else if (!silent && (b.team === TEAM.PLAYER || this.mp)) {
      // 两边各记各的冷却；联机时红方城堡挨打也要提醒对面那个真人
      if (this.time - this.lastBaseHitT[b.team] > 18) {
        this.lastBaseHitT[b.team] = this.time;
        this.lastBaseHitToast = this.time;
        this.say(b.team, '我方城堡正在被攻击！', '我方城堡正在被攻击！', 'warn', false, 'alert');
      }
    }
  }

  syncBaseHp(b) {
    const total = b.maxShell + b.maxHp;
    b.setHp((Math.max(0, b.shell) + Math.max(0, b.hp)) / total, b.shellAlive ? Math.max(0, b.shell) / total : 0);
  }

  // 外壳被打破：城墙、角楼、箭塔一起塌；院子里的驻军暴露；谁都能从缺口进去
  breakShell(b) {
    b.shell = 0;
    b.breakShell();
    this.nav.openCastle(b.team);
    this._fc = null;
    // 墙没了，大家重新算路；城里进驻的部队已经不是“打不到的守军”了，改回普通部队
    for (const s of this.squads) {
      if (!s.units.length) continue;
      if (s.team === b.team && s.role === 'garrison') s.role = 'defend';
      const c = s.centroid();
      this.setAnchor(s, c, s.dest.x, s.dest.z);
    }
    for (let i = 0; i < 10; i++) {
      const a = i / 10 * Math.PI * 2;
      this.fx.burst(b.x + Math.cos(a) * 3.4, 1.2, b.z + Math.sin(a) * 3.4, { count: 9, colors: ['#e7dcc3', '#d8ccb0', '#ffffff', '#b9a98a'], speed: 4, up: 5, size: 0.2, life: 1.3, spread: 0.6 });
    }
    this.fx.shake(0.3);
    this.sound.play('boom', 0.9);
    this.say(b.team, '我方城堡的外壳被打破了！箭塔没了，城里的驻军暴露了', '敌方城堡的外壳被打破！箭塔没了，冲进去！', 'me', true);
  }

  // 进驻城堡：从城门走进院子，一人一格站好。外壳没破时城里的部队打不到，远程兵可以往外射
  orderGarrison(squads, base = null) {
    if (!base) { const s0 = toArray(squads)[0]; base = s0 ? this.world.bases[s0.team] : null; } // 没说哪座城：进自己的
    if (this.state !== 'playing' || !base || !base.alive) return;
    const nav = this.nav, T = base.team;
    // 已经站在院子里的单位占掉的格子不再分配
    const used = new Set();
    for (const u of this.units) if (u.alive && u.team === T && base.inside(u.x, u.z)) used.add(nav.index(u.x, u.z));
    for (const s of toArray(squads)) {
      if (!s.units.length || this.squadT(s).building || this.squadT(s).fly) continue;
      const c = s.centroid();
      // 停在院子里离这队人进城方向最近的地方；先到的队占了位置，后来的自然往两边扩散
      const a0 = Math.atan2(c.z - base.z, c.x - base.x);
      const want = { x: base.x + Math.cos(a0) * 2.0, z: base.z + Math.sin(a0) * 2.0 };
      // 一人一个位置，彼此留出站得下的间距（已经进城的人占掉的位置不再分配）
      const minD = Math.max(0.7, this.squadT(s).radius * 2 + 0.1);
      const taken = [...used].map(i => ({ x: nav.centerX(i % nav.cols), z: nav.centerZ((i - i % nav.cols) / nav.cols) }));
      const cells = nav.yardSlots(T, want.x, want.z, s.units.length, used, minD, taken);
      let dest = want;
      if (cells && cells.length) {
        let mx = 0, mz = 0;
        for (const k of cells) { mx += k.x; mz += k.z; }
        dest = { x: mx / cells.length, z: mz / cells.length };
      } else {
        // 院子已经站满了：像普通移动一样，走到最近能站的地方
        const p = nav.nearestFree(want.x, want.z, 8, undefined, undefined, T);
        if (p) dest = p;
      }
      const dx = dest.x - c.x, dz = dest.z - c.z, d = Math.hypot(dx, dz) || 1;
      s.order = 'move';
      s.focus = null;
      s.focusSquad = null;
      s.settled = false;
      s.role = 'garrison';
      s.aiTarget = null;
      s.queueTarget = null;
      s.march = true; // 进城是撤退：路上不接战
      for (const u of s.units) { u.target = null; u.lastTg = null; }
      this.setAnchor(s, c, dest.x, dest.z, dx / d, dz / d);
      this.assignFormation(s);
      if (!cells) continue;
      s.units.forEach((u, i) => {
        const k = cells[i];
        if (!k) return;
        used.add(k.i);
        u.ox = k.x - dest.x;
        u.oz = k.z - dest.z;
        u.slot.x = k.x;
        u.slot.z = k.z;
        u.slotValid = true;
      });
    }
  }

  /* ---------- 选择 ---------- */
  select(list, add = false) {
    if (this.noSelect) { if (this.selected.size) { this.selected.clear(); this.emit('select'); } return; } // 分路自动打：不用选兵
    if (!add) this.selected.clear();
    for (const s of list) if (s.team === TEAM.PLAYER && s.units.length) this.selected.add(s);
    this.emit('select');
  }
  deselect() { this.selected.clear(); this.emit('select'); }

  /* ---------- 队形与路径 ---------- */
  // 队形偏移只在下令时分配一次：之后不管打得多乱、死了几个人，每个人要回的位置都不变
  assignFormation(s) {
    const n = s.units.length;
    if (!n) return;
    const sp = this.squadT(s).spacing;
    const cols = n <= 1 ? 1 : n <= 2 ? 2 : n <= 6 ? 3 : 4;
    const rows = Math.ceil(n / cols);
    const fx = s.dirX, fz = s.dirZ, rx = -fz, rz = fx;
    const c = s.centroid();
    // 已经站在前面的继续站前面，避免队形互换时互相穿插
    const sorted = s.units.slice().sort((a, b) => {
      const fa = (a.x - c.x) * fx + (a.z - c.z) * fz, fb = (b.x - c.x) * fx + (b.z - c.z) * fz;
      if (Math.abs(fa - fb) > 0.6) return fb - fa;
      return ((a.x - c.x) * rx + (a.z - c.z) * rz) - ((b.x - c.x) * rx + (b.z - c.z) * rz);
    });
    sorted.forEach((u, i) => {
      const row = Math.floor(i / cols), col = i % cols;
      const inRow = Math.min(cols, n - row * cols);
      const ox = (col - (inRow - 1) / 2) * sp, oz = ((rows - 1) / 2 - row) * sp;
      u.ox = rx * ox + fx * oz;
      u.oz = rz * ox + fz * oz;
      u.slotValid = false;
      u.wp = 0;
    });
  }

  slotOf(u) {
    if (!u.slotValid) {
      const s = u.squad;
      let sx = s.dest.x + u.ox, sz = s.dest.z + u.oz;
      if (!u.T.fly && this.nav.blockedAt(sx, sz, s.team)) {
        const j = (u.id * 0.37) % 1 - 0.5;
        const nf = this.nav.nearestFree(sx + j * 0.9, sz + (0.5 - Math.abs(j)) * 0.6, 8, undefined, undefined, s.team);
        if (nf) { sx = nf.x; sz = nf.z; }
      }
      u.slot.x = sx;
      u.slot.z = sz;
      u.slotValid = true;
    }
    return u.slot;
  }

  // 流场只和终点有关：同一个终点只算一次（一次给很多小队下令时不会重复计算）
  flowFor(x, z, team = -1) {
    // 流场按阵营分开算：别家的城门对本队是关着的，同一点的流场不一样
    const key = team + '|' + Math.round(x * 2) * 100000 + Math.round(z * 2);
    const c = this._fc || (this._fc = { key: null, flow: null });
    if (c.key !== key) { c.key = key; c.flow = this.nav.computeFlow(x, z, team); }
    return c.flow;
  }

  setAnchor(s, from, x, z, dx, dz) {
    s.dest = { x, z };
    s.arrived = false;
    if (dx !== undefined) { s.dirX = dx; s.dirZ = dz; }
    const far = !this.squadT(s).fly && (Math.hypot(x - from.x, z - from.z) > 2.5 || !this.nav.lineClear(from.x, from.z, x, z, 0, s.team));
    if (far) {
      s.flow = this.flowFor(x, z, s.team);
      s.path = this.nav.extractPath(from.x, from.z, x, z, s.flow, s.team);
    } else { s.flow = null; s.path = null; }
    for (const u of s.units) { u.slotValid = false; u.wp = 0; u.giveUp = false; u.stuck = 0; }
  }

  orderMove(squads, x, z, keepRole = false) {
    if (this.state !== 'playing') return;
    squads = toArray(squads).filter(s => !this.squadT(s).building); // 建筑不会动
    // 点到战场边框外面（纸的边缘、桌面）时，先把目标沿直线拉回边框内最近的位置，
    // 左右方向不会变。
    const cl = this.nav.clamp(x, z);
    const outside = Math.hypot(cl.x - x, cl.z - z) > 0.5;
    let cf = null;
    for (const s of toArray(squads)) {
      if (!s.units.length) continue;
      const c = s.centroid();
      // 目标落在障碍物里（城堡、纸山、墨水瓶）时，停在离点击处最近、又靠近小队这一侧的空位
      cf = this.squadT(s).fly ? cl : this.nav.nearestFree(cl.x, cl.z, 16, c.x, c.z, s.team) || cl;
      let dx = cf.x - c.x, dz = cf.z - c.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.05) { dx = s.dirX; dz = s.dirZ; } else { dx /= d; dz /= d; }
      s.order = 'move';
      s.focus = null;
      s.focusSquad = null;
      s.settled = false;
      if (!keepRole) { s.role = 'idle'; s.aiTarget = null; s.queueTarget = null; }
      // 玩家的移动命令：点的地方没有敌人 = “走开”，放下手里的目标，到地方之前不接战也不还手（撤得下来）；
      // 点的地方有敌人 = 照旧边走边打。电脑的调动（keepRole）一直是边走边打
      s.march = !keepRole && !this.foesNear(s.team, cf.x, cf.z);
      if (s.march) for (const u of s.units) { u.target = null; u.lastTg = null; }
      this.setAnchor(s, c, cf.x, cf.z, dx, dz);
      this.assignFormation(s);
    }
    if (outside && !keepRole && this.time - (this._edgeToast || -99) > 6) {
      this._edgeToast = this.time;
      this.emit('toast', { text: '那里出了战场边框，部队会走到边框内最近的位置', kind: '' });
    }
  }

  // 这个位置附近有没有（看得见的）敌人或敌方城堡：用来区分“走开”和“走过去打”
  foesNear(team, x, z, r = 5.5) {
    const fb = this.world.bases[1 - team];
    if (fb.alive && Math.hypot(fb.x - x, fb.z - z) < fb.radius + 6) return true;
    for (const o of this.units) {
      if (!o.alive || o.team === team || this.sneaking(o) || this.garrisoned(o)) continue;
      if (Math.hypot(o.x - x, o.z - z) < r) return true;
    }
    return false;
  }

  // 够不够得着：远程在射程里就行（箭能飞过墙和河）；否则中间不能隔着墙、河、城墙。
  // 没有这一条，近战兵会盯上墙那边的敌人，贴着墙左右来回蹭
  // 打不打得到天上飞的：远程、空军自己、英雄可以；地面近战和坦克、投石车的炮弹不行
  antiAir(u) { return u.isHero || !!u.T.fly || (u.T.range >= 2.5 && u.T.projectile !== 'shell'); }

  canReach(u, o, rng) {
    if (o.isBase) return true;
    if (o.T.fly && !this.antiAir(u)) return false;
    if (u.T.fly) return true; // 飞过去就是了
    if (u.T.range >= 2.5 && this.edgeDist(u, o) <= rng) return true;
    return !this.nav.wallBetween(u.x, u.z, o.x, o.z, u.team);
  }

  // 集火目标的“落脚点”：打单位就走到它脚下；打城堡则从这支小队所在的方向贴近，
  // 这样各队会自然把城堡围起来，而不是全都挤到同一个角。
  focusGoal(s, t, c) {
    const nav = this.nav;
    let p;
    if (t.isBase) {
      const dx = c.x - t.x, dz = c.z - t.z, d = Math.hypot(dx, dz) || 1;
      // 近战贴到城墙上，远程停在射程的八成处；已经靠得更近的就不再往外推
      const T = this.squadT(s), reach = T.range >= 2.5 ? t.radius + T.range * 0.8 : t.radius + 1.0;
      const k = Math.min(1, reach / d);
      p = nav.clamp(t.x + dx * k, t.z + dz * k);
    } else p = nav.clamp(t.x, t.z);
    if (this.squadT(s).fly) return p;
    return nav.nearestFree(p.x, p.z, 8, c.x, c.z, s.team) || p;
  }

  orderAttack(squads, target) {
    if (this.state !== 'playing' || !this.isAlive(target)) return;
    for (const s of toArray(squads)) {
      if (!s.units.length || this.squadT(s).building) continue;
      s.focus = target;
      s.focusSquad = target.squad || null;
      s.march = false;
      s.order = 'attack';
      s.settled = false;
      s.role = 'idle';
      s.aiTarget = null;
      s.queueTarget = null;
      s.trackT = 0;
      s.pathT = 0;
      const c = s.centroid();
      const dx = target.x - c.x, dz = target.z - c.z, d = Math.hypot(dx, dz) || 1;
      const goal = this.focusGoal(s, target, c);
      this.setAnchor(s, c, goal.x, goal.z, dx / d, dz / d);
      this.assignFormation(s);
    }
  }

  /* ---------- 部署 ---------- */
  // 法术：花墨水，点在哪就在哪生效
  castSpell(team, type, x, z) {
    const T = UNITS[type];
    if (this.state !== 'playing' || !T || !T.spell) return false;
    const c = this.nav.clamp(x, z);
    x = c.x; z = c.z;
    this.ink[team] -= T.cost;
    this.stats[team].spent += T.cost;
    this.cooldown[team][type] = T.cooldown;
    this.played(team, type);
    const foes = this.units.filter(o => o.alive && o.team !== team && this.inRadius(o, x, z, T.r) && !this.garrisoned(o));
    if (type === 'eraser') {
      this.fx.eraser(x - T.r, z, x + T.r, z, T.r * 1.7, 0.45);
      this.fx.ring(x, z, T.r, '#f08a9b', 0.5);
      this.fx.shake(0.1);
      this.sound.play('erase');
      // 一次最多擦 maxHit 个（离落点最近的）：堆得再多也不会一下全没
      const near = foes.slice().sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z)).slice(0, T.maxHit || 99);
      for (const o of near) this.hit({ type: 'eraser', team }, o, T.dmg);
    } else if (type === 'glue') {
      this.zones.push({ kind: 'glue', x, z, r: T.r, t: 0, dur: T.dur, team });
      for (const o of foes) if (!o.T.fly && !o.T.building) o.stun = Math.max(o.stun, T.stun);
      this.fx.area(x, z, T.r, '#f6e9a6', T.dur, 'splat');
      this.fx.ring(x, z, T.r, '#e9c94a', 0.5);
      this.sound.play('blobHit');
    }
    this.fx.label(T.name + '！', x, 2.6, z, TEAM_INFO[team].dark);
    return true;
  }

  // 合成：(x, z) 旁边有没有一队同兵种、还没满星的自己人（纸兵那种限时的不算）
  mergeTarget(team, type, x, z) {
    if (!EVO[type]) return null;
    let best = null, bd = 2.2;
    for (const u of this.units) {
      if (!u.alive || u.team !== team || u.type !== type || u.squad.star >= STAR_MAX || u.squad.noAi || (u.life !== undefined && !u.T.building)) continue; // noAi：闯关的 Boss 不能被合成（会把它的数值冲掉）
      const d = Math.hypot(u.x - x, u.z - z);
      if (d < bd) { bd = d; best = u.squad; }
    }
    return best;
  }

  // 升星进化：全队回满、换上进化后的数值表。好运时一次连升两星
  evolve(s, luck = true) {
    const lucky = luck && s.star + 2 <= STAR_MAX && Math.random() < STAR.lucky;
    s.star = Math.min(STAR_MAX, s.star + (lucky ? 2 : 1));
    const T = evoStats(s.type, s.star);
    for (const u of s.units) {
      u.T = T;
      u.acquire = T.acquire;
      u.maxHp = this.maxHpFor(u.team, u.type) * STAR.hp[s.star - 1];
      u.hp = u.maxHp;
      u.vis.big = STAR.size[s.star - 1];
      u.vis.starN = s.star;
      u.vis.spawnT = 0; // 重新“画”一遍：弹一下变大
      this.fx.ring(u.x, u.z, 1.2 + 0.5 * s.star, '#f6c445', 0.6);
      this.fx.burst(u.x, 0.8, u.z, { count: 10, colors: ['#f6c445', '#fff3b0', '#ffffff'], speed: 3.5, up: 5, size: 0.14, life: 1.1, spread: 0.4 });
    }
    const c = s.centroid();
    this.fx.label((lucky ? '好运！连升两星 ' : '') + '★'.repeat(s.star) + ' ' + EVO[s.type].name, c.x, 2.8, c.z, '#b8860b');
    this.sound.play('levelup', 0.8);
    return lucky;
  }

  spawnSquad(team, type, x, z) {
    const T = UNITS[type];
    if (T.spell) { this.castSpell(team, type, x, z); return null; }
    const mt = this.state === 'playing' ? this.mergeTarget(team, type, x, z) : null;
    if (mt) {
      this.ink[team] -= T.cost;
      this.stats[team].spent += T.cost;
      this.cooldown[team][type] = T.cooldown;
      this.evolve(mt);
      if (this.played(team, type) && mt.star < STAR_MAX) this.evolve(mt, false); // 金卡拿去合成：多升一星
      this.emit('select');
      return mt;
    }
    const p = this.nav.nearestFree(x, z, 12, undefined, undefined, team);
    if (!p || this.state !== 'playing') return null;
    const s = new Squad(team, type);
    s.dirX = 0;
    s.dirZ = team === TEAM.PLAYER ? -1 : 1;
    s.dest = { x: p.x, z: p.z };
    this.squads.push(s);
    for (let i = 0; i < T.count; i++) {
      const u = new Unit(this, team, type, p.x, p.z, s);
      s.units.push(u);
      this.units.push(u);
    }
    this.assignFormation(s);
    s.units.forEach((u, i) => {
      const sl = this.slotOf(u);
      u.x = sl.x;
      u.z = sl.z;
      u.vis.reset(u.x, u.z);
      u.vis.spawn(i * 0.06);
    });
    this.ink[team] -= T.cost;
    this.stats[team].spent += T.cost;
    this.cooldown[team][type] = T.cooldown;
    if (this.played(team, type) && EVO[type]) this.evolve(s, false); // 金卡：一出来就是二星
    // 地上走的攻城兵（巨人）：画出来就自己朝敌方城堡走（沿寻路的路线，不会卡在墙和河前面）
    if (T.siege && !T.fly && this.world.bases[1 - team].alive) this.orderAttack([s], this.world.bases[1 - team]);
    this.fx.spawnInk(p.x, p.z, team);
    this.sound.play('spawn', 0.8);
    if (team === TEAM.PLAYER && !this.firstSpawn) { this.firstSpawn = true; this.emit('firstSpawn'); }
    return s;
  }

  canSummonHero(team = TEAM.PLAYER, id = null) {
    if (this.state !== 'playing') return false;
    const S = this.side[team];
    // 带了英雄卡的一方：手里有这位英雄的卡才能召唤
    if (this.heroDecks[team] && !this.inHand(team, heroCard(id || S.heroId))) return false;
    if (id) this.useHero(team, id);
    // 第一次召唤要花墨水；阵亡后等复活计时结束即可免费再召唤
    return !S.spawned ? this.ink[team] >= S.def.cost : !S.hero && S.deadT <= 0;
  }

  // 玩家出场的是「出战英雄」，敌方出场的是指挥官选好的那一位
  spawnHero(team, x, z, id = null) {
    const p = this.nav.nearestFree(x, z, 10, undefined, undefined, team);
    if (!p || this.state !== 'playing') return null;
    if (this.heroDecks[team] && !this.inHand(team, heroCard(id || this.side[team].heroId))) return null;
    if (id) this.useHero(team, id);
    // 规则两边一样：第一次召唤花墨水，阵亡后等复活计时结束免费再召唤
    const S = this.side[team], H = S.def;
    if (S.hero && S.hero.alive) return null;
    if (!S.spawned) {
      if (this.ink[team] < H.cost) return null;
      this.ink[team] -= H.cost;
      this.stats[team].spent += H.cost;
    } else if (S.deadT > 0) return null; // 还在等复活
    S.deadT = 0;
    const s = new Squad(team, 'hero');
    s.dirX = 0;
    s.dirZ = team === TEAM.PLAYER ? -1 : 1;
    s.dest = { x: p.x, z: p.z };
    this.squads.push(s);
    const u = new Unit(this, team, 'hero', p.x, p.z, s, H.key);
    s.units.push(u);
    this.units.push(u);
    u.vis.spawn(0);
    S.hero = u;
    S.spawned = true;
    // 英雄卡打出去了；手里要是还捏着另一位英雄的卡，塞回牌堆换一张（场上同时只有一位）
    const HD = this.hands && this.hands[team];
    if (HD) {
      this.played(team, heroCard(S.heroId));
      for (const c of HD.hand.filter(cardHero)) { HD.hand.splice(HD.hand.indexOf(c), 1); HD.queue.unshift(c); }
      this.fillHand(team);
    }
    this.fx.spawnInk(p.x, p.z, team);
    this.fx.ring(p.x, p.z, 2.2, TEAM_INFO[team].main);
    this.sound.play('levelup');
    return u;
  }

  /* ---------- 主更新 ---------- */
  update(dt) {
    this.time += dt;
    if (this.buffRanged > 0) this.buffRanged -= dt;
    // 手里的墨水瓶一共给多少收入：大瓶子给得多；瓶子越多，后面的给得越少（potFalloff）
    const owned = [0, 0];
    for (const t of [0, 1]) {
      const list = this.world.pots.filter(p => p.owner === t).map(p => p.income).sort((a, b) => b - a);
      list.forEach((v, i) => { owned[t] += v * (ECON.potFalloff[i] || ECON.potFalloff[ECON.potFalloff.length - 1]); });
    }
    // 墨水规则两边完全一样：基础收入 + 每个手里的墨水瓶，难度和军衔都不改它
    // 最后一分钟（6:00 起）：双方收入各加一样多，一直到对局结束
    const rush = this.time >= ECON.doubleAt ? ECON.rushBonus : 0;
    if (rush > 0 && !this.rush) {
      this.rush = true;
      this.emit('alert', { text: `下半场：双方墨水收入各 +${ECON.rushBonus}/秒！大件可以出了` });
      if (this.mp && !this.mirror) this.mpPush({ ev: 'alert', d: { text: `下半场：双方墨水收入各 +${ECON.rushBonus}/秒！大件可以出了` } });
    }
    this.income[0] = ECON.baseIncome + owned[0] + rush;
    this.income[1] = ECON.baseIncome + owned[1] + rush;
    this.ink[0] += this.income[0] * dt;
    this.ink[1] += this.income[1] * dt;
    for (const cd of this.cooldown) for (const k of UNIT_TYPES) if (cd[k] > 0) cd[k] = Math.max(0, cd[k] - dt);
    for (const k in this.skills) {
      if (this.skills[k].cd > 0) this.skills[k].cd = Math.max(0, this.skills[k].cd - dt);
      if (this.aiSkills[k].cd > 0) this.aiSkills[k].cd = Math.max(0, this.aiSkills[k].cd - dt);
    }
    // 英雄复活倒计时（两边规则一样：第一次要花墨水，之后免费）
    for (const S of this.side) {
      for (const k in S.memo) if (S.memo[k].deadT > 0) S.memo[k].deadT = Math.max(0, S.memo[k].deadT - dt);
      if (!S.spawned || S.hero || S.deadT <= 0) continue;
      S.deadT = Math.max(0, S.deadT - dt);
      if (S.deadT <= 0) this.heroEvent(S === this.side[0] ? TEAM.PLAYER : TEAM.ENEMY, 'heroReady');
    }
    // 订书机：预警后落下
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const p = this.pending[i];
      p.t -= dt;
      if (p.t > 0) continue;
      this.pending.splice(i, 1);
      // 三连矢：隔一小会儿射出下一支
      if (p.kind === 'shot') {
        if (this.isAlive(p.src) && this.isAlive(p.tg) && p.tg.team !== p.src.team) this.fireArrow(p.src, p.tg, p.dmg, 'hero');
        continue;
      }
      // 同心圆：一圈冲击波
      if (p.kind === 'pulse') {
        this.fx.spin(p.x, p.z, p.r, '#8e6fd8');
        this.fx.shake(0.1);
        this.sound.play('heroSwing');
        for (const o of this.units) {
          if (!o.alive || o.team === p.team || !this.inRadius(o, p.x, p.z, p.r)) continue;
          this.hit(this.isAlive(p.src) ? p.src : { type: 'hero', team: p.team }, o, p.dmg, this.isAlive(p.src) ? p.src : null);
          if (o.alive) o.stun = Math.max(o.stun, 0.6);
        }
        continue;
      }
      this.fx.stapler(p.x, p.z);
      this.sound.play('staple');
      for (const o of this.units) {
        if (!o.alive || o.team === p.team) continue; // 只钉敌方
        if (Math.hypot(o.x - p.x, o.z - p.z) - o.radius * 0.5 < p.r) {
          this.hit(this.isAlive(p.src) ? p.src : { type: 'hero', team: p.team }, o, p.dmg * 1.9, p.src);
          if (o.alive) o.stun = Math.max(o.stun, 3);
        }
      }
    }

    // 加时赛：拖过 7 分钟后墨水开始干涸，双方城堡持续失去生命，免得谁也啃不动对方
    if (this.time > ECON.suddenDeath) {
      if (!this.suddenDeath) {
        this.suddenDeath = true;
        this.emit('alert', { text: '墨水开始干涸：双方城堡都在持续失去生命！' });
        this.sound.play('alert');
      }
      // 两边的城堡同一刻见底时不算“玩家输”：总血量多的赢，一样多就看谁消灭的敌人多（完全持平算玩家赢）
      const drain = (BASE.shell + BASE.hp) * ECON.suddenDps * dt; // 两座城的总血量一样
      const left = b => (b.shellAlive ? Math.max(0, b.shell) : 0) + Math.max(0, b.hp);
      const alive = this.world.bases.filter(b => b.alive);
      const dying = alive.filter(b => left(b) <= drain);
      if (dying.length === 2) {
        const score = b => left(b) + this.stats[b.team].kills * 0.001 + (b.team === TEAM.PLAYER ? 0.0001 : 0);
        const win = score(dying[0]) >= score(dying[1]) ? dying[0].team : dying[1].team;
        this.noEnd = true; // 先把两边都扣到见底，再按上面的规则判胜负（否则先扣的那座城会直接判输）
        for (const b of dying) this.damageBase(b, drain, true);
        this.noEnd = false;
        this.endGame(win);
      } else for (const b of alive) this.damageBase(b, drain, true);
    }
    for (const s of this.squads) this.updateSquad(s, dt);
    this.updateZones(dt);
    this.updateAuras(dt);
    this.separation();
    for (const u of this.units) if (u.alive) this.updateUnit(u, dt);

    if (this.needClean) {
      this.units = this.units.filter(u => u.alive);
      this.needClean = false;
    }
    if (this.squadDirty) {
      this.squads = this.squads.filter(s => s.units.length > 0);
      for (const s of this.selected) if (!s.units.length) this.selected.delete(s);
      this.squadDirty = false;
      this.emit('select');
    }

    this.updateProjectiles(dt);
    this.updateBases(dt);
    this.updatePots(dt);
    this.events.update(dt);
  }

  updateSquad(s, dt) {
    if (s.sneak && s.exposeT > 0) s.exposeT -= dt;
    if (s.focus) {
      if (!this.isAlive(s.focus)) {
        // 目标死了：转去打同一支敌队里的下一个，否则就地驻守
        s.focus = null;
        if (s.focusSquad && s.focusSquad.units.length) {
          const c = s.centroid();
          let best = null, bd = Infinity;
          for (const o of s.focusSquad.units) {
            const d = (o.x - c.x) ** 2 + (o.z - c.z) ** 2;
            if (d < bd) { bd = d; best = o; }
          }
          s.focus = best;
        }
      }
      if (this.isAlive(s.focus)) {
        s.trackT -= dt;
        if (s.trackT <= 0) {
          s.trackT = 0.4;
          const t = s.focus, c = s.centroid();
          const goal = this.focusGoal(s, t, c);
          // 比较的是“落脚点”而不是目标本身：城堡不会动，落脚点就不该每 0.4 秒变一次
          const moved = Math.hypot(goal.x - s.dest.x, goal.z - s.dest.z);
          if (moved > 1.2) {
            s.pathT += 0.4;
            if (moved > 3 || s.pathT > 1.2) {
              // 目标挪远了：重新算路（队形偏移不变，整体平移过去）
              this.setAnchor(s, c, goal.x, goal.z);
              s.pathT = 0;
            } else {
              s.dest = goal;
              for (const u of s.units) u.slotValid = false;
            }
          } else s.pathT = 0;
        }
      } else {
        s.order = 'move';
        s.focusSquad = null;
      }
    }
    let settled = true, holding = true;
    for (const u of s.units) {
      if (u.target || u.dash) settled = false;
      const sl = this.slotOf(u);
      const d = Math.hypot(sl.x - u.x, sl.z - u.z);
      if (!u.giveUp && d > 0.9) settled = false;
      if (!u.giveUp && d > 1.6 && !u.dash) holding = false;
    }
    s.settled = settled;
    s.holding = holding;
    if (holding) { s.arrived = true; s.march = false; }
  }

  centroidOf(s) { return s.centroid(); }

  // 单位之间的推开（空间哈希，兵多了也是线性开销）
  separation() {
    const us = this.units, cell = 2.0, map = this.grid;
    map.clear();
    for (let i = 0; i < us.length; i++) {
      const u = us[i];
      u.sx = 0;
      u.sz = 0;
      if (!u.alive) continue;
      const k = (((u.x + 64) / cell) | 0) * 4096 + (((u.z + 64) / cell) | 0);
      const list = map.get(k);
      if (list) list.push(i); else map.set(k, [i]);
    }
    for (let i = 0; i < us.length; i++) {
      const a = us[i];
      if (!a.alive) continue;
      const cx = ((a.x + 64) / cell) | 0, cz = ((a.z + 64) / cell) | 0;
      for (let gx = cx - 1; gx <= cx + 1; gx++) {
        for (let gz = cz - 1; gz <= cz + 1; gz++) {
          const list = map.get(gx * 4096 + gz);
          if (!list) continue;
          for (let k = 0; k < list.length; k++) {
            const j = list[k];
            if (j <= i) continue;
            const b = us[j];
            if (!b.alive) continue;
            if (!a.T.fly !== !b.T.fly) continue; // 天上的和地上的互不挤
            const dx = a.x - b.x, dz = a.z - b.z;
            const r = a.radius + b.radius + 0.04;
            const d2 = dx * dx + dz * dz;
            if (d2 >= r * r || d2 < 1e-8) continue;
            const d = Math.sqrt(d2), f = (r - d) / r / d;
            a.sx += dx * f; a.sz += dz * f;
            b.sx -= dx * f; b.sz -= dz * f;
          }
        }
      }
    }
  }

  setFace(u, dx, dz) {
    u.face = dx * this.view.rightX + dz * this.view.rightZ >= 0 ? 1 : -1;
  }

  updateUnit(u, dt) {
    const T = u.T, s = u.squad, rng = this.rangeOf(u);
    if (u.life !== undefined && (u.life -= dt) <= 0) { this.kill(u, null); return; } // 纸兵到时间了
    if (T.building) {
      // 建筑慢慢散架；折纸屋隔一会儿走出一个剑士
      u.hp -= u.maxHp / T.life * dt;
      if (u.hp <= 0) { this.kill(u, null); return; }
      if (T.spawnEvery && (u.spawnT = (u.spawnT === undefined ? 2 : u.spawnT) - dt) <= 0) {
        u.spawnT = T.spawnEvery;
        const fwd = u.team === TEAM.PLAYER ? -1 : 1;
        const ns = this.summon(u.team, 'sword', 1, u.x + (Math.random() - 0.5), u.z + fwd * 1.6, 1, 40);
        if (ns) { ns.role = 'rally'; this.orderMove([ns], u.x + (Math.random() - 0.5) * 3, u.z + fwd * 4, true); }
      }
      if (!T.dmg) return;
    }
    u.atkCd -= dt;
    // 技能状态的计时：护盾到期消失，攻速 / 加速逐渐结束
    if (u.shield > 0 && (u.shieldT -= dt) <= 0) u.shield = 0;
    if (u.rageT > 0) u.rageT -= dt;
    if (u.hasteT > 0) u.hasteT -= dt;
    if (u.markT > 0) u.markT -= dt;
    if (u.dash) { this.updateDash(u, dt); return; }
    if (u.stun > 0) { // 被订书机钉住
      u.stun -= dt;
      u.move += (0 - u.move) * Math.min(1, dt * 12);
      u.speedNow = 0;
      return;
    }

    if (u.atkAnim >= 0) {
      u.atkAnim += dt / T.atkAnim;
      if (u.pendingHit && u.atkAnim >= T.hitAt) {
        u.pendingHit = false;
        this.resolveAttack(u);
        if (!u.alive) return;
      }
      if (u.atkAnim >= 1) u.atkAnim = -1;
    }

    // 目标是否还有效：死了、跑远了、或者跑出“开始追击时”的范围就放弃
    let tg = u.target;
    if (tg && (!this.isAlive(tg) || (!(this.freeBalloon(u) && tg.isBase) && (this.edgeDist(u, tg) > T.acquire * 1.6 + 2 || Math.hypot(tg.x - u.engX, tg.z - u.engZ) > u.leashR)))) tg = u.target = null;

    const focus = this.squadFocus(u);
    if (s.march && tg) tg = u.target = null;
    u.retarget -= dt;
    if (u.retarget <= 0) {
      u.retarget = 0.35 + Math.random() * 0.25;
      if (tg && !this.canReach(u, tg, rng)) tg = u.target = null; // 目标绕到墙后面去了
      if (!tg) { if (!s.march) tg = u.target = this.findTarget(u); }
      else if (focus && focus !== tg && this.edgeDist(u, focus) < T.acquire && this.canReach(u, focus, rng)) {
        // 正在打敌兵、而集火目标是建筑时，先把身边的守军解决掉，不改成去拆建筑
        if (!(focus.isBase && !tg.isBase)) tg = u.target = focus;
      }
      else if (tg && tg.isBase && (!focus || focus.isBase)) { // 打城堡时身边来了敌兵：先打兵，城堡最后打
        const alt = this.findTarget(u);
        if (alt && !alt.isBase) tg = u.target = alt;
      }
    }
    if (tg && tg !== u.lastTg) {
      u.lastTg = tg; u.engX = u.x; u.engZ = u.z;
      u.leashR = Math.max(T.acquire + 1.5, Math.hypot(tg.x - u.x, tg.z - u.z) + 1.5);
    }
    if (!tg) u.lastTg = null;

    let px = 0, pz = 0, mode = 0, spd = 1;
    const ranged = T.range >= 2.5;
    if (u.atkAnim < 0) {
      if (tg) {
        const dx = tg.x - u.x, dz = tg.z - u.z, dc = Math.hypot(dx, dz) || 0.001, d = dc - tg.radius;
        this.setFace(u, dx, dz);
        u.dirX = dx / dc;
        u.dirZ = dz / dc;
        if (d > rng) {
          // 已就位的远程部队只在射程内开火、不追；但最近挨了打（比如被远处的坦克轰）就会上前还击
          if (ranged && s.arrived && !focus && this.time - u.lastHit > 4) tg = u.target = null;
          else {
            mode = 2;
            if (ranged) { px = tg.x; pz = tg.z; }
            else {
              // 近战：走到目标外圈自己的那一侧，自然会把它围起来
              const k = (tg.radius + T.range * 0.82) / dc;
              px = tg.x - dx * k;
              pz = tg.z - dz * k;
            }
          }
        } else if (u.atkCd <= 0) {
          u.atkAnim = 0;
          u.pendingHit = true;
          u.atkCd = this.atkIntervalOf(u);
          // 骑兵冲锋：在起手的那一刻判定有没有冲起来
          u.charged = !!T.charge && u.runDist >= 3;
          u.runDist = 0;
        } else if (ranged && !u.giveUp) {
          // 已经够得着目标：趁装箭的工夫走回队形位置，边走边射。
          // 队形位置也得在射程内才走——否则会在射程边缘一来一回地拉扯
          const sl = this.slotOf(u), ddx = sl.x - u.x, ddz = sl.z - u.z;
          // 队形位置比现在离目标更近、而且近到六成射程以内，也不走：远程兵接敌就停下来打，不跟着队伍走到敌人脸上
          const dsl = this.edgeDist(sl, tg);
          if (ddx * ddx + ddz * ddz > 0.25 && dsl < rng * 0.95 && (dsl > rng * 0.6 || dsl >= d)) { mode = 1; px = sl.x; pz = sl.z; spd = s.arrived ? 0.8 : 1; }
        }
      }
      if (!tg) {
        const slot = this.slotOf(u);
        const dx = slot.x - u.x, dz = slot.z - u.z, d = Math.hypot(dx, dz);
        if (d > 0.12 && !u.giveUp) {
          mode = 1;
          px = slot.x;
          pz = slot.z;
          spd = Math.min(1, d / 0.6);
          if (d > 0.5) { this.setFace(u, dx, dz); u.dirX = dx / d; u.dirZ = dz / d; }
        }
      }
    }

    let vx = 0, vz = 0;
    if (mode) {
      let dx, dz;
      if (mode === 1) [dx, dz] = this.seek(u, px, pz);
      else [dx, dz] = this.steerAround(u, px, pz);
      if (u.sideT > 0) { u.sideT -= dt; const t = dx; dx = -dz * u.sideDir; dz = t * u.sideDir; }
      // 纸山、墨渍、胶水只拖慢地上走的
      const sp = T.speed * spd * this.techSpd(u.team) * (u.hasteT > 0 ? 1.35 : 1) * (this.sneaking(u) ? SNEAK.speed : 1) * (T.fly ? 1 : this.events.zoneSpd(u) * this.heroZoneSpd(u) * this.nav.slowAt(u.x, u.z));
      vx = dx * sp + u.sx * 1.8;
      vz = dz * sp + u.sz * 1.8;
    } else if (u.sx || u.sz) {
      vx = u.sx * 1.2;
      vz = u.sz * 1.2;
    }

    if (T.building) vx = vz = 0;
    const ox = u.x, oz = u.z;
    this.tryMove(u, vx * dt, vz * dt);
    const moved = Math.hypot(u.x - ox, u.z - oz);
    u.speedNow = dt > 0 ? moved / dt : 0;
    u.vx = dt > 0 ? (u.x - ox) / dt : 0;
    u.vz = dt > 0 ? (u.z - oz) / dt : 0;
    const targetMove = mode && moved > 1e-5 ? Math.min(1, u.speedNow / T.speed + 0.25) : 0;
    u.move += (targetMove - u.move) * Math.min(1, dt * 12);
    if (T.charge) { if (moved > 1e-4) u.runDist += moved; else if (!mode && u.atkAnim < 0) u.runDist = Math.max(0, u.runDist - dt * 6); }

    // 卡住检测：几次都没挪窝就换个方向绕，实在不行就先原地待命，过几秒再试
    if (u.giveUp) { u.giveUpT -= dt; if (u.giveUpT <= 0) u.giveUp = false; }
    if (mode && spd > 0.5) {
      u.stuckTimer += dt;
      if (u.stuckTimer > 1.5) {
        u.stuckTimer = 0;
        if (Math.hypot(u.x - u.lastX, u.z - u.lastZ) < 0.3) {
          u.stuck++;
          if (u.stuck >= 3) { u.giveUp = true; u.giveUpT = 4; u.stuck = 0; }
          else { u.sideT = 0.6; u.sideDir = Math.random() < 0.5 ? 1 : -1; }
        } else u.stuck = 0;
        u.lastX = u.x;
        u.lastZ = u.z;
      }
    } else {
      u.stuckTimer = 0;
      u.lastX = u.x;
      u.lastZ = u.z;
    }
  }

  // 回队形位置：能直接看见就直走；否则沿全队共用的路点走
  seek(u, tx, tz) {
    const nav = this.nav;
    if (u.T.fly || nav.lineClear(u.x, u.z, tx, tz, 0, u.team)) {
      const dx = tx - u.x, dz = tz - u.z, l = Math.hypot(dx, dz) || 1;
      return [dx / l, dz / l];
    }
    // 顺着全队共用的路点走
    const path = u.squad.path;
    const flowDir = () => {
      const f = u.squad.flow, ci = nav.index(u.x, u.z);
      return f && f.ok[ci] ? [f.x[ci], f.z[ci]] : null;
    };
    if (path && path.length) {
      // 序号只放在局部变量里算，确定有效了才写回 u.wp
      let wp = u.wp;
      if (wp < 0 || wp >= path.length || !nav.lineClear(u.x, u.z, path[wp].x, path[wp].z, 0, u.team)) {
        // 当前路点被挡住了：从最远的路点往回找一个看得见的
        wp = -1;
        for (let k = path.length - 1; k >= 0; k--) {
          if (nav.lineClear(u.x, u.z, path[k].x, path[k].z, 0, u.team)) { wp = k; break; }
        }
        // 一个路点都看不见（比如掉队到了纸山另一侧）：顺着流场走，别硬往路点上撞
        if (wp < 0) {
          const fd = flowDir();
          if (fd) return fd;
          wp = 0;
        }
      }
      while (wp + 1 < path.length && nav.lineClear(u.x, u.z, path[wp + 1].x, path[wp + 1].z, 0, u.team)) wp++;
      u.wp = wp;
      const w = path[wp];
      // 已经走到路的尽头，却还是看不见要去的位置（比如自己的队形位置在一块小石头后面）：贴着绕过去
      if (wp === path.length - 1 && Math.hypot(w.x - u.x, w.z - u.z) < 0.6) return this.steerAround(u, tx, tz);
      const dx = w.x - u.x, dz = w.z - u.z, l = Math.hypot(dx, dz) || 1;
      return [dx / l, dz / l];
    }
    const fd = flowDir();
    if (fd) return fd;
    const dx = tx - u.x, dz = tz - u.z, l = Math.hypot(dx, dz) || 1;
    return [dx / l, dz / l];
  }

  // 追击目标：直接朝目标走，前面有东西就稍微偏一点方向绕过去
  steerAround(u, tx, tz) {
    const nav = this.nav;
    const base = Math.atan2(tz - u.z, tx - u.x);
    if (u.T.fly) return [Math.cos(base), Math.sin(base)];
    for (let i = 0; i < 7; i++) {
      const off = [0, 0.5, -0.5, 1.0, -1.0, 1.5, -1.5][i];
      const a = base + off;
      if (!nav.blockedAt(u.x + Math.cos(a) * 1.1, u.z + Math.sin(a) * 1.1, u.team)) return [Math.cos(a), Math.sin(a)];
    }
    return [Math.cos(base), Math.sin(base)];
  }

  tryMove(u, dx, dz) {
    const nav = this.nav;
    const nx = u.x + dx, nz = u.z + dz;
    if (u.T.fly) { const c = nav.clamp(nx, nz, 0.4); u.x = c.x; u.z = c.z; return; } // 天上飞的只受战场边框限制
    if (!nav.blockedAt(nx, nz, u.team)) { u.x = nx; u.z = nz; return; }
    if (!nav.blockedAt(nx, u.z, u.team)) { u.x = nx; return; }
    if (!nav.blockedAt(u.x, nz, u.team)) { u.z = nz; }
  }

  squadFocus(u) {
    const f = u.squad.focus;
    return this.isAlive(f) ? f : null;
  }

  // 找目标：只看身边的敌人；站定的小队只打队形附近的，不会被远处的敌人牵着跑
  findTarget(u) {
    const T = u.T, focus = this.squadFocus(u), ranged = T.range >= 2.5, rng = this.rangeOf(u);
    const hold = ranged && u.squad.arrived && !focus && this.time - u.lastHit > 4;
    // 潜行中的小队不主动惹事：只打指定的目标，或者已经贴脸发现它的敌人
    const hide = this.sneaking(u);
    let best = null, bestScore = Infinity;
    const slot = this.slotOf(u);
    for (const o of this.units) {
      if (o.team === u.team || !o.alive) continue;
      if (this.garrisoned(o)) continue; // 外壳没破时，城里的驻军打不到
      if (T.siege && !o.T.building) continue; // 攻城的只认建筑和城堡
      const d = this.edgeDist(u, o);
      // 潜行的敌人要贴得很近才发现得了
      if ((this.sneaking(o) || (hide && o !== focus)) && d > SNEAK.reveal) continue;
      if (o === focus) { if (d > T.acquire * 2.2) continue; }
      else {
        if (d > T.acquire) continue;
        if (hold && d > T.range) continue;
        if (u.squad.arrived && Math.hypot(o.x - slot.x, o.z - slot.z) > T.acquire + 2.5) continue;
      }
      if (!this.canReach(u, o, rng)) continue; // 隔着墙 / 河，够不着
      let score = d;
      if (T.counters === o.type) score -= 2.2;
      if (o === focus) score -= 4;
      // 英雄一般不是优先目标（免得一堆人追着英雄满地图跑）；
      // 但英雄已经贴到脸上（3 格内）时照打不误 —— 近战英雄冲进人堆就得挨打；
      // 会集火的敌军（困难难度、高军衔）更是专门盯着玩家的英雄
      if (o.isHero) score += u.team === TEAM.ENEMY && this.aiParams.focusHero ? -2.5 : d > 3 ? 1.5 : 0;
      if (score < bestScore) { bestScore = score; best = o; }
    }
    // 敌方城堡：下了集火命令就追着打；平时靠近了会顺手打；已经站定的远程部队只在城堡本来就在射程里时才开火
    const fb = this.world.bases[1 - u.team];
    if (fb.alive && !(hide && focus !== fb)) {
      const d = this.edgeDist(u, fb);
      const lim = this.freeBalloon(u) ? 99 : focus === fb ? T.acquire * 2.2 : hold ? rng * 0.95 : T.acquire * 0.7;
      if (T.dmg && d <= lim && (focus === fb ? !best || T.siege : this.freeBalloon(u) || d + 6 < bestScore) && !(T.siege && best)) best = fb; // 下令攻城也一样：够得着的敌兵先打
    }
    return best;
  }

  // 气球（天上飞的攻城兵）自己认准城堡、满地图飘过去；分路自动打时（squad.auto）听指挥，和别的兵一起等冲锋号
  freeBalloon(u) { return !!(u.T.siege && u.T.fly && !u.squad.auto); }

  updateDash(u, dt) {
    const D = u.dash;
    D.t += dt;
    const k = Math.min(1, D.t / D.T);
    const nx = D.sx + (D.ex - D.sx) * k, nz = D.sz + (D.ez - D.sz) * k;
    u.x = nx;
    u.z = nz;
    u.speedNow = 22;
    u.move = 1;
    u.atkAnim = -1;
    u.target = null;
    if (D.ex !== D.sx || D.ez !== D.sz) this.setFace(u, D.ex - D.sx, D.ez - D.sz);
    // leap = 折尺跃：只是跳过去，不撞人
    for (const o of D.leap ? [] : this.units) {
      if (!o.alive || o.team === u.team || D.hit.has(o)) continue;
      const dd = Math.hypot(o.x - nx, o.z - nz);
      if (dd < 1.25 + o.radius) {
        D.hit.add(o);
        this.hit(u, o, this.dmgOf(u) * 1.2);
        if (o.alive) {
          o.stun = Math.max(o.stun, 0.5);
          const kd = dd || 1;
          this.tryMove(o, ((o.x - nx) / kd) * 0.9, ((o.z - nz) / kd) * 0.9);
        }
      }
    }
    D.trail += dt;
    if (D.trail > 0.03) {
      D.trail = 0;
      this.fx.burst(nx, 0.5, nz, { count: 2, colors: D.leap ? ['#eaff8a', '#ffffff'] : ['#ffffff', '#f6c445'], speed: 1.5, up: 1.5, size: 0.1, life: 0.5, spread: 0.5 });
    }
    if (k >= 1) {
      u.dash = null;
      u.retarget = 0; // 落地立刻找目标，别先往队形位置走
      if (D.strike) {
        // 突刺：扎向落点旁最近的一个敌人（优先扎不是盾兵的）
        let best = null, bd = Infinity;
        for (const o of this.units) {
          if (!o.alive || o.team === u.team || this.garrisoned(o)) continue;
          const dd = Math.hypot(o.x - u.x, o.z - u.z) - o.radius + (o.type === 'guard' ? 1 : 0);
          if (dd < 2.4 && dd < bd) { bd = dd; best = o; }
        }
        this.fx.ring(u.x, u.z, 1.6, '#8e6fd8', 0.4);
        if (best) {
          this.setFace(u, best.x - u.x, best.z - u.z);
          this.fx.slash(u.x, u.z, (best.x - u.x) / (bd + 1), (best.z - u.z) / (bd + 1));
          this.fx.label('突刺！', best.x, 2.6, best.z, '#6a3fc0');
          this.sound.play('heroSwing');
          this.hit(u, best, this.dmgOf(u) * D.strike);
          if (best.alive) { u.target = best; u.lastTg = best; u.engX = u.x; u.engZ = u.z; }
        }
      } else if (D.leap) {
        this.fx.ring(u.x, u.z, 1.4, '#c8f04a');
        this.fx.label('攻速 +60%', u.x, 2.8, u.z, '#6f9a00');
      } else {
        this.fx.ring(u.x, u.z, 1.9, '#f6c445');
        this.fx.shake(0.12);
        this.sound.play('cannon', 0.5);
        for (const o of this.units) {
          if (!o.alive || o.team === u.team) continue;
          if (Math.hypot(o.x - u.x, o.z - u.z) - o.radius < 1.9) this.hit(u, o, this.dmgOf(u) * 0.6);
        }
      }
    }
  }

  // 这一轮射谁：平时就是目标一个；进化出「连发」（multi）的，再挑射程里最近的几个别的敌人
  volley(u, tg) {
    const n = (u.T.multi || 1) - 1;
    if (n <= 0) return [tg];
    const rng = this.rangeOf(u), more = [];
    for (const o of this.units) {
      if (o === tg || !o.alive || o.team === u.team || this.garrisoned(o) || this.sneaking(o)) continue;
      const d = this.edgeDist(u, o);
      if (d <= rng) more.push([d, o]);
    }
    return [tg, ...more.sort((a, b) => a[0] - b[0]).slice(0, n).map(m => m[1])];
  }

  resolveAttack(u) {
    const T = u.T;
    const tg = u.target;
    const dmg = this.dmgOf(u);
    if (T.projectile === 'arrow' || T.projectile === 'plane') { if (this.isAlive(tg)) for (const o of this.volley(u, tg)) this.fireArrow(u, o, o === tg ? dmg : dmg * 0.5, u.isHero ? 'hero' : 'archer', T.projectile); return; }
    if (T.projectile === 'shell') { if (this.isAlive(tg)) this.fireShell(u, tg, dmg); return; }
    if (T.projectile === 'blob') { if (this.isAlive(tg)) for (const o of this.volley(u, tg)) this.fireBolt(u, o, o === tg ? dmg : dmg * 0.5); return; }
    // 近战
    if (!this.isAlive(tg) || this.edgeDist(u, tg) > T.range + 0.7) return;
    let d = dmg;
    if (T.charge && u.charged) { d *= T.charge; this.fx.ring(u.x, u.z, 1.3, '#ffffff', 0.35); this.fx.label('冲锋！', u.x, 2.2, u.z, '#b8860b'); }
    const charged = !!(T.charge && u.charged);
    u.charged = false;
    u.runDist = 0;
    if (u.isHero) {
      // 圆规游侠的「针尖」：每第 crit 下普攻暴击
      if (T.crit && ++u.hitN % T.crit === 0) {
        d *= T.critMul + 0.25 * (this.side[u.team].up.crit || 0);
        this.fx.label('暴击！', tg.x, 2.6, tg.z, '#6a3fc0');
      }
      // 横扫：主目标全额，身前的其他敌人打折（cleaveMul）
      this.sound.play('heroSwing');
      this.fx.slash(u.x, u.z, u.dirX, u.dirZ);
      for (const o of this.units) {
        if (o.team === u.team || !o.alive) continue;
        const dd = Math.hypot(o.x - u.x, o.z - u.z) - o.radius;
        if (dd > T.cleave) continue;
        const dot = dd < 0.3 ? 1 : ((o.x - u.x) * u.dirX + (o.z - u.z) * u.dirZ) / (dd + o.radius);
        if (dot < -0.25 && o !== tg) continue;
        this.hit(u, o, o === tg ? d : d * T.cleaveMul);
      }
      if (tg.isBase && this.isAlive(tg)) this.hit(u, tg, d);
      return;
    }
    if (T.suicide) {
      // 爆竹兵：炸一片，自己也没了
      this.fx.boom(u.x, u.z, u.team);
      this.sound.play('boom', 0.7);
      for (const o of this.units) {
        if (!o.alive || o.team === u.team || o.T.fly || this.garrisoned(o)) continue;
        const dd = Math.hypot(o.x - u.x, o.z - u.z) - o.radius * 0.5;
        if (dd <= T.splash) this.hit({ type: u.type, team: u.team }, o, d * (1 - 0.5 * Math.max(0, dd) / T.splash));
      }
      if (tg.isBase) this.hit({ type: u.type, team: u.team }, tg, d);
      this.kill(u, null);
      return;
    }
    this.sound.play('sword', 0.8);
    this.fx.hitSpark(tg.x, tg.z);
    // 进化出来的本事：暴击（王牌机）、冲锋撞晕（重骑兵）、横扫（双刀客、震地巨人）
    if (T.crit && ++u.hitN % T.crit === 0) { d *= T.critMul; this.fx.label('暴击！', tg.x, 2.6, tg.z, '#6a3fc0'); }
    if (T.chargeStun && charged && !tg.isBase) tg.stun = Math.max(tg.stun, tg.isHero ? T.chargeStun * 0.5 : T.chargeStun);
    if (T.sweep) {
      this.fx.ring(tg.x, tg.z, T.sweep, '#f6c445', 0.3);
      for (const o of this.units) {
        if (o === tg || !o.alive || o.team === u.team || (o.T.fly && !T.fly) || this.garrisoned(o) || Math.hypot(o.x - tg.x, o.z - tg.z) - o.radius > T.sweep) continue;
        this.hit(u, o, d * 0.2);
        if (T.sweepStun && o.alive && !o.T.building) o.stun = Math.max(o.stun, o.isHero ? T.sweepStun * 0.5 : T.sweepStun);
      }
    }
    this.hit(u, tg, d);
  }

  // srcType 决定克制表里按谁算（弓手 / 英雄）
  fireArrow(u, tg, dmg, srcType = 'archer', kind = 'arrow') {
    const p = this.newProj(kind, u.team);
    const dist = Math.hypot(tg.x - u.x, tg.z - u.z);
    p.tg = tg; p.lx = tg.x; p.lz = tg.z; p.dmg = dmg; p.src = srcType;
    p.sx = u.x; p.sy = 1.15; p.sz = u.z;
    p.T = clamp(dist / 15, 0.28, 0.75);
    p.h = 0.5 + dist * 0.055;
    p.owner = u;
    p.sneak = this.surprise(u); // 是不是偷袭在开火那一刻就定了（箭飞在半路时同队可能已经暴露）
    this.sound.play('bow', 0.8);
  }

  // 荧光军医的墨水弹：直线飞出去，落地溅一小朵墨
  fireBolt(u, tg, dmg) {
    const p = this.newProj('blob', u.team);
    const dist = Math.hypot(tg.x - u.x, tg.z - u.z);
    // 简单预判目标走位；城堡不会动（也没有速度这个属性），直接朝它打
    const lead = tg.isBase ? 0 : 0.2;
    p.tg = tg; p.ax = tg.x + (tg.vx || 0) * lead; p.az = tg.z + (tg.vz || 0) * lead; p.dmg = dmg; p.srcType = u.isHero ? 'hero' : u.type;
    p.splash = u.isHero ? 0 : u.T.splash || 0; // 法师的墨水弹落地溅一片
    p.mark = u.isHero ? 0 : u.T.mark || 0; // 大法师：溅到的敌人被标记
    p.sx = u.x; p.sy = 1.5; p.sz = u.z;
    p.T = clamp(dist / 17, 0.25, 0.6);
    p.h = 0.25 + dist * 0.03;
    p.owner = u;
    p.sneak = this.surprise(u); // 是不是偷袭在开火那一刻就定了（箭飞在半路时同队可能已经暴露）
    this.sound.play('bow', 0.6);
  }

  // 坦克和投石车共用：纸团落地溅射。投石车的纸团飞得慢（shellSpeed），打不准会动的兵
  fireShell(u, tg, dmg) {
    const T = u.T;
    const p = this.newProj('shell', u.team);
    let ax = tg.x, az = tg.z;
    if (tg.isBase) {
      const d = Math.hypot(u.x - tg.x, u.z - tg.z) || 1;
      ax = tg.x + (u.x - tg.x) / d * 1.3;
      az = tg.z + (u.z - tg.z) / d * 1.3;
    } else {
      ax += tg.vx * 0.3; // 简单预判
      az += tg.vz * 0.3;
    }
    p.ax = ax; p.az = az; p.dmg = dmg; p.src = u.type; p.splash = T.splash;
    p.sx = u.x; p.sy = 0.9; p.sz = u.z;
    const dist = Math.hypot(ax - u.x, az - u.z);
    p.T = clamp(dist / (T.shellSpeed || 11), 0.4, 1.6);
    p.h = 1.2 + dist * 0.05;
    p.owner = u;
    p.sneak = this.surprise(u); // 是不是偷袭在开火那一刻就定了（箭飞在半路时同队可能已经暴露）
    this.sound.play('cannon', 0.9);
  }

  newProj(kind, team) {
    const p = { kind, team, mesh: this.proj.acquire(kind, team), t: 0, phase: 'fly', prev: new THREE.Vector3(), fresh: true };
    this.projectiles.push(p);
    return p;
  }

  updateProjectiles(dt) {
    // 联机的加入者：弹道只管飞。命中后的特效、音效、伤害都是房主那边算好发过来的（别做两遍）
    if (!this.mirror) return this.stepProjectiles(dt);
    const fx = this.fx, snd = this.sound;
    this.fx = MP_NOOP;
    this.sound = MP_NOOP;
    try { this.stepProjectiles(dt); } finally { this.fx = fx; this.sound = snd; }
  }

  stepProjectiles(dt) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      const m = p.mesh;
      if (p.kind === 'arrow' || p.kind === 'plane') {
        if (p.phase === 'stick') {
          p.stick -= dt;
          if (p.stick <= 0) { this.proj.release(p.kind, m); this.projectiles.splice(i, 1); }
          continue;
        }
        p.t += dt;
        const alive = this.isAlive(p.tg);
        if (alive) { p.lx = p.tg.x; p.lz = p.tg.z; }
        const s = Math.min(1, p.t / p.T);
        p.prev.copy(m.position);
        m.position.set(
          p.sx + (p.lx - p.sx) * s,
          p.sy + (0.75 - p.sy) * s + p.h * 4 * s * (1 - s),
          p.sz + (p.lz - p.sz) * s,
        );
        if (p.t > dt * 1.5) {
          const dir = m.position.clone().sub(p.prev).normalize();
          if (dir.lengthSq() > 0.5) m.quaternion.setFromUnitVectors(UP, dir);
        }
        if (s >= 1) {
          if (alive && p.tg) {
            this.fx.arrowPuff(p.lx, p.lz);
            this.sound.play('arrowHit', 0.7);
            this.hit({ type: p.src, team: p.team }, p.tg, p.dmg, p.owner, p.sneak);
            this.proj.release(p.kind, m);
            this.projectiles.splice(i, 1);
          } else {
            p.phase = 'stick'; // 目标已经没了：铅笔插在纸上
            p.stick = 2.5;
            m.position.y = 0.25;
          }
        }
      } else {
        p.t += dt;
        const s = Math.min(1, p.t / p.T);
        m.position.set(
          p.sx + (p.ax - p.sx) * s,
          p.sy + (0.2 - p.sy) * s + p.h * 4 * s * (1 - s),
          p.sz + (p.az - p.sz) * s,
        );
        if (p.kind === 'shell') { m.rotation.x += 9 * dt; m.rotation.z += 5 * dt; }
        if (s >= 1) {
          if (p.kind === 'shell') {
            const splash = p.splash || UNITS.tank.splash, type = p.src || 'tank';
            this.fx.boom(p.ax, p.az, p.team);
            this.sound.play('boom', 0.9);
            for (const o of this.units) {
              if (!o.alive || o.team === p.team || o.T.fly) continue; // 炮弹砸不到天上的
              const d = Math.hypot(o.x - p.ax, o.z - p.az) - o.radius * 0.5;
              if (d > splash) continue;
              this.hit({ type, team: p.team }, o, p.dmg * (1 - 0.7 * Math.max(0, d) / splash), p.owner, p.sneak);
            }
            const b = this.world.bases[1 - p.team];
            if (b.alive && Math.hypot(b.x - p.ax, b.z - p.az) < BASE.radius + 0.6) this.hit({ type, team: p.team }, b, p.dmg * 0.8, p.owner, p.sneak);
          } else {
            this.fx.blobSplat(p.ax, p.az, p.team);
            this.sound.play('blobHit', 0.8);
            const tg = p.tg;
            if (this.isAlive(tg) && Math.hypot(tg.x - p.ax, tg.z - p.az) < 1.4 + tg.radius * 0.5) {
              this.hit({ type: p.srcType || 'tower', team: p.team }, tg, p.dmg, p.owner, p.sneak);
              if (p.mark && tg.alive && !tg.isBase) tg.markT = Math.max(tg.markT, p.mark);
              if (p.splash && !tg.isBase) {
                for (const o of this.units) {
                  if (!o.alive || o.team === p.team || o === tg || this.garrisoned(o)) continue;
                  if (Math.hypot(o.x - tg.x, o.z - tg.z) - o.radius * 0.5 < p.splash) {
                    this.hit({ type: p.srcType, team: p.team }, o, p.dmg * 0.7, this.isAlive(p.owner) ? p.owner : null);
                    if (p.mark && o.alive) o.markT = Math.max(o.markT, p.mark);
                  }
                }
              }
              // 荧光军医的墨水弹：溅到目标周围的一小片敌人，把他们都“划重点”（几秒内更挨打）
              if (p.srcType === 'hero' && !tg.isBase) {
                for (const o of this.units) {
                  if (!o.alive || o.team === p.team || o.isBase) continue;
                  const dd = Math.hypot(o.x - tg.x, o.z - tg.z) - o.radius;
                  if (dd > 1.7) continue;
                  if (o !== tg) this.hit({ type: 'hero', team: p.team }, o, p.dmg * 0.6, this.isAlive(p.owner) ? p.owner : null);
                  if (o.alive) { o.markT = Math.max(o.markT, 4); this.fx.ring(o.x, o.z, 0.55, '#c8f04a', 0.5); }
                }
              }
            }
          }
          this.proj.release(p.kind, m);
          this.projectiles.splice(i, 1);
        }
      }
    }
  }

  // src 可以是 Unit，或 { type, team }（溅射、箭塔、事件）
  // fromUnit：真正开火的那个单位（溅射、箭塔的 src 只是类型信息），用于让被打的人还手
  // sneak：远程攻击在开火那一刻就是偷袭（见 fireArrow）
  hit(src, tg, dmg, fromUnit = null, sneak = false) {
    if (!this.isAlive(tg)) return;
    // 外壳没破时，城里的驻军谁也打不到（技能、箭塔、滚铅笔都一样）
    if (!tg.isBase && this.garrisoned(tg)) return;
    if (!tg.isBase && tg.T.dodge && Math.random() < tg.T.dodge) { this.fx.label('闪', tg.x, 2.2, tg.z, '#5b6475'); return; } // 游骑兵
    let mult;
    if (src.type === 'tower') mult = tg.isHero ? BASE.towerVsHero : tg.type === 'guard' ? BASE.towerVsGuard : 1; // 箭塔对英雄更疼，别在塔下硬扛
    else mult = tg.isBase ? (DMG_VS_BASE[src.type] === undefined ? 1 : DMG_VS_BASE[src.type]) : dmgMult(src.type, tg.type);
    let amount = dmg * mult;
    const from = fromUnit || (src && src.x !== undefined ? src : null);
    const fs = from && from.squad;
    // 潜行小队一出手就暴露。从隐匿中打出的第一击是偷袭（伤害翻倍），
    // 第一击之后 0.45 秒内同队跟上的几击也算——一轮齐射不会只有第一支箭翻倍。
    // 窗口从第一击算起、不往后顺延：否则近战一剑接一剑，整场都成了偷袭
    if (fs && fs.sneak) {
      if (sneak || this.surprise(from)) {
        if (fs.ambushUntil <= this.time) {
          fs.ambushUntil = this.time + SNEAK.window;
          this.fx.label('偷袭！', tg.x, 2.3, tg.z, TEAM_INFO[fs.team].dark);
        }
        amount *= SNEAK.bonus;
      }
      this.expose(fs);
    }
    if (tg.isBase) this.damageBase(tg, amount);
    else {
      // 潜行的小队挨了打也会暴露
      if (tg.squad && tg.squad.sneak) this.expose(tg.squad);
      tg.vis.flash();
      tg.lastHit = this.time;
      // 胶带盾卫的「守护」：他活着的时候，身边的友军少挨打（看被打的人是哪一边的）
      if (tg.team === TEAM.PLAYER || this.mp) {
        const gs = this.side[tg.team], gh = gs.hero, ga = gs.up.guard || 0;
        if (ga > 0 && gh && gh.alive && Math.hypot(gh.x - tg.x, gh.z - tg.z) < 4.5) amount *= 1 - 0.07 * ga;
      }
      // 被荧光标记的敌人：所有人打他都更疼
      if (tg.markT > 0) amount *= 1.3;
      // 有护盾就先由护盾扛
      if (tg.shield > 0) {
        const abs = Math.min(tg.shield, amount);
        tg.shield -= abs;
        amount -= abs;
        if (tg.shield <= 0.5) tg.shield = 0;
      }
      tg.hp -= amount;
      // 铁壁：近身打它的人吃反伤（反伤本身不会再被反）
      if (!tg.isBase && tg.T.thorns && !src.thorn && from && from.T && from.T.range < 2.5 && this.isAlive(from)) this.hit({ type: tg.type, team: tg.team, thorn: true }, from, amount * tg.T.thorns);
      // 被打了就要还手：哪怕对方站在常规索敌范围之外（比如停在远处轰你的坦克）
      if (from && !tg.target && !tg.T.siege && !tg.T.building && !(tg.squad && tg.squad.march) && this.isAlive(from) && from.team !== tg.team && !this.garrisoned(from) && this.canReach(tg, from, this.rangeOf(tg))) {
        const dd = Math.hypot(from.x - tg.x, from.z - tg.z);
        if (dd < 13) { tg.target = from; tg.lastTg = from; tg.engX = tg.x; tg.engZ = tg.z; tg.leashR = dd + 2.5; }
      }
      // 隔着墙 / 河挨打、自己又够不着：整队绕路过去找它算账，不站着挨打（3 秒内不重复下令；玩家下了“走开”就不管）
      else if (from && !tg.target && !tg.T.siege && !tg.T.building && !(from.T && from.T.fly && !this.antiAir(tg)) && tg.squad && !tg.squad.march && !tg.squad.focus && this.isAlive(from) && from.team !== tg.team && !this.garrisoned(from) && !this.garrisoned(tg)
        && this.time - (tg.squad.chaseT || -9) > 3 && Math.hypot(from.x - tg.x, from.z - tg.z) < 13 && !this.canReach(tg, from, this.rangeOf(tg))) {
        tg.squad.chaseT = this.time;
        const role = tg.squad.role;
        this.orderAttack([tg.squad], from);
        tg.squad.role = role;
      }
      if (tg.hp <= 0) this.kill(tg, src);
    }
  }

  kill(u, src) {
    if (!u.alive) return;
    u.alive = false;
    u.hp = 0;
    this.needClean = true;
    const idx = u.squad.units.indexOf(u);
    if (idx >= 0) u.squad.units.splice(idx, 1);
    if (src) this.stats[u.team].losses++;
    // 炸弹气球：掉下来在地上炸一片
    if (u.T.deathBoom) {
      const B = u.T.deathBoom;
      this.fx.boom(u.x, u.z, u.team);
      for (const o of this.units) if (o.alive && o.team !== u.team && !o.T.fly && !this.garrisoned(o) && Math.hypot(o.x - u.x, o.z - u.z) - o.radius < B.r) this.hit({ type: u.type, team: u.team }, o, B.dmg);
    }
    if (src && (src.team === TEAM.PLAYER || src.team === TEAM.ENEMY)) this.stats[src.team].kills++;
    // 英雄在附近时，敌军的阵亡都会变成英雄经验（联机时红方英雄也一样）
    const gain = u.isHero ? 40 : u.type === 'giant' ? 30 : u.type === 'tank' ? 20 : u.type === 'catapult' ? 14 : u.type === 'cavalry' || u.type === 'guard' ? 6 : 4;
    for (const t of [TEAM.PLAYER, TEAM.ENEMY]) {
      const h = this.side[t].hero;
      if (!src || u.team === t || !h || !h.alive) continue; // 自己散架的纸兵不给经验；敌方英雄同样吃经验升级
      if (Math.hypot(h.x - u.x, h.z - u.z) < 10) this.addHeroXp(t, gain);
    }
    this.fx.death(u.x, u.z, u.team, u.isHero ? 1.2 : u.type === 'tank' ? 0.95 : u.type === 'catapult' ? 0.8 : u.type === 'cavalry' ? 0.46 : 0.3);
    this.sound.play(u.isHero || u.type === 'tank' || u.type === 'catapult' || u.T.building || u.type === 'balloon' ? 'boom' : 'die', u.type === 'tank' ? 0.8 : 0.7);
    if (u.vis) { this.pool.release(u.vis); u.vis = null; }
    if (u.isHero) {
      const S = this.side[u.team];
      S.hero = null;
      if (this.humanHero(u.team)) {
        S.deadT = Math.max(8, u.T.respawn - 6 * (S.up.reborn || 0));
        this.heroEvent(u.team, 'heroDead', { t: S.deadT });
      } else S.deadT = u.T.respawn;
      if (this.hands) this.fillHand(u.team);
    }
    if (!u.squad.units.length) this.squadDirty = true;
  }

  // 英雄事件（阵亡 / 可以重新召唤 / 升级）：蓝方的直接通知本地界面；
  // 联机时红方英雄的事件发给对面那个真人，本地这边换个说法提示一句
  heroEvent(team, name, data = null) {
    if (team === TEAM.PLAYER) { this.emit(name, data); return; }
    if (!this.mp || this.mirror) return;
    this.mpPush({ ev: name, d: data });
    const h = this.side[team].def;
    const text = name === 'heroDead' ? `敌方英雄「${h.name}」倒下了！` : name === 'heroReady' ? `敌方英雄「${h.name}」可以重新召唤了` : `敌方英雄「${h.name}」升到 ${data.level} 级`;
    this.emit(name === 'heroDead' ? 'toast' : 'alert', { text, kind: name === 'heroDead' ? 'me' : 'foe' });
  }

  addHeroXp(team = TEAM.PLAYER, n = 0) {
    if (typeof team !== 'number') { n = team; team = TEAM.PLAYER; }
    const S = this.side[team], b = S.battle;
    if (b.level >= 5) return;
    b.xp += n;
    if (b.xp >= HERO_BATTLE_XP[b.level]) {
      b.level++;
      const h = S.hero;
      if (h && h.alive) {
        h.maxHp = this.maxHpFor(team, 'hero', h.heroId);
        h.hp = Math.min(h.maxHp, h.hp + h.maxHp * 0.25);
        this.fx.ring(h.x, h.z, 2.2, '#f6c445');
        this.fx.label(`英雄升级！Lv.${b.level}`, h.x, 3, h.z, '#9a6b00');
      }
      this.sound.play('levelup');
      this.heroEvent(team, 'heroLevel', { level: b.level });
    }
  }

  // 这位英雄会不会这个技能：大招要点了天赋才会；敌方的英雄大招直接可用
  hasSkill(type, h = null) {
    const hero = h || this.hero;
    const H = hero ? hero.T : this.heroDef;
    if (!H || !H.skills.includes(type)) return false;
    const mine = !hero || this.humanHero(hero.team);
    return !mine || type !== H.skills[2] || (this.side[hero ? hero.team : TEAM.PLAYER].up[type] || 0) > 0;
  }

  /* ---------- 英雄技能用到的几个小工具 ---------- */
  inRadius(o, x, z, r) { return Math.hypot(o.x - x, o.z - z) < r + o.radius * 0.5; }
  inRadiusList(list, x, z, r) { return list.filter(o => this.inRadius(o, x, z, r)); }

  giveShield(o, amount, dur = 6) {
    o.shield = Math.max(o.shield, amount);
    o.shieldT = Math.max(o.shieldT, dur);
    this.fx.ring(o.x, o.z, 0.9, '#9fd0ff', 0.5);
  }

  // 治疗：返回实际回了多少血（满血的不算）
  healUnit(o, amount, show = true) {
    if (!this.isAlive(o) || o.isBase) return 0;
    const real = Math.min(o.maxHp - o.hp, amount);
    if (real < 1) return 0;
    o.hp += real;
    if (show) this.fx.heal(o.x, o.z, Math.round(real));
    return real;
  }

  // 站在敌方胶带上的单位走不快
  heroZoneSpd(u) {
    for (const z of this.zones) if (z.kind === 'glue' && z.team !== u.team && this.inRadius(u, z.x, z.z, z.r)) return 0.5;
    return 1;
  }

  // 技能留下的区域：墨雨（持续伤害）、荧光跑道（加速 + 回血）、满页荧光（持续治疗）；胶带只负责减速
  updateZones(dt) {
    for (let i = this.zones.length - 1; i >= 0; i--) {
      const z = this.zones[i];
      z.t += dt;
      z.acc += dt;
      if (z.kind === 'rain') {
        const tick = z.tick || 0.45;
        while (z.acc >= tick) {
          z.acc -= tick;
          const live = this.isAlive(z.src);
          const src = live ? z.src : { type: 'hero', team: z.team };
          for (const o of this.units) {
            if (!o.alive || o.team === z.team || !this.inRadius(o, z.x, z.z, z.r)) continue;
            this.hit(src, o, z.dmg, live ? z.src : null);
            if (z.stun && o.alive) o.stun = Math.max(o.stun, z.stun); // 千纸鹤：第一下把人啄晕
          }
          const cranes = z.cranes || z.stun > 0;
          z.cranes = cranes;
          z.stun = 0;
          if (!cranes) this.fx.rainDrop(z.x, z.z, z.r); // 千纸鹤有自己的动画，不下铅笔
        }
      } else if (z.kind === 'revive') {
        while (z.acc >= 0.5) {
          z.acc -= 0.5;
          for (const o of this.units) if (o.alive && o.team === z.team && this.inRadius(o, z.x, z.z, z.r)) this.healUnit(o, z.heal);
          this.fx.healSpark(z.x, z.z, z.r);
        }
      } else if (z.kind === 'lane') {
        for (const o of this.units) {
          if (!o.alive || o.team !== z.team) continue;
          if (distToSeg(o.x, o.z, z.x0, z.z0, z.x1, z.z1) < z.w + o.radius) {
            o.hasteT = Math.max(o.hasteT, 0.3);
            if (o.hp < o.maxHp) o.hp = Math.min(o.maxHp, o.hp + 10 * dt);
          }
        }
      }
      if (z.t >= z.dur) this.zones.splice(i, 1);
    }
  }

  // 荧光军医：自己每秒回一点血（自救）；点了「医疗光环」的话，身边的友军也慢慢回血
  updateAuras(dt) {
    // 医疗兵：身边的友军持续回血。一个人同一时刻只吃一份（几个医疗兵站一起不叠加），医疗兵之间可以互相治
    const medics = this.units.filter(u => u.alive && u.type === 'medic');
    if (medics.length) {
      medics.sort((a, b) => b.T.heal - a.T.heal); // 军医长（进化过的）优先
      for (const o of this.units) {
        if (!o.alive || o.hp >= o.maxHp || o.T.building) continue;
        for (const m of medics) {
          if (m === o || m.team !== o.team || (m.x - o.x) ** 2 + (m.z - o.z) ** 2 > m.T.healR * m.T.healR) continue;
          o.hp = Math.min(o.maxHp, o.hp + m.T.heal * dt);
          break;
        }
      }
      this.medicFxT = (this.medicFxT || 0) - dt;
      if (this.medicFxT <= 0) { this.medicFxT = 1.1; for (const m of medics) if (m.squad.units[0] === m) this.fx.healSpark(m.x, m.z, 2.2); }
    }
    for (const t of [TEAM.PLAYER, TEAM.ENEMY]) {
      if (t !== TEAM.PLAYER && !this.mp) continue;
      const S = this.side[t], h = S.hero;
      if (!h || !h.alive || h.heroId !== 'marker') continue;
      if (h.hp < h.maxHp) h.hp = Math.min(h.maxHp, h.hp + 5 * dt);
      // 身边的友军常驻回血；点了「医疗光环」回得更多
      const regen = 4.5 + 1.5 * (S.up.regen || 0);
      for (const o of this.units) {
        if (!o.alive || o.team !== t || o === h || o.hp >= o.maxHp) continue;
        if (Math.hypot(h.x - o.x, h.z - o.z) < 4.5) o.hp = Math.min(o.maxHp, o.hp + regen * dt);
      }
      this.auraFxT -= dt;
      if (this.auraFxT <= 0) { this.auraFxT = 0.7; this.fx.healSpark(h.x, h.z, 4); }
    }
  }

  // 不花墨水地变出一队兵（折纸师的纸兵）。hpMul：生命倍数
  // life：过这么多秒自己散架（不给就一直在）
  summon(team, type, n, x, z, hpMul = 1, life = 0) {
    const p = this.nav.nearestFree(x, z, 12, undefined, undefined, team);
    if (!p) return null;
    const s = new Squad(team, type);
    s.dirX = 0;
    s.dirZ = team === TEAM.PLAYER ? -1 : 1;
    s.dest = { x: p.x, z: p.z };
    this.squads.push(s);
    for (let i = 0; i < n; i++) {
      const u = new Unit(this, team, type, p.x, p.z, s);
      u.maxHp *= hpMul;
      u.hp = u.maxHp;
      if (life) u.life = life + i * 0.15;
      s.units.push(u);
      this.units.push(u);
    }
    this.assignFormation(s);
    s.units.forEach((u, i) => {
      const sl = this.slotOf(u);
      u.x = sl.x;
      u.z = sl.z;
      u.vis.reset(u.x, u.z);
      u.vis.spawn(i * 0.06);
    });
    this.fx.spawnInk(p.x, p.z, team);
    return s;
  }

  // 英雄技能：type 是技能名，(x,z) 是点的目标位置
  // hero 默认是玩家的英雄；敌方英雄由指挥官传入
  castHero(type, x, z, hero = null) {
    const h = hero || this.hero;
    if (this.state !== 'playing' || !h || !h.alive) return false;
    const sd = this.side[h.team], mine = this.humanHero(h.team);
    const cds = sd.skills;
    if (!cds[type] || cds[type].cd > 0 || !this.hasSkill(type, h)) return false;
    const up = sd.up;
    const S = SKILLS[type], dmg = this.dmgOf(h), mult = mine ? this.heroMult(h.team) : 1;
    let dx = x - h.x, dz = z - h.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.01) { dx = h.dirX || 0; dz = h.dirZ || -1; } else { dx /= d; dz /= d; }
    // 点得太远：按最远施法距离算
    if (S.cast > 0 && d > S.cast) { x = h.x + dx * S.cast; z = h.z + dz * S.cast; }
    const foes = this.units.filter(o => o.alive && o.team !== h.team);
    const mates = this.units.filter(o => o.alive && o.team === h.team);
    let cdCut = 0;
    switch (type) {
      case 'erase': {
        // 面前一条带子
        const len = Math.max(2.6, Math.min(7 * (1 + 0.1 * (up.erase || 0)), d + 1));
        const wid = 3.4 * (1 + 0.1 * (up.erase || 0));
        const x0 = h.x + dx * 0.6, z0 = h.z + dz * 0.6, x1 = h.x + dx * len, z1 = h.z + dz * len;
        for (const o of foes) if (distToSeg(o.x, o.z, x0, z0, x1, z1) < wid / 2 + o.radius * 0.5) this.hit(h, o, dmg * 1.5);
        const fb = this.world.bases[1 - h.team];
        if (fb.alive && distToSeg(fb.x, fb.z, x0, z0, x1, z1) < wid / 2 + BASE.radius * 0.8) this.hit(h, fb, dmg * 0.85);
        this.fx.eraser(x0, z0, x1, z1, wid, 0.5);
        this.sound.play('erase');
        this.fx.shake(0.08);
        cdCut = 3 * (up.erase || 0);
        break;
      }
      case 'dash': {
        // 撞到障碍前面为止
        const L = Math.min(9 + 2 * (up.dash || 0), d);
        let ex = h.x, ez = h.z;
        for (let t = 0.5; t <= L; t += 0.4) {
          const nx = h.x + dx * t, nz = h.z + dz * t;
          if (this.nav.blockedAt(nx, nz, h.team)) break;
          ex = nx; ez = nz;
        }
        h.dash = { sx: h.x, sz: h.z, ex, ez, t: 0, T: Math.max(0.08, Math.hypot(ex - h.x, ez - h.z) / 22), hit: new Set(), trail: 0 };
        h.target = null;
        h.atkAnim = -1;
        this.sound.play('dash');
        break;
      }
      case 'staple':
        this.pending.push({ t: 0.6, kind: 'staple', x, z, r: S.r, dmg, team: h.team, src: h });
        this.fx.marker(x, z, '#ee574c', { r: S.r, dur: 0.6, tex: 'ringDash' });
        this.sound.play('click');
        break;
      case 'triple': {
        // 目标附近的敌人由近到远，轮流射；附近没人就射离目标点最近的一个
        const n = 3 + (up.triple || 0);
        let list = foes.filter(o => this.inRadius(o, x, z, S.r)).sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z));
        if (!list.length) {
          let best = null, bd = Infinity;
          for (const o of foes) {
            const dd = Math.hypot(o.x - x, o.z - z);
            if (dd < bd) { bd = dd; best = o; }
          }
          if (best && bd < this.rangeOf(h) + 3) list = [best];
        }
        // 一个敌人都没有、敌堡又在射程里：那就射城堡
        const fb = this.world.bases[1 - h.team];
        if (!list.length && fb.alive && Math.hypot(fb.x - h.x, fb.z - h.z) < this.rangeOf(h) + BASE.radius) list = [fb];
        if (!list.length) return false;
        this.setFace(h, list[0].x - h.x, list[0].z - h.z);
        h.atkAnim = 0;
        h.pendingHit = false; // 只播拉弓的动作，伤害由这几支箭自己结算
        for (let i = 0; i < n; i++) this.pending.push({ t: 0.1 + i * 0.11, kind: 'shot', src: h, tg: list[i % list.length], dmg: dmg * 1.2 });
        this.sound.play('bow', 1);
        break;
      }
      case 'hop': {
        const L = Math.min(6 + 2 * (up.hop || 0), d);
        let ex = h.x, ez = h.z;
        for (let t = 0.4; t <= L; t += 0.3) {
          const nx = h.x + dx * t, nz = h.z + dz * t;
          if (this.nav.blockedAt(nx, nz, h.team)) break;
          ex = nx; ez = nz;
        }
        h.dash = { sx: h.x, sz: h.z, ex, ez, t: 0, T: Math.max(0.1, Math.hypot(ex - h.x, ez - h.z) / 34), hit: new Set(), trail: 0, leap: true };
        h.target = null;
        h.atkAnim = -1;
        h.rageT = 3;
        this.fx.ring(h.x, h.z, 1.2, '#c8f04a', 0.4);
        this.sound.play('dash');
        break;
      }
      case 'rain':
        // 持续伤害：6 秒里每 0.6 秒一下，一共 10 下、合计 170% 攻击（原来是 3 秒 7 下合计 294%，站着的兵两秒就没）。
        // 第一下要等 0.6 秒才落：看到红圈走出去就能少挨大半
        this.zones.push({ kind: 'rain', x, z, r: S.r, t: 0, dur: 6, tick: 0.6, acc: 0, dmg: dmg * 0.17, team: h.team, src: h });
        // 落点圈留满 3 秒：看得清雨下在哪、下到什么时候
        this.fx.area(x, z, S.r, '#2b3f6b', 6, 'soft', 0.5);
        this.fx.marker(x, z, '#ee574c', { r: S.r, dur: 6.2, tex: 'ringDash', from: 0.85 });
        this.sound.play('bow', 0.9);
        break;
      case 'shield': {
        const amount = (160 + 30 * (up.shield || 0)) * mult;
        let n = 0;
        for (const o of mates) if (this.inRadius(o, x, z, S.r)) { this.giveShield(o, amount); n++; }
        if (!n) return false;
        this.fx.ring(x, z, S.r, '#9fd0ff', 0.7);
        this.sound.play('capture');
        break;
      }
      case 'glue': {
        const dur = 4 + (up.glue || 0);
        this.zones.push({ kind: 'glue', x, z, r: S.r, t: 0, dur, team: h.team });
        for (const o of this.inRadiusList(foes, x, z, S.r)) { o.stun = Math.max(o.stun, 1.0); this.hit(h, o, dmg * 0.4); }
        this.fx.area(x, z, S.r, '#f6e9a6', dur, 'splat');
        this.sound.play('blobHit');
        break;
      }
      case 'fortress': {
        const amount = 320 * mult;
        for (const o of mates) if (this.inRadius(o, h.x, h.z, S.r)) this.giveShield(o, o === h ? amount * 1.5 : amount);
        this.fx.ring(h.x, h.z, S.r, '#9fd0ff', 0.8);
        this.fx.burst(h.x, 0.6, h.z, { count: 26, colors: ['#ffffff', '#c9ccd2', '#bfe3ff'], speed: 6, up: 5, size: 0.14, life: 0.9, spread: 0.6 });
        this.fx.shake(0.14);
        this.sound.play('staple');
        break;
      }
      case 'mend': {
        const amount = (175 + 20 * (up.mend || 0)) * mult;
        let done = 0;
        for (const o of mates) if (this.inRadius(o, x, z, S.r)) done += this.healUnit(o, amount);
        if (!done) return false;
        this.fx.ring(x, z, S.r, '#c8f04a', 0.7);
        this.sound.play('pickup');
        break;
      }
      case 'lane': {
        const dur = 5 + (up.lane || 0);
        // 跑道从英雄脚下一直铺到目标点再往前一点
        const reach = Math.min(d, S.cast) + 1.0;
        const x1 = h.x + dx * reach, z1 = h.z + dz * reach;
        this.zones.push({ kind: 'lane', x0: h.x, z0: h.z, x1, z1, w: S.r, t: 0, dur, team: h.team });
        this.fx.lane(h.x, h.z, x1, z1, S.r * 2.2, dur);
        this.sound.play('erase');
        break;
      }
      case 'revive': {
        this.zones.push({ kind: 'revive', x, z, r: S.r, t: 0, dur: 3, acc: 0.5, heal: (90 + 10 * (up.mend || 0)) * mult, team: h.team, src: h });
        // 范围里的敌人全被“划重点”：接下来几秒全队打他们都更疼
        for (const o of foes) {
          if (!this.inRadius(o, x, z, S.r)) continue;
          o.markT = Math.max(o.markT, 6);
          this.fx.ring(o.x, o.z, 0.7, '#c8f04a', 0.6);
        }
        this.fx.area(x, z, S.r, '#c8f04a', 3, 'soft', 0.5);
        this.sound.play('levelup');
        break;
      }
      case 'spin': {
        const r = S.r * (1 + 0.08 * (up.spin || 0));
        for (const o of foes) if (this.inRadius(o, h.x, h.z, r)) this.hit(h, o, dmg * 1.5);
        this.fx.spin(h.x, h.z, r, '#8e6fd8');
        this.fx.shake(0.08);
        this.sound.play('heroSwing');
        cdCut = up.spin || 0;
        break;
      }
      case 'lunge': {
        let ex = h.x, ez = h.z;
        for (let t = 0.4; t <= Math.min(S.cast, d); t += 0.3) {
          const nx = h.x + dx * t, nz = h.z + dz * t;
          if (this.nav.blockedAt(nx, nz, h.team)) break;
          ex = nx; ez = nz;
        }
        h.dash = { sx: h.x, sz: h.z, ex, ez, t: 0, T: Math.max(0.1, Math.hypot(ex - h.x, ez - h.z) / 30), hit: new Set(), trail: 0, leap: true, strike: 2.4 + 0.3 * (up.lunge || 0) };
        h.target = null;
        h.atkAnim = -1;
        this.sound.play('dash');
        break;
      }
      case 'rings':
        [2.6, 4.0, S.r].forEach((r, i) => this.pending.push({ t: 0.05 + i * 0.45, kind: 'pulse', x: h.x, z: h.z, r, dmg: dmg * 1.1, team: h.team, src: h }));
        this.fx.marker(h.x, h.z, '#8e6fd8', { r: S.r, dur: 1.0, tex: 'ringDash' });
        this.sound.play('click');
        break;
      case 'fold': {
        const s = this.summon(h.team, 'sword', 3 + (up.fold || 0), x, z, 0.85 + 0.2 * (up.paper || 0), PAPER_LIFE); // 纸兵的生命是普通剑士的 85%，到时间散架
        if (!s) return false;
        this.fx.foldPop(s.dest.x, s.dest.z);
        this.fx.label('折纸兵！', s.dest.x, 2.6, s.dest.z, TEAM_INFO[h.team].dark);
        this.sound.play('spawn');
        break;
      }
      case 'dart': {
        // 一架大纸飞机沿直线穿过去
        const len = S.cast, wid = 1.9;
        const x1 = h.x + dx * len, z1 = h.z + dz * len;
        for (const o of foes) if (distToSeg(o.x, o.z, h.x, h.z, x1, z1) < wid / 2 + o.radius * 0.6) this.hit(h, o, dmg * (1.7 + 0.2 * (up.dart || 0)));
        const fb = this.world.bases[1 - h.team];
        if (fb.alive && distToSeg(fb.x, fb.z, h.x, h.z, x1, z1) < BASE.radius * 0.8) this.hit(h, fb, dmg);
        this.fx.dart(h.x + dx * 0.8, h.z + dz * 0.8, x1, z1, wid * 0.75);
        this.setFace(h, dx, dz);
        this.sound.play('dash');
        break;
      }
      case 'cranes':
        this.zones.push({ kind: 'rain', x, z, r: S.r, t: 0, dur: 3, acc: 0.45, dmg: dmg * 0.5, stun: 1.0, team: h.team, src: h });
        this.fx.area(x, z, S.r, '#f08a4b', 3, 'soft', 0.32);
        this.fx.cranes(x, z, S.r, 3);
        this.fx.marker(x, z, '#f08a4b', { r: S.r, dur: 3.2, tex: 'ringDash', from: 0.85 });
        this.sound.play('bow', 0.9);
        break;
      default: return false;
    }
    // 施法动作：没在冲刺 / 跳跃的话，朝目标方向挥一下手里的家伙（只播动作，不结算普攻）
    if (!h.dash) {
      if (S.cast > 0 && d > 0.3) { this.setFace(h, dx, dz); h.dirX = dx; h.dirZ = dz; }
      h.atkAnim = 0;
      h.pendingHit = false;
      h.atkCd = Math.max(h.atkCd, h.T.atkAnim);
    }
    this.fx.ring(h.x, h.z, 1.3, h.T.color || '#f6c445', 0.35); // 脚下亮一圈：看得出是谁放的
    const cdv = Math.max(4, S.cd - cdCut);
    cds[type].cd = cdv;
    cds[type].max = cdv; // 界面画冷却条用
    // 放技能也是一种“出手”：潜行的英雄用了技能就暴露
    this.expose(h.squad);
    return true;
  }

  // 对局中点了天赋：光环类的立即生效
  // 天赋直接从 side[t].up 里读（和存档是同一个对象，改了就生效），这里没有要刷新的
  refreshTalents() {}

  /* ================= 联机 ================= */
  // 房主的浏览器跑整局模拟；加入者把自己的指令发过来、收战场快照来显示。
  // 两边都把自己当成蓝方（本地 0 号阵营），网络上的阵营号在收发时对调。

  // 按阵营说话：mine / foe 是站在“这件事发生在谁身上”的角度说的两种措辞。
  // 本地这边按自己的阵营挑一种提示；联机时把另一种措辞发给对面（在对面看来正好相反）
  say(team, mine, foe, kind = '', asAlert = false, snd = null) {
    const flip = k => k === 'me' ? 'foe' : k === 'foe' ? 'me' : k;
    const local = team === TEAM.PLAYER ? mine : foe, remote = team === TEAM.PLAYER ? foe : mine;
    if (local) this.emit(asAlert && team === TEAM.PLAYER ? 'alert' : 'toast', { text: local, kind: asAlert && team === TEAM.PLAYER ? 'foe' : team === TEAM.PLAYER ? kind : flip(kind) });
    if (snd && team === TEAM.PLAYER) this.sound.play(snd);
    if (this.mp && !this.mirror && remote) {
      const alert = asAlert && team !== TEAM.PLAYER;
      this.mpPush({ ev: alert ? 'alert' : 'toast', d: { text: remote, kind: alert ? 'foe' : team === TEAM.PLAYER ? flip(kind) : kind }, snd: snd ? (team === TEAM.PLAYER ? 'lost' : 'capture') : undefined });
    }
  }

  // 一条要发给对面的消息（跟着下一次快照一起发）
  mpPush(ev) { if (this.mpEvents) this.mpEvents.push(ev); }

  /* ---------- 房主 ---------- */
  // 开始录制的准备：把特效和音效的调用录下来转发给对面
  startMpHost(send) {
    if (this.mpWrapped) this.stopMp(); // 再来一局：先把上一局的录制拆掉
    this.mpSend = send;
    this.mpEvents = [];
    this.mpRec = { on: false, depth: 0 };
    this.mpWrapped = [];
    const rec = this.mpRec, wrap = (obj, names, tag) => {
      for (const k of names) {
        const orig = obj[k];
        if (typeof orig !== 'function') continue;
        obj[k] = (...args) => {
          // 只录最外层的调用（boom 内部还会调 burst，不然对面会放两遍）
          const top = rec.on && rec.depth === 0;
          if (top) { rec.depth++; const a = mpSerArgs(args); rec.depth--; if (a) this.mpEvents.push({ [tag]: tag === 'fx' ? [k, a] : a }); }
          return orig.apply(obj, args);
        };
        this.mpWrapped.push([obj, k, orig]);
      }
    };
    wrap(this.fx, MP_FX_NAMES, 'fx');
    wrap(this.sound, ['play'], 'snd');
  }

  // 联机结束：拆掉录制，把加入者那边改掉的指令函数恢复成原来的
  stopMp() {
    for (const [obj, k, orig] of this.mpWrapped || []) obj[k] = orig;
    this.mpWrapped = null;
    this.mpEvents = null;
    this.mpRec = null;
    for (const k of MP_GUEST_OVERRIDES) if (Object.prototype.hasOwnProperty.call(this, k)) delete this[k];
    this.unitById = this.squadById = null;
  }

  // 房主：执行对面（红方）发来的指令。只认作用于红方部队的命令，做不做得到由游戏规则决定
  applyRemote(m) {
    if (!this.mp || this.mirror || this.state !== 'playing' || !m || typeof m.op !== 'string') return;
    const E = TEAM.ENEMY, g = this;
    const squads = (Array.isArray(m.s) ? m.s : []).map(id => this.squads.find(s => s.id === id)).filter(s => s && s.team === E && s.units.length);
    const num = v => (typeof v === 'number' && isFinite(v) ? v : 0);
    const deny = msg => this.mpPush({ ev: 'deny', d: { msg } });
    switch (m.op) {
      case 'move': if (squads.length) this.orderMove(squads, num(m.x), num(m.z)); break;
      case 'attack': {
        const tg = this.remoteTarget(m.tg);
        if (squads.length && tg && this.isAlive(tg) && tg.team !== E) this.orderAttack(squads, tg);
        break;
      }
      case 'garrison': if (squads.length) this.orderGarrison(squads, this.world.bases[E]); break;
      case 'sneak': for (const s of squads) s.sneak = !!m.on; break;
      case 'deploy':
        if (!UNIT_TYPES.includes(m.type)) break;
        if (!this.canBuy(E, m.type)) deny(this.cooldown[E][m.type] > 0 ? '这一队还在画，稍等一下' : '墨水不够');
        else if (!this.canDeploy(E, num(m.x), num(m.z), m.type)) deny('只能画在自己的蓝色虚线圈里');
        else { const s = this.spawnSquad(E, m.type, num(m.x), num(m.z)); if (s && this.onRemotePlaced) this.onRemotePlaced(s, num(m.x), num(m.z)); }
        break;
      case 'hero':
        {
          const hid = typeof m.id === 'string' && HEROES[m.id] ? m.id : null;
          if (!this.canSummonHero(E, hid)) deny(this.heroDecks[E] && !this.inHand(E, heroCard(hid || this.side[E].heroId)) ? '这位英雄的牌不在手里' : this.side[E].deadT > 0 ? '英雄正在复活，稍等一下' : `召唤英雄需要 ${this.side[E].def.cost} 墨水`);
          else if (!this.canDeploy(E, num(m.x), num(m.z))) deny('英雄只能召唤在自己的蓝色虚线圈里');
          else { const h = this.spawnHero(E, num(m.x), num(m.z), hid); if (h && this.onRemotePlaced) this.onRemotePlaced(h.squad, num(m.x), num(m.z)); }
        }
        break;
      case 'reroll': if (!this.reroll(E)) deny(`转运要 ${LUCK.reroll} 墨水`); break;
      case 'tech': if (typeof m.key === 'string' && TECHS[m.key]) this.buyTech(E, m.key); break;
      case 'cast': if (typeof m.type === 'string' && SKILLS[m.type]) this.castHero(m.type, num(m.x), num(m.z), this.aiHero); break;
    }
  }

  // 对面发来的目标：{ u: 单位编号 } 或 { b: 这边的阵营号（城堡） }
  remoteTarget(tg) {
    if (!tg || typeof tg !== 'object') return null;
    if (tg.u !== undefined) return this.units.find(u => u.id === tg.u) || null;
    if (tg.b === 0 || tg.b === 1) return this.world.bases[tg.b];
    return null;
  }

  // 把这一刻的战场打包（二进制），对面收到后直接照着画
  encodeSnapshot() {
    const w = new MpWriter(64 * 1024), S = this.side[1], F = this.side[0];
    const heroIdx = id => Math.max(0, MP_HEROES.indexOf(id));
    w.u8(1);
    w.f32(this.time);
    w.f32(this.ink[1]); w.f32(this.ink[0]);
    w.u8(Math.min(255, Math.round(this.income[1] * 10))); w.u8(Math.min(255, Math.round(this.income[0] * 10)));
    for (const k of UNIT_TYPES) w.u16(Math.min(65535, Math.round(this.cooldown[1][k] * 100)));
    for (const t of [1, 0]) for (const k of ['atk', 'hp', 'spd']) w.u8(this.tech[t][k]);
    w.u16(this.stats[1].kills); w.u16(this.stats[1].losses); w.u16(this.stats[0].kills); w.u16(this.stats[0].losses); w.f32(this.stats[1].spent);
    w.f32(S.battle.xp); w.u8(S.battle.level); w.f32(S.deadT); w.u8(S.spawned ? 1 : 0); w.u8(S.hero ? 1 : 0);
    for (const k of MP_SKILLS) { const c = S.skills[k] || { cd: 0, max: 0 }; w.u16(Math.min(65535, Math.round(c.cd * 100))); w.u16(Math.min(65535, Math.round((c.max || 0) * 100))); }
    w.u8(F.battle.level); w.u8(F.hero ? 1 : 0);
    for (const b of [this.world.bases[1], this.world.bases[0]]) {
      w.f32(Math.max(0, b.hp)); w.f32(Math.max(0, b.shell)); w.u8(b.alive ? 1 : 0); w.u8(b.shellAlive ? 1 : 0); w.f32(b.cannon.rotation.y);
    }
    for (const p of this.world.pots) { w.i8(Math.max(-127, Math.min(127, Math.round(p.cap * 127)))); w.i8(p.owner); }
    // 事件：提示、录下来的特效和音效、新飞的弹道
    const evs = this.mpEvents.splice(0);
    // 对面那个人的手牌、金卡、下一张、三路状态：变了才发
    const HD = this.hands[1];
    if (HD) {
      const hud = { h: HD.hand, g: [...HD.gold], n: this.nextCard(1), l: this.foeLanes || null };
      const key = JSON.stringify(hud);
      if (key !== this.hudSent) { this.hudSent = key; evs.push({ hud }); }
    }
    for (const p of this.projectiles) {
      if (!p.fresh) continue;
      p.fresh = false;
      const tg = p.tg ? (p.tg.isBase ? { b: p.tg.team } : { u: p.tg.id }) : null;
      evs.push({ proj: [p.kind, p.team, r3(p.sx), r3(p.sy), r3(p.sz), r3(p.ax !== undefined ? p.ax : p.lx), r3(p.az !== undefined ? p.az : p.lz), r3(p.T), r3(p.h), tg] });
    }
    w.json(evs);
    const list = this.units.filter(u => u.alive);
    w.u16(list.length);
    for (const u of list) {
      const type = UNIT_TYPES.indexOf(u.type), sq = u.squad;
      w.u32(u.id); w.u32(sq.id);
      w.u8((flipTeam(u.team) << 7) | (u.isHero ? 127 : type)); w.u8(u.isHero ? heroIdx(u.heroId) : 200 + (sq.star || 1)); // 最高位是阵营，低 7 位是兵种（127 = 英雄） // 阵营号按对面（收快照的人）的视角发
      w.i16(Math.round(u.x * 100)); w.i16(Math.round(u.z * 100));
      w.u16(Math.min(65535, Math.round(Math.max(0, u.hp) * 10))); w.u16(Math.min(65535, Math.round(u.maxHp * 10)));
      w.u8(Math.max(0, Math.min(255, Math.round(u.move * 255))));
      w.i8(u.atkAnim < 0 ? -1 : Math.min(100, Math.round(u.atkAnim * 100)));
      w.u8((u.stun > 0 ? 1 : 0) | (u.shield > 0 ? 2 : 0) | (u.markT > 0 ? 4 : 0) | (this.sneaking(u) ? 8 : 0) | (u.dash ? 16 : 0) | (u.dash && u.dash.leap ? 32 : 0) | (sq.sneak ? 64 : 0));
      w.i8(Math.round((u.dirX || 0) * 127)); w.i8(Math.round((u.dirZ || 0) * 127));
    }
    return w.take();
  }

  /* ---------- 加入者 ---------- */
  // 镜像模式：指令不在这里执行，改成发给房主
  startMpGuest(send) {
    const g = this, ids = list => toArray(list).filter(s => s.team === TEAM.PLAYER && s.units.length).map(s => s.id);
    const enc = tg => !tg ? null : tg.isBase ? { b: 1 - tg.team } : { u: tg.id };
    const x = v => Math.round(v * 100) / 100;
    this.unitById = new Map();
    this.squadById = new Map();
    this.mpSend = send;
    this.hit = () => {};
    this.damageBase = () => {};
    this.orderMove = (list, px, pz) => { for (const s of toArray(list)) if (s.team === TEAM.PLAYER) s.dest = { x: px, z: pz }; send({ op: 'move', s: ids(list), x: x(px), z: x(pz) }); };
    this.orderAttack = (list, tg) => send({ op: 'attack', s: ids(list), tg: enc(tg) });
    this.orderGarrison = list => send({ op: 'garrison', s: ids(list) });
    this.toggleSneak = (list) => {
      const l = toArray(list).filter(s => s.units.length);
      if (!l.length || this.state !== 'playing') return false;
      const on = l.some(s => !s.sneak);
      for (const s of l) { s.sneak = on; if (on) s.exposeT = 0; }
      send({ op: 'sneak', s: ids(l), on });
      return on;
    };
    this.spawnSquad = (team, type, px, pz) => { send({ op: 'deploy', type, x: x(px), z: x(pz) }); if (!this.firstSpawn) { this.firstSpawn = true; this.emit('firstSpawn'); } return null; };
    this.spawnHero = (team, px, pz, id) => { send({ op: 'hero', x: x(px), z: x(pz), id: id || this.heroId }); if (!this.firstSpawn) { this.firstSpawn = true; this.emit('firstSpawn'); } return null; };
    this.buyTech = (team, key) => { send({ op: 'tech', key }); return false; };
    // 手牌由房主说了算：这边不自己抽牌，转运发给房主；英雄卡能不能出只看牌在不在手里，墨水够不够让房主判
    this.reroll = () => { if (this.ink[0] < LUCK.reroll) return false; send({ op: 'reroll' }); return true; };
    this.fillHand = () => {};
    this.nextCard = () => this.remoteNext || null;
    this.canSummonHero = (team, id) => this.state === 'playing' && !(this.hero && this.hero.alive) && (!this.heroDeck || this.inHand(0, heroCard(id || this.heroId)));
    this.castHero = (type, px, pz) => { send({ op: 'cast', type, x: x(px), z: x(pz) }); return true; };
  }

  // 收到房主的快照：照着改自己的战场
  applySnapshot(buf) {
    const r = new MpReader(buf), g = this;
    if (r.u8() !== 1) return;
    this.time = r.f32();
    this.ink[0] = r.f32(); this.ink[1] = r.f32();
    this.income[0] = r.u8() / 10; this.income[1] = r.u8() / 10;
    for (const k of UNIT_TYPES) this.cooldown[0][k] = r.u16() / 100;
    for (const t of [0, 1]) for (const k of ['atk', 'hp', 'spd']) this.tech[t][k] = r.u8();
    this.stats[0].kills = r.u16(); this.stats[0].losses = r.u16(); this.stats[1].kills = r.u16(); this.stats[1].losses = r.u16(); this.stats[0].spent = r.f32();
    const S = this.side[0];
    S.battle.xp = r.f32(); S.battle.level = r.u8(); S.deadT = r.f32(); S.spawned = r.u8() === 1; r.u8();
    for (const k of MP_SKILLS) { const c = S.skills[k] || (S.skills[k] = { cd: 0 }); c.cd = r.u16() / 100; c.max = r.u16() / 100; }
    this.side[1].battle.level = r.u8(); r.u8();
    for (const b of this.world.bases) {
      const hp = r.f32(), shell = r.f32(), alive = r.u8() === 1, shellAlive = r.u8() === 1, aim = r.f32();
      if (!alive && b.alive) { b.alive = false; this.world.explodeBase(b.team); }
      b.hp = hp;
      if (!shellAlive && b.shellAlive) this.breakShellVisual(b);
      b.shell = shellAlive ? shell : 0;
      if (shellAlive && shell < b.shell - 0.5) b.onHit();
      b.shellAlive = shellAlive;
      if (shellAlive) b.cannon.rotation.y = aim;
    }
    for (const p of this.world.pots) { p.cap = -r.i8() / 127; p.owner = flipTeam(r.i8()); p.sync(); }
    // 事件先读出来（编码顺序如此），等单位都对上了再放
    const evs = r.json();
    // 单位
    const n = r.u16(), seen = new Set();
    for (let i = 0; i < n; i++) {
      const id = r.u32(), sid = r.u32(), code = r.u8(), heroIdx = r.u8(), px = r.i16() / 100, pz = r.i16() / 100, hp = r.u16() / 10, maxHp = r.u16() / 10;
      const move = r.u8() / 255, atk = r.i8(), flags = r.u8(), dirX = r.i8() / 127, dirZ = r.i8() / 127;
      seen.add(id);
      let u = this.unitById.get(id);
      if (!u) {
        const team = code >> 7, type = code & 127, typeName = type === 127 ? 'hero' : UNIT_TYPES[type], heroId = type === 127 ? MP_HEROES[heroIdx] : null;
        let sq = this.squadById.get(sid);
        if (!sq) { sq = new Squad(team, typeName, sid); this.squadById.set(sid, sq); this.squads.push(sq); }
        u = new Unit(this, team, typeName, px, pz, sq, heroId, id);
        u.x = px; u.z = pz; u.maxHp = maxHp;
        sq.units.push(u); this.units.push(u); this.unitById.set(id, u);
        u.vis.spawn(0.05);
      }
      // 星级（非英雄的第二个字节是 200 + 星级）：个头、进化后的数值表跟着变
      const star = u.isHero ? 0 : heroIdx - 200;
      if (star >= 1 && star <= STAR_MAX && u.starSeen !== star) { u.starSeen = star; u.squad.star = star; u.T = evoStats(u.type, star); u.vis.big = STAR.size[star - 1]; u.vis.starN = star; u.vis.spawnT = 0; }
      u.tx = px; u.tz = pz; u.hp = hp; u.maxHp = maxHp; u.move = move; u.speedNow = move * u.T.speed;
      u.atkAnim = atk < 0 ? -1 : atk / 100;
      u.stun = flags & 1 ? 0.3 : 0; u.shield = flags & 2 ? 1 : 0; u.shieldT = 0.3; u.markT = flags & 4 ? 0.5 : 0;
      u.dash = flags & 16 ? { leap: !!(flags & 32) } : null;
      u.dirX = dirX; u.dirZ = dirZ;
      this.setFace(u, dirX, dirZ);
      u.squad.sneak = !!(flags & 64);
      u.squad.exposeT = flags & 8 ? 0 : 1;
    }
    for (const [id, u] of [...this.unitById]) if (!seen.has(id)) this.removeMirrored(u);
    this.side[0].hero = this.units.find(u => u.alive && u.isHero && u.team === TEAM.PLAYER) || null;
    this.side[1].hero = this.units.find(u => u.alive && u.isHero && u.team === TEAM.ENEMY) || null;
    // 事件
    for (const e of evs) this.applyRemoteEvent(e);
  }

  removeMirrored(u) {
    u.alive = false;
    const i = u.squad.units.indexOf(u);
    if (i >= 0) u.squad.units.splice(i, 1);
    if (!u.squad.units.length) {
      this.squads.splice(this.squads.indexOf(u.squad), 1);
      this.squadById.delete(u.squad.id);
      this.selected.delete(u.squad);
    }
    this.units.splice(this.units.indexOf(u), 1);
    this.unitById.delete(u.id);
    if (u.vis) { this.pool.release(u.vis); u.vis = null; }
    this.emit('select');
  }

  // 房主发来的事件：提示、特效、音效、弹道
  applyRemoteEvent(e) {
    if (e.hud) {
      const H = this.hands[0] || (this.hands[0] = { hand: [], queue: [], gold: new Set() });
      H.hand = Array.isArray(e.hud.h) ? e.hud.h : []; H.gold = new Set(e.hud.g || []); H.queue = e.hud.n ? [e.hud.n] : [];
      this.remoteNext = e.hud.n || null;
      this.remoteLanes = e.hud.l || null;
      return;
    }
    if (e.proj) {
      const [kind, team, sx, sy, sz, ax, az, T, h, tg] = e.proj, lt = flipTeam(team);
      if (kind === 'arrow' || kind === 'blob' || kind === 'shell' || kind === 'plane') {
        const p = this.newProj(kind, lt);
        p.sx = sx; p.sy = sy; p.sz = sz; p.T = T; p.h = h; p.lx = ax; p.lz = az; p.ax = ax; p.az = az;
        p.tg = tg && tg.u !== undefined ? this.unitById.get(tg.u) || null : tg && tg.b !== undefined ? this.world.bases[flipTeam(tg.b)] : null;
        p.dmg = 0;
      }
      return;
    }
    if (e.fx) {
      const fn = this.fx[e.fx[0]];
      if (typeof fn !== 'function') return;
      const ti = MP_FX_TEAM[e.fx[0]];
      const args = e.fx[1].map((a, i) => mpDeserArg(a, this)).map((a, i) => i === ti ? flipTeam(a) : mpFlipColor(a));
      if (!args.includes(MP_MISSING)) fn.apply(this.fx, args);
      return;
    }
    if (e.ev) {
      if (e.snd) this.sound.play(e.snd);
      const name = e.ev === 'deny' ? 'toast' : e.ev;
      this.emit(name, e.ev === 'deny' ? { text: (e.d && e.d.msg) || '做不了', kind: 'warn' } : e.d);
      return;
    }
    if (e.snd) this.sound.play(e.snd[0], e.snd[1]);
  }

  // 加入者每帧：单位位置平滑地追上最近一次快照；弹道照常飞
  updateMirror(dt) {
    const k = 1 - Math.exp(-dt * 14);
    for (const u of this.units) { u.x += (u.tx - u.x) * k; u.z += (u.tz - u.z) * k; }
    this.time += dt;
    this.updateProjectiles(dt);
  }

  // 外壳塌落的画面（规则不在这里算）
  breakShellVisual(b) {
    b.breakShell();
    this.nav.openCastle(b.team);
  }

  endGame(winner) {
    if (this.state !== 'playing') return;
    this.state = 'over';
    this.world.explodeBase(1 - winner);
    const b = this.world.bases[1 - winner];
    for (let i = 0; i < 4; i++) this.fx.boom(b.x + (Math.random() - 0.5) * 5, b.z + (Math.random() - 0.5) * 5, winner);
    this.sound.play('boom', 1);
    this.emit('gameover', { winner });
  }

  updateBases(dt) {
    for (const b of this.world.bases) {
      // 外壳破了箭塔就没了
      if (!b.alive || !b.shellAlive) continue;
      b.towerCd -= dt;
      if (b.towerCd > 0) continue;
      // 先找射程里的英雄；没有英雄才打最近的单位（英雄躲在士兵后面拆家时，箭塔专门点名他）
      let best = null, bd = Infinity, hero = null, hd = Infinity;
      for (const u of this.units) {
        if (!u.alive || u.team === b.team) continue;
        if (this.sneaking(u)) continue; // 潜行的部队，箭塔看不见
        const d = Math.hypot(u.x - b.towerX, u.z - b.towerZ) - u.radius;
        // 射程里的都打；正在打这座城堡的远程兵（弓手、法师、坦克、英雄）站得再偏也够得着，不能白挨打。投石车射程更远，照旧够不着
        if (d >= BASE.towerRange && !(u.target === b && this.edgeDist(u, b) <= BASE.returnRange)) continue;
        if (u.isHero && d < hd) { hd = d; hero = u; }
        if (d < bd) { bd = d; best = u; }
      }
      if (hero) best = hero;
      if (!best) continue;
      // 残血时箭塔拼死抵抗，射速更快
      b.towerCd = b.shell < b.maxShell * BASE.lastStand ? BASE.towerInterval * 0.55 : BASE.towerInterval;
      b.aimAt(best.x, best.z);
      const p = this.newProj('blob', b.team);
      p.sx = b.towerX; p.sy = b.towerY; p.sz = b.towerZ;
      p.ax = best.x + best.vx * 0.25; p.az = best.z + best.vz * 0.25;
      p.tg = best; p.dmg = BASE.towerDmg;
      const dist = Math.hypot(p.ax - p.sx, p.az - p.sz);
      p.T = clamp(dist / 15, 0.25, 0.6);
      p.h = 1.0 + dist * 0.04;
      this.sound.play('cannon', 0.5);
    }
  }

  updatePots(dt) {
    const r2 = ECON.capRadius * ECON.capRadius;
    for (const pot of this.world.pots) {
      let nb = 0, nr = 0;
      for (const u of this.units) {
        if (!u.alive || u.T.fly || u.T.building) continue; // 天上飞的和建筑占不了瓶子
        const dx = u.x - pot.x, dz = u.z - pot.z;
        if (dx * dx + dz * dz <= r2) { if (u.team === 0) nb++; else nr++; }
      }
      const prev = pot.owner;
      const step = dt / ECON.capTime;
      if (nb > 0 && nr === 0) pot.cap = Math.min(1, pot.cap + step);
      else if (nr > 0 && nb === 0) pot.cap = Math.max(-1, pot.cap - step);
      else if (nb === 0 && nr === 0 && Math.abs(pot.cap) < 0.999) pot.cap -= Math.sign(pot.cap) * Math.min(Math.abs(pot.cap), step * 0.6);
      if (pot.cap >= 0.999) pot.owner = 0;
      else if (pot.cap <= -0.999) pot.owner = 1;
      else if (Math.abs(pot.cap) < 0.5) pot.owner = -1;
      if (pot.owner >= 0) pot.stash = Math.min(ECON.stashMax, pot.stash + ECON.stashRate * dt);
      // 从对手手里抢过来的瓶子：里面攒的墨水归自己
      let loot = 0;
      if (pot.owner !== prev && pot.owner >= 0) {
        if (pot.lastOwner === 1 - pot.owner) { loot = Math.round(pot.stash); this.ink[pot.owner] += loot; }
        pot.stash = 0;
        pot.lastOwner = pot.owner;
      }
      if (pot.owner !== prev) {
        pot.sync();
        const T = TEAM_INFO[Math.max(0, pot.owner)];
        this.fx.marker(pot.x, pot.z, pot.owner < 0 ? '#8a8f9c' : T.main, { r: ECON.capRadius, dur: 1.1, tex: 'ringSketch' });
        if (pot.owner >= 0) {
          const got = loot ? `抢到墨水瓶！缴获 ${loot} 墨水` : '占领墨水瓶';
          if (this.mp) this.say(pot.owner, got, loot ? `敌军抢走了墨水瓶和里面的 ${loot} 墨水` : '敌军占领了墨水瓶', 'me', false, 'capture');
          else {
            this.fx.label(pot.owner === 0 ? got : loot ? `敌军抢走 ${loot} 墨水` : '敌军占领了墨水瓶', pot.x, 3.2, pot.z, T.dark);
            this.sound.play(pot.owner === 0 ? 'capture' : 'lost');
          }
        }
      } else pot.sync();
    }
  }

  /* ---------- 每帧把逻辑状态同步给木偶 ---------- */
  updateVisuals(dt, cam) {
    const L = this.layers, time = this.time, cp = cam.pos;
    L.begin();
    // 克制提示看的是哪些兵种：正要出的那一种（previewType），否则是选中的部队
    const mine = this.previewType ? [this.previewType] : [...new Set([...this.selected].filter(s => s.units.length && s.type !== 'hero').map(s => s.type))];
    for (const u of this.units) {
      if (!u.alive || !u.vis) continue;
      const sel = this.selected.has(u.squad);
      const sp = u.vis.spec;
      // 潜行中的人变成深色的影子，脚下有一圈灰环
      const ghost = this.sneaking(u) ? 1 : 0;
      u.hidden = !!ghost && this.hiddenFromPlayer(u);
      if (u.hidden) { u.vis.animate(dt, { x: u.x, z: u.z, hidden: true }); continue; }
      const fly = u.T.fly ? 2.3 + Math.sin(time * 2.4 + u.id) * 0.18 : 0;
      const gy = fly ? 0 : this.world.groundY(u.x, u.z); // 站在纸山上时连同影子一起抬高
      u.vis.animate(dt, {
        x: u.x, y: gy + fly, z: u.z, camX: cp.x, camZ: cp.z, face: u.face, move: u.move, attack: u.atkAnim,
        stretch: cam.stretch, time, speed: u.speedNow, showHp: u.hp < u.maxHp, frac: u.hp / u.maxHp,
        stun: u.stun, dash: !!u.dash, leap: !!(u.dash && u.dash.leap), ghost,
      });
      const yaw = u.vis.root.rotation.y;
      // 马蹄和履带扬起的纸屑（只是画面效果；联机时不录下来发给对面）
      if (!this.mp && u.speedNow > 1.2 && (u.type === 'cavalry' || u.type === 'tank' || u.type === 'catapult') && Math.random() < dt * (u.type === 'cavalry' ? 7 : 4)) {
        this.fx.burst(u.x - u.dirX * 0.6, gy + 0.08, u.z - u.dirZ * 0.6, { count: 1, colors: ['#f3efe4', '#e2dccb'], speed: 0.8, up: 1.4, size: 0.1, life: 0.5, spread: 0.3 });
      }
      L.addShadow(u.x, u.z, yaw, sp.shadow[0], sp.shadow[1], gy + 0.026);
      if (sel) L.addRing(u.x, u.z, yaw, sp.ringR, gy + 0.05);
      if (ghost) L.addSneak(u.x, u.z, yaw, sp.ringR * 1.12);
      if (u.stun > 0) L.addStun(u.x, u.z, yaw, sp.ringR * 0.9, gy + 0.06);
      if (u.shield > 0) L.addShield(u.x, u.z, yaw, sp.ringR * 1.2);
      if (u.markT > 0) L.addMark(u.x, u.z, yaw, sp.ringR * 0.85);
      if (mine.length && u.team !== TEAM.PLAYER && !u.isHero && !ghost) {
        if (mine.some(t => beats(t, u.type))) L.addAdv(u.x, u.z, yaw + time * 0.8, sp.ringR * 1.05, gy + 0.062);
        else if (mine.some(t => beats(u.type, t))) L.addDis(u.x, u.z, yaw - time * 0.8, sp.ringR * 1.05, gy + 0.062);
      }
    }
    L.commit();
    this.pool.upload(this.units);
    for (const b of this.world.bases) if (b.alive) this.syncBaseHp(b);
  }
}
