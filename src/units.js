// 纸片木偶。每个部件是一张手绘贴图平面，按关节分层叠放，用程序动画摆姿势。
// 所有部件在贴图里都朝右（+X）；朝左时把整体沿 X 镜像即可。
//
// 渲染方式：木偶本身只是一棵不带几何体的节点树；每个「兵种 × 阵营 × 部件」对应一个 InstancedMesh，
// 每帧把各单位的节点矩阵写进去。所以不管场上有一百还是一千个兵，draw call 都只有几十次。
import * as THREE from 'three';
import { Pen, makeCanvas, canvasTexture } from './art.js';
import { TEAM_INFO, INK } from './config.js';
import { BOSS_LOOKS } from './bossart.js';

const PX = 150; // 每个世界单位对应的像素
const PAD = 8; // 贴图四周留白（像素），给出界的线条用
const SCALE0 = 1.22; // 木偶整体比碰撞体积画得大一些，默认视角下更容易看清
let SCALE = SCALE0;
// 小屏幕（手机）上再放大一些
export function setUnitScale(k) { SCALE = SCALE0 * k; }
const SKIN = '#fbdcb4';
const BOOT = '#6b4a34';
const GOLD = '#f6c445';
const STEEL = '#e2e7ee';
const WOODC = '#a8763f';
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const WHITE = new THREE.Color(1, 1, 1);

// 纸片木偶的材质。朝左的单位是靠“镜像缩放”实现的，实例化后三角形的绕序会跟着翻转，
// three 的双面光照会把法线翻到背面 —— 单位就会发暗。木偶永远正对镜头，
// 所以这里直接去掉“按绕序翻法线”的那一步。
// 注意：onBeforeCompile 拿到的是还没展开 #include 的源码，直接替换代码段里的文字匹配不到，
// 必须替换 #include 这一行本身（把改过的代码段填进去）。
function billboardMaterial(opts) {
  const m = new THREE.MeshLambertMaterial(opts);
  m.onBeforeCompile = sh => {
    const chunk = THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', 'normal *= 1.0;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', chunk);
  };
  m.customProgramCacheKey = () => 'paper-billboard-v2';
  return m;
}

const SPEC = {
  sword: { bodyY: 0.56, hpY: 1.9, ringR: 0.8, shadow: [1.5, 0.95], barW: 1.0 },
  archer: { bodyY: 0.56, hpY: 1.9, ringR: 0.8, shadow: [1.5, 0.95], barW: 1.0 },
  cavalry: { bodyY: 0, hpY: 2.9, ringR: 1.4, shadow: [3.0, 1.5], barW: 1.6 },
  tank: { bodyY: 0, hpY: 1.68, ringR: 1.8, shadow: [3.2, 1.8], barW: 1.7 },
  guard: { bodyY: 0.56, hpY: 1.95, ringR: 0.9, shadow: [1.7, 1.0], barW: 1.1 },
  medic: { bodyY: 0.56, hpY: 1.95, ringR: 0.8, shadow: [1.5, 0.95], barW: 1.0 },
  catapult: { bodyY: 0, hpY: 2.15, ringR: 1.6, shadow: [2.9, 1.6], barW: 1.5 },
  mage: { bodyY: 0.56, hpY: 2.15, ringR: 0.8, shadow: [1.5, 0.95], barW: 1.0 },
  bomber: { bodyY: 0.56, hpY: 1.9, ringR: 0.8, shadow: [1.5, 0.95], barW: 1.0 },
  plane: { bodyY: 0, hpY: 1.1, ringR: 0.9, shadow: [1.5, 0.9], barW: 1.0, prop: 'fly' },
  balloon: { bodyY: 0, hpY: 3.0, ringR: 1.5, shadow: [2.4, 1.5], barW: 1.6, prop: 'fly' },
  tower: { bodyY: 0, hpY: 3.1, ringR: 1.6, shadow: [2.6, 1.6], barW: 1.6, prop: 'still' },
  hut: { bodyY: 0, hpY: 2.5, ringR: 1.7, shadow: [3.0, 1.8], barW: 1.6, prop: 'still' },
  scout: { bodyY: 0.56, hpY: 1.85, ringR: 0.75, shadow: [1.4, 0.9], barW: 0.9 },
  giant: { bodyY: 0, hpY: 3.5, ringR: 1.8, shadow: [3.0, 1.9], barW: 2.0, prop: 'walk' },
  // 英雄：木偶类型是「hero_名字」
  hero_knight: { bodyY: 0.6, hpY: 2.75, ringR: 1.0, shadow: [1.9, 1.15], barW: 1.5 },
  hero_ruler: { bodyY: 0.6, hpY: 2.75, ringR: 0.9, shadow: [1.7, 1.1], barW: 1.5 },
  hero_tape: { bodyY: 0.6, hpY: 2.8, ringR: 1.1, shadow: [2.1, 1.25], barW: 1.6 },
  hero_marker: { bodyY: 0.6, hpY: 2.75, ringR: 0.95, shadow: [1.8, 1.15], barW: 1.5 },
  hero_compass: { bodyY: 0.6, hpY: 2.7, ringR: 0.95, shadow: [1.8, 1.1], barW: 1.5 },
  hero_origami: { bodyY: 0.6, hpY: 2.8, ringR: 0.9, shadow: [1.7, 1.1], barW: 1.5 },
};

const PORTRAIT_BOX = {
  sword: { x0: -0.62, x1: 1.12, y0: -0.04, y1: 1.78, s: 118 },
  archer: { x0: -0.62, x1: 1.12, y0: -0.04, y1: 1.78, s: 118 },
  cavalry: { x0: -1.3, x1: 2.7, y0: -0.05, y1: 2.55, s: 64 },
  tank: { x0: -1.38, x1: 1.46, y0: -0.04, y1: 1.52, s: 96 },
  hero_knight: { x0: -0.95, x1: 2.25, y0: -0.05, y1: 2.6, s: 80 },
  hero_ruler: { x0: -1.0, x1: 1.75, y0: -0.05, y1: 2.75, s: 82 },
  hero_tape: { x0: -1.35, x1: 1.95, y0: -0.05, y1: 2.7, s: 76 },
  hero_marker: { x0: -1.0, x1: 1.95, y0: -0.05, y1: 2.65, s: 82 },
  hero_compass: { x0: -1.1, x1: 1.9, y0: -0.05, y1: 2.65, s: 82 },
  hero_origami: { x0: -1.0, x1: 1.8, y0: -0.05, y1: 2.75, s: 82 },
  guard: { x0: -0.78, x1: 1.12, y0: -0.04, y1: 1.82, s: 114 },
  mage: { x0: -0.7, x1: 1.1, y0: -0.04, y1: 2.05, s: 104 },
  bomber: { x0: -0.62, x1: 1.12, y0: -0.04, y1: 1.82, s: 116 },
  plane: { x0: -1.05, x1: 1.15, y0: -0.3, y1: 1.0, s: 110 },
  balloon: { x0: -1.0, x1: 1.0, y0: -0.1, y1: 2.9, s: 70 },
  tower: { x0: -1.1, x1: 1.1, y0: -0.05, y1: 2.9, s: 70 },
  hut: { x0: -1.4, x1: 1.4, y0: -0.05, y1: 2.35, s: 84 },
  scout: { x0: -0.62, x1: 1.12, y0: -0.04, y1: 1.78, s: 118 },
  giant: { x0: -1.5, x1: 1.6, y0: -0.05, y1: 3.4, s: 62 },
  medic: { x0: -0.62, x1: 1.12, y0: -0.04, y1: 1.82, s: 116 },
  catapult: { x0: -1.5, x1: 1.3, y0: -0.04, y1: 2.0, s: 84 },
};

// 闯关 Boss 的专属造型（bossart.js）：每个一张贴图，和巨人、气球一样按「单张贴图的家伙」处理
for (const [k, L] of Object.entries(BOSS_LOOKS)) {
  SPEC[k] = L.spec;
  PORTRAIT_BOX[k] = { x0: L.box[0], y0: L.box[1], x1: L.box[2], y1: L.box[3], s: 56 };
}

function palette(team) {
  const T = TEAM_INFO[team];
  return {
    main: T.main, dark: T.dark, light: T.light, accent: GOLD, skin: SKIN, horse: T.horse,
    pants: team === 0 ? '#33456a' : '#62303a',
  };
}

/* ---------------- 贴图绘制（单位坐标，y 向上） ---------------- */

function drawFace(p, cx, cy) {
  p.dot(cx - 0.055, cy + 0.01, 0.021, INK, { stroke: null });
  p.dot(cx + 0.075, cy + 0.01, 0.021, INK, { stroke: null });
  p.strokeOpen(Pen.arc(cx + 0.012, cy - 0.005, 0.055, Math.PI * 1.17, Math.PI * 1.83), INK, 0.014, { smooth: true, jitter: 0.002 });
  p.dot(cx - 0.095, cy - 0.05, 0.034, 'rgba(240,120,120,0.35)', { stroke: null });
  p.dot(cx + 0.125, cy - 0.05, 0.03, 'rgba(240,120,120,0.3)', { stroke: null });
}

const TORSO = [[-0.22, 0.52], [0.22, 0.52], [0.195, 0.25], [0.238, 0.03], [-0.238, 0.03], [-0.195, 0.25]];

function drawBelt(p) {
  p.shape([[-0.222, 0.168], [0.222, 0.168], [0.216, 0.095], [-0.216, 0.095]], { fill: '#4a3a2e', smooth: false, lw: 0.012, streaks: false });
  p.shape([[-0.042, 0.172], [0.042, 0.172], [0.042, 0.09], [-0.042, 0.09]], { fill: GOLD, smooth: false, lw: 0.01, streaks: false });
}

function drawHelmet(p, C, cy) {
  p.shape(Pen.arc(0.02, cy + 0.05, 0.225, 0, Math.PI, 18), { fill: C.dark, lw: 0.022, jitter: 0.004 });
  p.shape([[-0.228, cy + 0.092], [0.268, cy + 0.092], [0.264, cy + 0.048], [-0.224, cy + 0.048]], { fill: C.main, smooth: false, lw: 0.012, streaks: false });
  p.shape([[-0.04, cy + 0.255], [-0.1, cy + 0.4], [0.03, cy + 0.455], [0.105, cy + 0.38], [0.08, cy + 0.255]], { fill: GOLD, lw: 0.016, jitter: 0.003 });
}

function drawSoldierBody(p, C) {
  p.shape([[-0.055, 0.58], [0.085, 0.58], [0.085, 0.44], [-0.055, 0.44]], { fill: C.skin, smooth: false, lw: 0.016, streaks: false });
  p.shape(TORSO, { fill: C.main, smooth: false, lw: 0.024, jitter: 0.004 });
  drawBelt(p);
  p.shape(Pen.star(0, 0.36, 0.078, 0.033), { fill: GOLD, lw: 0.011, jitter: 0.002, streaks: false });
  p.shape(Pen.circle(0.02, 0.7, 0.195), { fill: C.skin, lw: 0.022 });
  drawFace(p, 0.02, 0.7);
  drawHelmet(p, C, 0.7);
}

function drawArcherBody(p, C) {
  // 背后的箭壶
  const shafts = [[-0.3, 0.6, -0.37, 0.79], [-0.25, 0.6, -0.3, 0.83], [-0.34, 0.58, -0.4, 0.74]];
  for (const s of shafts) p.line(s[0], s[1], s[2], s[3], '#d9c27a', 0.016);
  const fl = (x, y, col) => p.shape([[x - 0.035, y - 0.045], [x, y + 0.035], [x + 0.035, y - 0.045]], { fill: col, smooth: false, lw: 0.008, streaks: false, jitter: 0.001 });
  fl(-0.37, 0.79, '#ee574c'); fl(-0.3, 0.83, '#ffffff'); fl(-0.4, 0.74, GOLD);
  p.shape([[-0.3, 0.64], [-0.17, 0.68], [-0.25, 0.24], [-0.38, 0.2]], { fill: '#8a5a30', smooth: false, lw: 0.018, jitter: 0.003 });
  p.shape(TORSO, { fill: C.dark, smooth: false, lw: 0.024, jitter: 0.004 });
  p.shape([[-0.205, 0.5], [-0.145, 0.525], [0.19, 0.125], [0.14, 0.09]], { fill: '#6b4a34', smooth: false, lw: 0.01, streaks: false });
  drawBelt(p);
  p.shape(Pen.circle(0.02, 0.7, 0.195), { fill: C.skin, lw: 0.022 });
  drawFace(p, 0.02, 0.7);
  p.shape([[0.11, 0.925], [-0.08, 0.99], [-0.24, 0.86], [-0.288, 0.62], [-0.21, 0.485], [-0.1, 0.53], [-0.125, 0.66], [-0.13, 0.76], [-0.04, 0.815], [0.115, 0.8]], { fill: C.main, lw: 0.022, jitter: 0.004 });
  p.shape([[-0.1, 0.93], [-0.36, 1.13], [-0.21, 1.07], [-0.06, 0.98]], { fill: GOLD, lw: 0.014, jitter: 0.003 });
}

function drawLeg(p, C) {
  p.shape([[-0.078, 0.72], [0.118, 0.72], [0.108, 0.18], [-0.088, 0.18]], { fill: C.pants, smooth: false, lw: 0.022, streaks: false });
  p.shape([[-0.1, 0.2], [0.105, 0.2], [0.12, 0.1], [0.2, 0.062], [0.207, 0.028], [-0.095, 0.028]], { fill: BOOT, lw: 0.022, jitter: 0.004 });
  p.line(-0.075, 0.065, 0.19, 0.06, 'rgba(35,25,20,0.55)', 0.012);
}

// 从肩部 (0,0.45) 垂到手 (hx,hy) 的一条手臂
function drawArm(p, C, hx, hy, sleeve) {
  p.shape([[-0.098, 0.47], [0.098, 0.47], [0.085, 0.24], [-0.085, 0.24]], { fill: sleeve, smooth: false, lw: 0.02, jitter: 0.003 });
  p.shape([[-0.08, 0.26], [0.08, 0.26], [hx + 0.075, hy], [hx - 0.075, hy]], { fill: C.skin, smooth: false, lw: 0.018, streaks: false, jitter: 0.003 });
  p.dot(hx, hy, 0.085, C.skin, { lw: 0.018 });
}

function drawSword(p) {
  p.shape([[-0.11, -0.034], [0.07, -0.034], [0.07, 0.034], [-0.11, 0.034]], { fill: WOODC, smooth: false, lw: 0.014, streaks: false, jitter: 0.002 });
  p.dot(-0.11, 0, 0.04, GOLD, { lw: 0.01 });
  p.shape([[0.055, -0.115], [0.095, -0.115], [0.095, 0.115], [0.055, 0.115]], { fill: GOLD, smooth: false, lw: 0.012, streaks: false, jitter: 0.002 });
  p.shape([[0.095, 0.046], [0.7, 0.04], [0.82, 0], [0.7, -0.04], [0.095, -0.046]], { fill: STEEL, smooth: false, lw: 0.018, streaks: false, jitter: 0.0025 });
  p.line(0.14, 0.012, 0.66, 0.008, 'rgba(255,255,255,0.9)', 0.01);
}

function drawBow(p) {
  const pts = [];
  for (let i = 0; i <= 16; i++) {
    const y = -0.5 + i / 16;
    pts.push([-0.13 * (y / 0.5) ** 2, y]);
  }
  p.strokeOpen(pts, INK, 0.052, { smooth: true, jitter: 0.003 });
  p.strokeOpen(pts, WOODC, 0.03, { smooth: true, jitter: 0.003 });
  p.line(-0.13, -0.5, -0.13, 0.5, 'rgba(45,40,36,0.9)', 0.011);
  p.line(-0.1, 0, 0.46, 0, '#e3b23f', 0.026); // 搭在弦上的“铅笔箭”
  p.shape([[0.44, -0.04], [0.55, 0], [0.44, 0.04]], { fill: INK, smooth: false, lw: 0.006, streaks: false, jitter: 0.001 });
  p.dot(-0.11, 0, 0.035, '#ee8f8f', { stroke: null });
}

function drawTracks(p) {
  p.shape(Pen.rrect(-1.2, 0.04, 1.2, 0.5, 0.23, 6), { fill: '#4a4f57', lw: 0.03, jitter: 0.005, smooth: false });
  p.shape(Pen.rrect(-1.1, 0.115, 1.1, 0.425, 0.155, 6), { fill: '#626872', stroke: null, offset: 0 });
  for (let x = -0.98; x <= 0.99; x += 0.14) {
    p.line(x, 0.44, x, 0.49, '#2a2d33', 0.024);
    p.line(x, 0.055, x, 0.105, '#2a2d33', 0.024);
  }
}

function drawWheel(p) {
  p.dot(0, 0, 0.2, '#2f333a', { lw: 0.02, jitter: 0.004 });
  p.dot(0, 0, 0.135, '#8d949f', { stroke: '#3a3f47', lw: 0.012, jitter: 0.003 });
  for (let i = 0; i < 5; i++) {
    const a = i / 5 * Math.PI * 2;
    p.line(0, 0, Math.cos(a) * 0.11, Math.sin(a) * 0.11, '#3a3f47', 0.02);
  }
  p.dot(0, 0, 0.035, '#3a3f47', { stroke: null });
}

const HULL = [[-1.02, 0.37], [1.06, 0.37], [1.2, 0.5], [1.13, 0.7], [0.6, 0.83], [-0.88, 0.83], [-1.04, 0.64]];

function drawHull(p, C) {
  p.shape(HULL, { fill: C.main, smooth: false, lw: 0.03, jitter: 0.005 });
  p.clip(HULL, () => {
    p.dot(-0.55, 0.62, 0.2, C.dark, { stroke: null, jitter: 0.03 });
    p.dot(0.62, 0.56, 0.17, C.dark, { stroke: null, jitter: 0.03 });
  }, { jitter: 0.005 });
  for (let x = -0.9; x <= 0.96; x += 0.265) p.dot(x, 0.44, 0.022, '#ffffff', { lw: 0.007, jitter: 0.001 });
  p.shape(Pen.star(-0.02, 0.62, 0.2, 0.085), { fill: '#ffffff', lw: 0.016, jitter: 0.003 });
  p.dot(1.12, 0.6, 0.05, '#ffe680', { lw: 0.012 });
}

function drawTurret(p, C) {
  p.line(0.2, 0.4, 0.31, 0.62, '#3a3f47', 0.016);
  p.dot(0.31, 0.62, 0.03, C.accent, { stroke: null });
  p.shape([[-0.42, 0.06], [-0.4, 0.3], [-0.22, 0.45], [0.14, 0.45], [0.35, 0.3], [0.37, 0.06]], { fill: C.main, smooth: false, lw: 0.03, jitter: 0.005 });
  p.shape(Pen.rrect(-0.28, 0.36, 0.02, 0.47, 0.03), { fill: C.dark, smooth: false, lw: 0.016, jitter: 0.003, streaks: false });
  p.dot(-0.3, 0.18, 0.025, '#ffffff', { lw: 0.008 });
}

function drawBarrel(p) {
  p.shape([[0, -0.065], [0.86, -0.055], [0.86, 0.055], [0, 0.065]], { fill: '#3b4048', smooth: false, lw: 0.02, streaks: false, jitter: 0.003 });
  p.shape([[0.82, -0.095], [0.97, -0.09], [0.97, 0.09], [0.82, 0.095]], { fill: '#2a2e35', smooth: false, lw: 0.016, streaks: false, jitter: 0.002 });
  p.line(0.1, 0.03, 0.78, 0.028, 'rgba(255,255,255,0.35)', 0.014);
}

/* ------- 骑兵的纸马 ------- */
const MANE = '#4a3222';

function drawHorse(p, C) {
  const coat = C.horse;
  p.shape([[-0.6, 1.16], [-0.82, 1.04], [-1.0, 0.8], [-1.08, 0.52], [-0.98, 0.42], [-0.9, 0.66], [-0.8, 0.9], [-0.68, 1.02]], { fill: MANE, lw: 0.02, jitter: 0.006 });
  p.shape([[0.26, 1.16], [0.46, 1.5], [0.64, 1.66], [0.72, 1.56], [0.52, 1.34], [0.4, 1.1]], { fill: MANE, lw: 0.016, jitter: 0.004 });
  p.shape([[0.36, 1.1], [0.6, 1.5], [0.8, 1.58], [0.98, 1.5], [1.14, 1.32], [1.1, 1.24], [0.92, 1.26], [0.76, 1.34], [0.62, 1.0]], { fill: coat, lw: 0.022, jitter: 0.005 });
  p.shape([[0.66, 1.58], [0.7, 1.76], [0.8, 1.6]], { fill: coat, lw: 0.014, jitter: 0.003 });
  p.shape([[0.84, 1.5], [0.98, 1.46], [1.1, 1.33], [1.06, 1.28], [0.92, 1.3]], { fill: '#f4ede0', stroke: null, offset: 0 });
  p.dot(0.82, 1.46, 0.025, INK, { stroke: null });
  p.dot(1.08, 1.33, 0.016, INK, { stroke: null });
  p.shape([[-0.68, 1.0], [-0.5, 1.22], [0.08, 1.28], [0.5, 1.2], [0.66, 0.98], [0.52, 0.72], [-0.08, 0.66], [-0.56, 0.74]], { fill: coat, lw: 0.024, jitter: 0.006 });
  p.shape([[-0.36, 1.22], [0.22, 1.22], [0.26, 0.86], [-0.4, 0.86]], { fill: C.main, lw: 0.02, jitter: 0.004 });
  p.shape([[-0.37, 0.98], [0.25, 0.98], [0.25, 0.92], [-0.38, 0.92]], { fill: GOLD, stroke: null, offset: 0 });
  p.shape([[-0.24, 1.26], [0.1, 1.26], [0.14, 1.16], [-0.28, 1.16]], { fill: '#6b4a34', lw: 0.014, jitter: 0.003 });
}

function drawHorseLeg(p, C, far) {
  const coat = far ? '#8d6038' : C.horse;
  p.shape([[-0.1, 0.8], [0.11, 0.8], [0.07, 0.42], [0.04, 0.12], [-0.05, 0.12], [-0.07, 0.42]], { fill: coat, smooth: false, lw: 0.02, jitter: 0.003 });
  p.shape([[-0.07, 0.14], [0.06, 0.14], [0.07, 0.02], [-0.08, 0.02]], { fill: '#3a2a20', smooth: false, lw: 0.014, jitter: 0.002 });
}

function drawRider(p, C) {
  p.shape([[-0.06, 0.08], [0.12, 0.12], [0.38, -0.08], [0.36, -0.2], [0.3, -0.22], [0.3, -0.5], [0.14, -0.5], [0.17, -0.24], [0.04, -0.02]], { fill: C.pants, smooth: false, lw: 0.02, jitter: 0.004 });
  p.shape([[0.12, -0.44], [0.32, -0.44], [0.38, -0.62], [0.1, -0.64]], { fill: BOOT, lw: 0.018, jitter: 0.003 });
  p.shape([[-0.2, 0.62], [0.2, 0.62], [0.18, 0.36], [0.21, 0.06], [-0.21, 0.06], [-0.18, 0.36]], { fill: C.main, smooth: false, lw: 0.024, jitter: 0.004 });
  p.shape([[-0.205, 0.17], [0.205, 0.17], [0.2, 0.1], [-0.2, 0.1]], { fill: '#4a3a2e', smooth: false, lw: 0.012, streaks: false });
  p.shape(Pen.star(0, 0.42, 0.078, 0.033), { fill: GOLD, lw: 0.011, jitter: 0.002, streaks: false });
  p.shape(Pen.circle(0.02, 0.8, 0.195), { fill: C.skin, lw: 0.022 });
  drawFace(p, 0.02, 0.8);
  drawHelmet(p, C, 0.8);
}

function drawLance(p, C) {
  p.shape([[-0.098, 0.54], [0.098, 0.54], [0.085, 0.31], [-0.085, 0.31]], { fill: C.main, smooth: false, lw: 0.02, jitter: 0.003 });
  p.shape([[-0.08, 0.33], [0.08, 0.33], [0.145, 0.1], [-0.035, 0.1]], { fill: C.skin, smooth: false, lw: 0.018, streaks: false, jitter: 0.003 });
  p.shape([[-0.42, 0.115], [2.12, 0.1], [2.12, 0.06], [-0.42, 0.055]], { fill: '#c9a26b', smooth: false, lw: 0.016, streaks: false, jitter: 0.002 });
  p.shape([[-0.06, 0.125], [0.12, 0.125], [0.12, 0.05], [-0.06, 0.05]], { fill: '#6b4a34', stroke: null, offset: 0 });
  p.shape([[1.5, 0.1], [1.96, 0.1], [1.56, 0.42]], { fill: C.main, lw: 0.012, jitter: 0.003, streaks: false });
  p.shape([[2.1, 0.115], [2.44, 0.082], [2.1, 0.048]], { fill: STEEL, smooth: false, lw: 0.012, streaks: false, jitter: 0.001 });
  p.dot(0.055, 0.088, 0.085, C.skin, { lw: 0.018 });
}

/* ------- 英雄：铅笔骑士 ------- */
function drawCape(p, C) {
  p.shape([[0.06, 0.98], [0.16, 0.7], [0.12, 0.25], [0.02, 0.02], [-0.2, 0], [-0.44, 0.08], [-0.58, 0.3], [-0.54, 0.62], [-0.36, 0.9]], { fill: C.dark, lw: 0.022, jitter: 0.005 });
  p.strokeOpen([[0.0, 0.9], [-0.04, 0.5], [-0.14, 0.12]], 'rgba(255,255,255,0.22)', 0.02, { smooth: true, jitter: 0.004 });
  p.strokeOpen([[-0.3, 0.84], [-0.36, 0.5], [-0.42, 0.14]], 'rgba(0,0,0,0.18)', 0.02, { smooth: true, jitter: 0.004 });
  p.strokeOpen([[-0.2, 0.02], [-0.44, 0.09], [-0.57, 0.3]], GOLD, 0.022, { smooth: false, jitter: 0.003 });
}

function drawHeroBody(p, C) {
  drawSoldierBody(p, C);
  // 比普通士兵更华丽：金边下摆、肩甲、三根羽饰
  p.strokeOpen([[-0.22, 0.06], [0, 0.04], [0.22, 0.06]], GOLD, 0.022, { smooth: true, jitter: 0.003 });
  p.dot(-0.2, 0.5, 0.062, GOLD, { lw: 0.012, jitter: 0.002 });
  p.dot(0.2, 0.5, 0.062, GOLD, { lw: 0.012, jitter: 0.002 });
  p.shape([[0.03, 0.98], [0.2, 1.12], [0.3, 1.03], [0.12, 0.92]], { fill: C.light, lw: 0.012, jitter: 0.002, streaks: false });
  p.shape([[-0.04, 0.97], [-0.2, 1.1], [-0.28, 1.0], [-0.1, 0.9]], { fill: '#ffffff', lw: 0.012, jitter: 0.002, streaks: false });
}

function drawPencil(p) {
  p.shape([[-0.4, -0.085], [-0.24, -0.085], [-0.24, 0.085], [-0.4, 0.085]], { fill: '#f08a9b', smooth: false, lw: 0.018, streaks: false, jitter: 0.002 });
  p.shape([[-0.25, -0.092], [-0.1, -0.092], [-0.1, 0.092], [-0.25, 0.092]], { fill: '#c9ccd2', smooth: false, lw: 0.012, streaks: false, jitter: 0.001 });
  p.shape([[-0.11, -0.085], [1.5, -0.085], [1.5, 0.085], [-0.11, 0.085]], { fill: '#f2b632', smooth: false, lw: 0.02, jitter: 0.002 });
  p.line(-0.08, 0.03, 1.48, 0.03, 'rgba(0,0,0,0.18)', 0.012);
  p.line(-0.08, -0.03, 1.48, -0.03, 'rgba(255,255,255,0.4)', 0.012);
  p.shape([[-0.11, 0.098], [0.14, 0.098], [0.14, -0.098], [-0.11, -0.098]], { fill: '#6b4a34', smooth: false, lw: 0.012, streaks: false, jitter: 0.001 });
  p.shape([[1.5, -0.085], [1.84, -0.03], [1.84, 0.03], [1.5, 0.085]], { fill: '#e6c79a', smooth: false, lw: 0.014, streaks: false, jitter: 0.001 });
  p.shape([[1.82, -0.032], [2.02, 0], [1.82, 0.032]], { fill: '#2d2a2e', smooth: false, lw: 0.008, streaks: false, jitter: 0.0005 });
}

/* ------- 英雄：直尺射手 ------- */
function drawRulerBody(p, C) {
  // 背后的铅笔壶
  const shafts = [[-0.3, 0.6, -0.37, 0.79], [-0.25, 0.6, -0.3, 0.83], [-0.34, 0.58, -0.4, 0.74]];
  for (const q of shafts) p.line(q[0], q[1], q[2], q[3], '#f2b632', 0.018);
  p.shape([[-0.3, 0.64], [-0.17, 0.68], [-0.25, 0.24], [-0.38, 0.2]], { fill: '#8a5a30', smooth: false, lw: 0.018, jitter: 0.003 });
  p.shape(TORSO, { fill: C.dark, smooth: false, lw: 0.024, jitter: 0.004 });
  // 斜挎的尺带
  p.shape([[-0.19, 0.5], [0.2, 0.28], [0.205, 0.21], [-0.18, 0.43]], { fill: '#ffe08a', smooth: false, lw: 0.012, streaks: false, jitter: 0.002 });
  drawBelt(p);
  p.shape(Pen.circle(0.02, 0.7, 0.195), { fill: C.skin, lw: 0.022 });
  drawFace(p, 0.02, 0.7);
  // 量角器帽子：半圆 + 刻度
  p.shape(Pen.arc(0.02, 0.805, 0.245, 0, Math.PI, 18), { fill: '#ffe08a', smooth: false, lw: 0.02, jitter: 0.003 });
  for (const a of [0.4, 0.9, 1.35, 1.8, 2.3, 2.75]) {
    p.line(0.02 + Math.cos(a) * 0.15, 0.805 + Math.sin(a) * 0.15, 0.02 + Math.cos(a) * 0.225, 0.805 + Math.sin(a) * 0.225, INK, 0.009);
  }
}

// 一把竖着当弓用的长尺
function drawRulerBow(p) {
  p.shape([[-0.05, -0.78], [0.05, -0.78], [0.05, 0.78], [-0.05, 0.78]], { fill: '#f2b632', smooth: false, lw: 0.02, jitter: 0.002 });
  for (let y = -0.7; y <= 0.71; y += 0.1) p.line(0.008, y, 0.045, y, INK, 0.007);
  for (let y = -0.7; y <= 0.71; y += 0.5) p.line(-0.04, y, 0.045, y, INK, 0.009);
  p.line(-0.055, -0.76, -0.055, 0.76, 'rgba(45,40,36,0.9)', 0.011); // 弦
  p.line(-0.05, 0, 0.5, 0, '#e3b23f', 0.026); // 搭在弦上的铅笔箭
  p.shape([[0.48, -0.04], [0.6, 0], [0.48, 0.04]], { fill: INK, smooth: false, lw: 0.006, streaks: false, jitter: 0.001 });
}

/* ------- 英雄：胶带盾卫 ------- */
function drawTapeBody(p, C) {
  p.shape([[-0.055, 0.58], [0.085, 0.58], [0.085, 0.44], [-0.055, 0.44]], { fill: C.skin, smooth: false, lw: 0.016, streaks: false });
  p.shape(TORSO.map(q => [q[0] * 1.18, q[1]]), { fill: C.dark, smooth: false, lw: 0.024, jitter: 0.004 });
  // 胸口的胶带卷
  p.dot(0, 0.36, 0.075, '#ffffff', { lw: 0.012, jitter: 0.002 });
  p.dot(0, 0.36, 0.03, C.light, { lw: 0.008, jitter: 0.001 });
  drawBelt(p);
  p.shape(Pen.circle(0.02, 0.7, 0.195), { fill: C.skin, lw: 0.022 });
  drawFace(p, 0.02, 0.7);
  drawHelmet(p, C, 0.7);
  // 钢盔上缠的一圈胶带
  p.shape([[-0.222, 0.752], [0.262, 0.752], [0.258, 0.792], [-0.218, 0.792]], { fill: '#eef0f4', smooth: false, lw: 0.012, streaks: false, jitter: 0.002 });
}

// 当圆盾用的一大卷胶带
function drawTapeRoll(p, C) {
  p.dot(0, 0, 0.5, '#f7f9fc', { lw: 0.024, jitter: 0.004 });
  p.dot(0, 0, 0.36, '#e2e7ee', { stroke: '#b9c2ce', lw: 0.012, jitter: 0.003 });
  p.dot(0, 0, 0.17, C.light, { lw: 0.014, jitter: 0.002 });
  p.strokeOpen(Pen.arc(0, 0, 0.43, 0.4, 5.6, 26), 'rgba(120,130,150,0.5)', 0.012, { jitter: 0.003 });
  // 垂下来的一截胶带
  p.shape([[0.3, -0.3], [0.64, -0.62], [0.54, -0.74], [0.2, -0.42]], { fill: 'rgba(255,255,255,0.88)', smooth: false, lw: 0.014, jitter: 0.002 });
}

// 一根胶棒当锤子
function drawGlueMace(p) {
  p.shape([[-0.16, -0.035], [0.1, -0.035], [0.1, 0.035], [-0.16, 0.035]], { fill: WOODC, smooth: false, lw: 0.014, streaks: false, jitter: 0.002 });
  p.dot(-0.16, 0, 0.045, GOLD, { lw: 0.01 });
  p.shape([[0.08, -0.13], [0.78, -0.13], [0.78, 0.13], [0.08, 0.13]], { fill: '#8e6fd8', smooth: false, lw: 0.02, jitter: 0.002 });
  p.line(0.14, 0.06, 0.72, 0.06, 'rgba(255,255,255,0.5)', 0.02);
  p.line(0.14, -0.06, 0.72, -0.06, 'rgba(0,0,0,0.14)', 0.016);
  p.shape([[0.78, -0.1], [0.93, -0.1], [0.93, 0.1], [0.78, 0.1]], { fill: '#5a4a9c', smooth: false, lw: 0.016, streaks: false, jitter: 0.001 });
}

/* ------- 英雄：荧光军医 ------- */
function drawMedicBody(p, C) {
  p.shape([[-0.055, 0.58], [0.085, 0.58], [0.085, 0.44], [-0.055, 0.44]], { fill: C.skin, smooth: false, lw: 0.016, streaks: false });
  // 白大褂 + 敞开的领口
  p.shape(TORSO, { fill: '#ffffff', smooth: false, lw: 0.024, jitter: 0.004 });
  p.shape([[-0.03, 0.52], [0.03, 0.52], [0.09, 0.36], [-0.09, 0.36]], { fill: C.light, smooth: false, lw: 0.012, streaks: false, jitter: 0.002 });
  // 绿十字
  p.shape([[-0.11, 0.275], [-0.03, 0.275], [-0.03, 0.335], [-0.11, 0.335]], { fill: '#2f8f57', smooth: false, stroke: null, offset: 0 });
  p.shape([[-0.085, 0.22], [-0.055, 0.22], [-0.055, 0.39], [-0.085, 0.39]], { fill: '#2f8f57', smooth: false, stroke: null, offset: 0 });
  // 斜挎的药包
  p.shape([[-0.2, 0.5], [0.19, 0.27], [0.195, 0.21], [-0.19, 0.44]], { fill: '#6b4a34', smooth: false, lw: 0.012, streaks: false, jitter: 0.002 });
  p.shape([[-0.25, 0.1], [-0.07, 0.1], [-0.07, 0.23], [-0.25, 0.23]], { fill: '#a8763f', smooth: false, lw: 0.014, streaks: false, jitter: 0.002 });
  p.shape(Pen.circle(0.02, 0.7, 0.195), { fill: C.skin, lw: 0.022 });
  drawFace(p, 0.02, 0.7);
  // 护士帽
  p.shape([[-0.17, 0.855], [0.21, 0.855], [0.12, 1.08], [-0.09, 1.05]], { fill: '#ffffff', lw: 0.018, jitter: 0.003 });
  p.shape([[-0.03, 0.905], [0.07, 0.905], [0.07, 1.0], [-0.03, 1.0]], { fill: '#2f8f57', smooth: false, stroke: null, offset: 0 });
}

// 大号荧光笔
function drawHighlighter(p) {
  p.shape([[-0.1, -0.115], [0.02, -0.115], [0.02, 0.115], [-0.1, 0.115]], { fill: '#7fb52a', smooth: false, lw: 0.014, streaks: false, jitter: 0.001 });
  p.shape([[0, -0.115], [0.8, -0.115], [0.8, 0.115], [0, 0.115]], { fill: '#c8f04a', smooth: false, lw: 0.02, jitter: 0.002 });
  p.line(0.04, 0.06, 0.76, 0.06, 'rgba(255,255,255,0.6)', 0.02);
  p.shape([[0.8, -0.1], [0.97, -0.1], [0.97, 0.1], [0.8, 0.1]], { fill: '#9fd43a', smooth: false, lw: 0.016, streaks: false, jitter: 0.001 });
  p.shape([[0.96, 0.075], [1.2, 0.02], [1.2, -0.02], [0.96, -0.075]], { fill: '#eaff8a', smooth: false, lw: 0.012, streaks: false, jitter: 0.001 });
}

/* ------- 盾兵 / 医疗兵 / 投石车 ------- */
// 盾兵：比剑士多一圈护颈和肩甲
function drawGuardBody(p, C) {
  drawSoldierBody(p, C);
  p.shape([[-0.25, 0.53], [0.25, 0.53], [0.2, 0.43], [-0.2, 0.43]], { fill: STEEL, smooth: false, lw: 0.016, jitter: 0.003, streaks: false });
  p.shape([[-0.228, 0.842], [0.268, 0.842], [0.264, 0.8], [-0.224, 0.8]], { fill: STEEL, smooth: false, lw: 0.012, streaks: false });
}

// 一面比人还宽的方盾：本队颜色 + 铁边 + 一颗图钉
function drawTowerShield(p, C) {
  const S = [[-0.4, 0.4], [0.16, 0.4], [0.2, -0.1], [0.06, -0.42], [-0.12, -0.5], [-0.3, -0.42], [-0.44, -0.1]];
  p.shape(S, { fill: C.main, lw: 0.028, jitter: 0.004 });
  p.shape(S.map(q => [(q[0] + 0.12) * 0.72 - 0.12, q[1] * 0.74 - 0.02]), { stroke: STEEL, lw: 0.034, jitter: 0.004 });
  p.line(-0.12, 0.3, -0.12, -0.36, C.dark, 0.05);
  p.line(-0.34, 0.02, 0.1, 0.02, C.dark, 0.05);
  p.dot(-0.12, 0.02, 0.085, GOLD, { lw: 0.014, jitter: 0.002 });
  p.dot(-0.14, 0.04, 0.028, '#ffffff', { stroke: null });
}

function drawSpear(p) {
  p.shape([[-0.34, -0.026], [0.86, -0.022], [0.86, 0.022], [-0.34, 0.026]], { fill: WOODC, smooth: false, lw: 0.014, streaks: false, jitter: 0.002 });
  p.shape([[0.84, 0.07], [1.12, 0], [0.84, -0.07]], { fill: STEEL, smooth: false, lw: 0.014, streaks: false, jitter: 0.001 });
  p.shape([[0.72, 0.04], [0.84, 0.04], [0.84, -0.04], [0.72, -0.04]], { fill: GOLD, smooth: false, lw: 0.01, streaks: false, jitter: 0.001 });
}

// 医疗兵手里的一卷创可贴
function drawBandage(p) {
  p.shape(Pen.rrect(-0.05, -0.1, 0.5, 0.1, 0.09, 5), { fill: '#f2c9a0', lw: 0.018, jitter: 0.003, smooth: false });
  p.shape([[0.14, -0.085], [0.31, -0.085], [0.31, 0.085], [0.14, 0.085]], { fill: '#fff8ee', smooth: false, lw: 0.01, streaks: false, jitter: 0.001 });
  p.shape([[0.2, -0.05], [0.25, -0.05], [0.25, 0.05], [0.2, 0.05]], { fill: '#e2574c', smooth: false, stroke: null, offset: 0 });
  p.shape([[0.175, -0.022], [0.275, -0.022], [0.275, 0.022], [0.175, 0.022]], { fill: '#e2574c', smooth: false, stroke: null, offset: 0 });
}

// 投石车的底盘：一根横梁 + 立起来的 A 字架，梁上钉一块本队颜色的牌子
function drawCataFrame(p, C) {
  p.shape([[-0.5, 0.42], [-0.36, 0.42], [-0.02, 1.22], [-0.12, 1.26]], { fill: '#8a5a30', smooth: false, lw: 0.022, jitter: 0.004 });
  p.shape([[0.5, 0.42], [0.36, 0.42], [0.06, 1.22], [0.16, 1.26]], { fill: WOODC, smooth: false, lw: 0.022, jitter: 0.004 });
  p.shape([[-1.0, 0.26], [1.0, 0.26], [1.06, 0.46], [-1.06, 0.46]], { fill: WOODC, smooth: false, lw: 0.026, jitter: 0.004 });
  p.line(-0.96, 0.4, 0.98, 0.4, 'rgba(255,255,255,0.35)', 0.014);
  for (const x of [-0.82, 0.82]) p.dot(x, 0.36, 0.028, '#3a2a20', { stroke: null });
  p.shape([[-0.27, 0.5], [0.27, 0.5], [0.23, 0.82], [-0.23, 0.82]], { fill: C.main, smooth: false, lw: 0.02, jitter: 0.003 });
  p.shape(Pen.star(0, 0.655, 0.105, 0.045), { fill: '#ffffff', lw: 0.011, jitter: 0.002, streaks: false });
  p.dot(0.02, 1.2, 0.07, '#3a3f47', { lw: 0.014 });
}

// 抛臂：枢轴在 (0,0)，长的一头朝后（-x）挂着兜和纸团，短的一头是配重
function drawCataArm(p, C) {
  p.shape([[-1.22, -0.5], [-1.14, -0.6], [0.42, 0.12], [0.36, 0.24]], { fill: '#c9a26b', smooth: false, lw: 0.022, jitter: 0.003 });
  p.shape([[0.26, 0.28], [0.56, 0.36], [0.64, 0.02], [0.34, -0.06]], { fill: '#4a4f57', smooth: false, lw: 0.022, jitter: 0.003 });
  p.shape(Pen.arc(-1.2, -0.42, 0.2, Math.PI, Math.PI * 2, 10), { fill: C.dark, lw: 0.02, jitter: 0.003 });
  p.dot(-1.2, -0.36, 0.15, '#f6f3ea', { lw: 0.018, jitter: 0.012 });
  p.line(-1.26, -0.4, -1.14, -0.32, 'rgba(60,50,40,0.45)', 0.012);
}

/* ------- 法师 / 爆竹兵 / 纸飞机 / 墨水气球 / 图钉塔 / 折纸屋 ------- */
// 钢笔法师：一身长袍，头上一顶尖尖的笔帽
function drawMageBody(p, C) {
  p.shape([[-0.055, 0.58], [0.085, 0.58], [0.085, 0.44], [-0.055, 0.44]], { fill: C.skin, smooth: false, lw: 0.016, streaks: false });
  p.shape([[-0.2, 0.52], [0.2, 0.52], [0.22, 0.25], [0.3, -0.02], [-0.3, -0.02], [-0.22, 0.25]], { fill: C.main, smooth: false, lw: 0.024, jitter: 0.004 });
  p.strokeOpen([[-0.3, 0.0], [0, -0.02], [0.3, 0.0]], GOLD, 0.03, { smooth: true, jitter: 0.003 });
  p.shape([[-0.035, 0.52], [0.035, 0.52], [0.05, 0.02], [-0.05, 0.02]], { fill: C.dark, smooth: false, stroke: null, offset: 0 });
  for (const y of [0.42, 0.3, 0.18]) p.dot(0, y, 0.022, GOLD, { stroke: null });
  p.shape(Pen.circle(0.02, 0.7, 0.195), { fill: C.skin, lw: 0.022 });
  drawFace(p, 0.02, 0.7);
  // 白胡子
  p.shape([[-0.1, 0.6], [0.14, 0.6], [0.1, 0.5], [0.03, 0.42], [-0.05, 0.5]], { fill: '#ffffff', lw: 0.014, jitter: 0.003 });
  // 笔帽：帽檐 + 尖顶 + 笔夹
  p.shape([[-0.32, 0.82], [0.36, 0.82], [0.3, 0.9], [-0.26, 0.9]], { fill: C.dark, smooth: false, lw: 0.018, jitter: 0.003 });
  p.shape([[-0.19, 0.89], [0.23, 0.89], [0.1, 1.2], [-0.06, 1.42]], { fill: C.dark, smooth: false, lw: 0.022, jitter: 0.004 });
  p.line(0.12, 0.92, 0.16, 1.14, GOLD, 0.03);
  p.shape(Pen.star(-0.02, 1.02, 0.07, 0.03), { fill: GOLD, lw: 0.008, jitter: 0.002, streaks: false });
}

// 一支钢笔当法杖：笔尖朝上，尖上一滴墨
function drawPenStaff(p, C) {
  p.shape([[-0.5, -0.045], [0.5, -0.045], [0.5, 0.045], [-0.5, 0.045]], { fill: '#2f333b', smooth: false, lw: 0.016, jitter: 0.002, streaks: false });
  p.shape([[0.2, -0.055], [0.32, -0.055], [0.32, 0.055], [0.2, 0.055]], { fill: GOLD, smooth: false, lw: 0.01, streaks: false, jitter: 0.001 });
  p.shape([[0.5, 0.06], [0.78, 0], [0.5, -0.06]], { fill: GOLD, smooth: false, lw: 0.014, streaks: false, jitter: 0.001 });
  p.line(0.56, 0, 0.74, 0, INK, 0.012);
  p.dot(0.9, 0, 0.085, C.main, { lw: 0.016, jitter: 0.003 });
  p.dot(0.88, 0.025, 0.025, '#ffffff', { stroke: null });
}

// 爆竹兵：扎头巾，背后一捆爆竹
function drawBomberBody(p, C) {
  for (const x of [-0.42, -0.33, -0.24]) {
    p.shape([[x, 0.2], [x + 0.08, 0.2], [x + 0.08, 0.58], [x, 0.58]], { fill: '#e2463c', smooth: false, lw: 0.014, jitter: 0.002, streaks: false });
    p.line(x + 0.04, 0.58, x + 0.02, 0.68, '#6b4a34', 0.012);
  }
  p.shape([[-0.44, 0.34], [-0.14, 0.34], [-0.14, 0.42], [-0.44, 0.42]], { fill: GOLD, smooth: false, lw: 0.01, streaks: false, jitter: 0.001 });
  p.shape([[-0.055, 0.58], [0.085, 0.58], [0.085, 0.44], [-0.055, 0.44]], { fill: C.skin, smooth: false, lw: 0.016, streaks: false });
  p.shape(TORSO, { fill: C.main, smooth: false, lw: 0.024, jitter: 0.004 });
  p.shape([[-0.2, 0.5], [0.2, 0.3], [0.205, 0.23], [-0.19, 0.43]], { fill: '#6b4a34', smooth: false, lw: 0.012, streaks: false, jitter: 0.002 });
  drawBelt(p);
  p.shape(Pen.circle(0.02, 0.7, 0.195), { fill: C.skin, lw: 0.022 });
  drawFace(p, 0.02, 0.7);
  // 头巾
  p.shape(Pen.arc(0.02, 0.76, 0.21, 0.1, Math.PI - 0.1, 14), { fill: '#e2463c', lw: 0.02, jitter: 0.003 });
  p.shape([[-0.19, 0.78], [-0.36, 0.86], [-0.4, 0.72], [-0.2, 0.72]], { fill: '#e2463c', lw: 0.014, jitter: 0.003 });
}

// 手里举着的一根大爆竹，引线已经点着了
function drawFirecracker(p) {
  p.shape([[0, -0.1], [0.46, -0.1], [0.46, 0.1], [0, 0.1]], { fill: '#e2463c', smooth: false, lw: 0.02, jitter: 0.002 });
  p.shape([[0.08, -0.105], [0.16, -0.105], [0.16, 0.105], [0.08, 0.105]], { fill: GOLD, smooth: false, stroke: null, offset: 0 });
  p.shape([[0.3, -0.105], [0.38, -0.105], [0.38, 0.105], [0.3, 0.105]], { fill: GOLD, smooth: false, stroke: null, offset: 0 });
  p.strokeOpen([[0.46, 0], [0.54, 0.06], [0.6, 0.0], [0.66, 0.07]], '#6b4a34', 0.016, { smooth: true, jitter: 0.002 });
  p.shape(Pen.star(0.7, 0.09, 0.09, 0.035, 6), { fill: '#ffd23a', lw: 0.008, jitter: 0.002, streaks: false });
}

// 纸飞机：侧面看的一架纸飞机，机翼上画着本队的圆标，上面趴着个小飞行员
function drawPlaneUnit(p, C) {
  p.shape([[-0.9, 0.34], [1.0, 0.1], [-0.5, -0.02]], { fill: '#fffdf2', smooth: false, lw: 0.024, jitter: 0.003 });
  p.shape([[-0.5, -0.02], [1.0, 0.1], [-0.2, -0.24]], { fill: '#e6dfcc', smooth: false, lw: 0.022, jitter: 0.003 });
  p.line(-0.86, 0.33, 0.96, 0.1, 'rgba(60,50,40,0.35)', 0.012);
  p.dot(-0.3, 0.2, 0.11, C.main, { lw: 0.014, jitter: 0.002 });
  p.dot(-0.3, 0.2, 0.045, '#ffffff', { stroke: null });
  p.shape(Pen.circle(0.1, 0.38, 0.15), { fill: C.skin, lw: 0.018 });
  p.shape(Pen.arc(0.1, 0.42, 0.16, 0, Math.PI, 12), { fill: C.dark, lw: 0.016, jitter: 0.003 });
  p.dot(0.17, 0.38, 0.05, '#bfe3ff', { lw: 0.012 });
  p.shape([[-0.04, 0.3], [-0.3, 0.42], [-0.26, 0.3]], { fill: C.main, lw: 0.012, jitter: 0.003 });
}

// 墨水气球：一个大气球吊着一只小篮子，篮子里探出个脑袋，底下挂一颗墨水弹
function drawBalloonUnit(p, C) {
  for (const x of [-0.26, 0.26]) p.line(x * 1.5, 1.5, x, 0.72, 'rgba(60,50,40,0.8)', 0.014);
  p.shape(Pen.circle(0, 1.95, 0.78, 26), { fill: C.main, lw: 0.03, jitter: 0.006 });
  p.shape(Pen.arc(0, 1.95, 0.78, Math.PI * 0.55, Math.PI * 1.45, 14).concat([[-0.12, 1.2], [-0.12, 2.7]]), { fill: C.dark, stroke: null, offset: 0 });
  p.shape(Pen.star(0.12, 2.0, 0.22, 0.09), { fill: '#ffffff', lw: 0.014, jitter: 0.003, streaks: false });
  p.dot(-0.3, 2.3, 0.1, 'rgba(255,255,255,0.55)', { stroke: null });
  p.shape([[-0.14, 1.2], [0.14, 1.2], [0.08, 1.08], [-0.08, 1.08]], { fill: C.dark, smooth: false, lw: 0.016, jitter: 0.002 });
  p.shape(Pen.circle(0.02, 0.84, 0.14), { fill: C.skin, lw: 0.018 });
  p.shape(Pen.arc(0.02, 0.88, 0.15, 0, Math.PI, 12), { fill: C.dark, lw: 0.014, jitter: 0.003 });
  p.shape([[-0.36, 0.76], [0.36, 0.76], [0.3, 0.36], [-0.3, 0.36]], { fill: WOODC, smooth: false, lw: 0.024, jitter: 0.004 });
  for (const y of [0.64, 0.5]) p.line(-0.33, y, 0.33, y, 'rgba(60,40,20,0.45)', 0.012);
  p.dot(0, 0.2, 0.14, '#22304f', { lw: 0.018, jitter: 0.003 });
  p.line(0, 0.34, 0, 0.4, '#22304f', 0.03);
}

// 图钉塔：两块橡皮垒的底座，上面一颗大图钉，钉帽上架着一门小炮
function drawPinTower(p, C) {
  p.shape([[-0.82, 0.02], [0.82, 0.02], [0.78, 0.62], [-0.78, 0.62]], { fill: '#fbf8f1', smooth: false, lw: 0.028, jitter: 0.004 });
  p.shape([[-0.3, 0.02], [0.3, 0.02], [0.3, 0.62], [-0.3, 0.62]], { fill: C.main, smooth: false, lw: 0.016, jitter: 0.002, streaks: false });
  p.shape([[-0.64, 0.62], [0.64, 0.62], [0.6, 1.14], [-0.6, 1.14]], { fill: '#f6a5b3', smooth: false, lw: 0.026, jitter: 0.004 });
  p.shape([[-0.2, 1.14], [0.2, 1.14], [0.12, 1.9], [-0.12, 1.9]], { fill: '#c9ccd2', smooth: false, lw: 0.022, jitter: 0.003 });
  p.shape([[-0.5, 1.86], [0.5, 1.86], [0.42, 2.08], [-0.42, 2.08]], { fill: C.dark, smooth: false, lw: 0.024, jitter: 0.003 });
  p.shape(Pen.arc(0, 2.06, 0.42, 0, Math.PI, 16), { fill: C.main, lw: 0.024, jitter: 0.004 });
  p.dot(-0.14, 2.28, 0.07, 'rgba(255,255,255,0.6)', { stroke: null });
  p.shape([[0.1, 2.16], [0.82, 2.3], [0.82, 2.44], [0.1, 2.34]], { fill: '#2f333b', smooth: false, lw: 0.018, jitter: 0.002, streaks: false });
  p.shape(Pen.star(0, 0.34, 0.16, 0.07), { fill: '#ffffff', lw: 0.012, jitter: 0.002, streaks: false });
}

// 折纸屋：一张纸折出来的小帐篷，门口挂着本队的帘子，顶上插一面小旗
function drawPaperHut(p, C) {
  p.shape([[-1.2, 0.02], [1.2, 0.02], [0, 1.7]], { fill: '#fffdf2', smooth: false, lw: 0.03, jitter: 0.005 });
  p.shape([[0, 1.7], [1.2, 0.02], [0.35, 0.02]], { fill: '#e6dfcc', smooth: false, lw: 0.02, jitter: 0.004 });
  p.line(0, 1.68, -0.35, 0.04, 'rgba(60,50,40,0.3)', 0.014);
  p.shape([[-0.3, 0.02], [0.3, 0.02], [0.24, 0.72], [0, 0.9], [-0.24, 0.72]], { fill: C.dark, smooth: false, lw: 0.022, jitter: 0.003 });
  p.shape([[-0.3, 0.02], [-0.02, 0.02], [-0.02, 0.86], [-0.24, 0.72]], { fill: C.main, smooth: false, lw: 0.014, jitter: 0.002, streaks: false });
  p.shape(Pen.star(-0.62, 0.42, 0.14, 0.06), { fill: C.main, lw: 0.012, jitter: 0.002, streaks: false });
  p.line(0, 1.66, 0, 2.2, '#6b4a34', 0.03);
  p.shape([[0.02, 2.2], [0.5, 2.06], [0.02, 1.9]], { fill: C.main, lw: 0.014, jitter: 0.003 });
}

// 斥候：轻装，头上绑着飘带，背一卷地图
function drawScoutBody(p, C) {
  p.shape([[-0.3, 0.62], [-0.18, 0.66], [-0.26, 0.2], [-0.38, 0.16]], { fill: '#f3e2a4', smooth: false, lw: 0.016, jitter: 0.003 });
  p.shape([[-0.055, 0.58], [0.085, 0.58], [0.085, 0.44], [-0.055, 0.44]], { fill: C.skin, smooth: false, lw: 0.016, streaks: false });
  p.shape(TORSO, { fill: C.light, smooth: false, lw: 0.024, jitter: 0.004 });
  p.shape([[-0.2, 0.5], [0.2, 0.3], [0.205, 0.23], [-0.19, 0.43]], { fill: C.main, smooth: false, lw: 0.012, streaks: false, jitter: 0.002 });
  drawBelt(p);
  p.shape(Pen.circle(0.02, 0.7, 0.195), { fill: C.skin, lw: 0.022 });
  drawFace(p, 0.02, 0.7);
  p.shape([[-0.2, 0.8], [0.24, 0.8], [0.22, 0.87], [-0.18, 0.87]], { fill: C.main, smooth: false, lw: 0.014, jitter: 0.002, streaks: false });
  p.shape([[-0.18, 0.84], [-0.44, 0.94], [-0.5, 0.8], [-0.3, 0.78]], { fill: C.main, lw: 0.014, jitter: 0.003 });
  p.shape(Pen.arc(0.02, 0.86, 0.2, 0.15, Math.PI - 0.15, 12), { fill: '#6b4a34', lw: 0.018, jitter: 0.003 });
}

// 订书机巨人：一台立起来的大订书机，长着两条胳膊两条腿，胸口是本队的牌子
function drawGiant(p, C) {
  for (const x of [-0.42, 0.42]) {
    p.shape([[x - 0.2, 0.86], [x + 0.2, 0.86], [x + 0.22, 0.16], [x - 0.22, 0.16]], { fill: '#4a4f57', smooth: false, lw: 0.026, jitter: 0.004 });
    p.shape([[x - 0.3, 0.18], [x + 0.34, 0.18], [x + 0.36, 0.02], [x - 0.3, 0.02]], { fill: '#2f333b', smooth: false, lw: 0.024, jitter: 0.003 });
  }
  p.shape([[-1.16, 2.1], [-0.82, 2.14], [-0.92, 1.1], [-1.22, 1.12]], { fill: '#626872', smooth: false, lw: 0.026, jitter: 0.004 });
  p.shape([[-0.92, 2.4], [0.92, 2.4], [1.0, 0.8], [-1.0, 0.8]], { fill: C.main, smooth: false, lw: 0.034, jitter: 0.006 });
  p.shape([[-0.92, 2.4], [0.92, 2.4], [0.95, 2.02], [-0.95, 2.02]], { fill: C.dark, smooth: false, lw: 0.02, jitter: 0.004 });
  p.shape([[-0.5, 1.82], [0.5, 1.82], [0.46, 1.12], [-0.46, 1.12]], { fill: '#fffdf2', smooth: false, lw: 0.022, jitter: 0.004 });
  p.shape(Pen.star(0, 1.47, 0.26, 0.11), { fill: C.main, lw: 0.016, jitter: 0.003, streaks: false });
  // 订书机的“嘴”当脑袋：上颚一排钉子
  p.shape([[-0.78, 3.02], [0.96, 3.02], [1.12, 2.72], [1.02, 2.44], [-0.84, 2.44]], { fill: '#c9ccd2', smooth: false, lw: 0.032, jitter: 0.005 });
  p.shape([[-0.6, 2.56], [1.0, 2.56], [1.04, 2.44], [-0.62, 2.44]], { fill: '#3a3f47', smooth: false, stroke: null, offset: 0 });
  for (let x = -0.46; x <= 0.9; x += 0.19) p.line(x, 2.44, x, 2.34, '#eef0f4', 0.04);
  p.dot(0.5, 2.8, 0.1, '#ffffff', { lw: 0.018 });
  p.dot(0.53, 2.8, 0.045, INK, { stroke: null });
  p.line(0.34, 2.96, 0.68, 2.9, INK, 0.03);
  // 前面那条胳膊：抡着一块大橡皮
  p.shape([[0.86, 2.12], [1.2, 2.08], [1.3, 1.2], [1.0, 1.16]], { fill: '#626872', smooth: false, lw: 0.026, jitter: 0.004 });
  p.shape([[0.86, 1.24], [1.5, 1.24], [1.5, 0.84], [0.86, 0.84]], { fill: '#f6a5b3', smooth: false, lw: 0.026, jitter: 0.004 });
  p.shape([[0.86, 1.24], [1.08, 1.24], [1.08, 0.84], [0.86, 0.84]], { fill: '#fbf8f1', smooth: false, lw: 0.014, streaks: false, jitter: 0.002 });
}

/* ------- 英雄：圆规游侠 ------- */
function drawCompassBody(p, C) {
  // 飘在脑后的围巾
  p.shape([[-0.1, 0.6], [-0.42, 0.7], [-0.62, 0.56], [-0.4, 0.5], [-0.12, 0.5]], { fill: '#8e6fd8', lw: 0.016, jitter: 0.004 });
  p.shape([[-0.055, 0.58], [0.085, 0.58], [0.085, 0.44], [-0.055, 0.44]], { fill: C.skin, smooth: false, lw: 0.016, streaks: false });
  p.shape(TORSO, { fill: C.dark, smooth: false, lw: 0.024, jitter: 0.004 });
  p.shape([[-0.19, 0.5], [0.2, 0.3], [0.205, 0.23], [-0.18, 0.43]], { fill: '#3a3f47', smooth: false, lw: 0.012, streaks: false, jitter: 0.002 });
  p.dot(0.02, 0.36, 0.05, STEEL, { lw: 0.01, jitter: 0.002 });
  drawBelt(p);
  p.shape([[-0.2, 0.54], [0.22, 0.54], [0.2, 0.47], [-0.18, 0.47]], { fill: '#8e6fd8', smooth: false, lw: 0.014, jitter: 0.003, streaks: false });
  p.shape(Pen.circle(0.02, 0.7, 0.195), { fill: C.skin, lw: 0.022 });
  drawFace(p, 0.02, 0.7);
  // 兜帽：尖顶往后耷拉，帽檐压到眉毛
  p.shape([[0.22, 0.79], [0.16, 0.92], [-0.02, 0.98], [-0.2, 0.94], [-0.36, 1.02], [-0.3, 0.84], [-0.24, 0.62], [-0.15, 0.56], [-0.12, 0.7], [-0.1, 0.8], [0.0, 0.83]], { fill: C.main, lw: 0.022, jitter: 0.004 });
  p.strokeOpen([[-0.1, 0.8], [0.02, 0.84], [0.22, 0.79]], '#8e6fd8', 0.02, { smooth: true, jitter: 0.002 });
}

// 一把张开的圆规：一条腿是钢针，一条腿夹着铅笔芯
function drawCompassWeapon(p) {
  p.shape([[0.02, 0.05], [1.12, 0.2], [1.3, 0.17], [1.12, 0.12], [0.04, -0.03]], { fill: STEEL, smooth: false, lw: 0.018, jitter: 0.002, streaks: false });
  p.shape([[0.02, 0.03], [0.9, -0.2], [0.9, -0.29], [0.0, -0.06]], { fill: '#c9ccd2', smooth: false, lw: 0.018, jitter: 0.002, streaks: false });
  p.shape([[0.86, -0.17], [1.08, -0.24], [1.08, -0.31], [0.86, -0.32]], { fill: '#f2b632', smooth: false, lw: 0.012, jitter: 0.001, streaks: false });
  p.shape([[1.07, -0.24], [1.2, -0.29], [1.07, -0.31]], { fill: '#2d2a2e', smooth: false, lw: 0.006, streaks: false, jitter: 0.0005 });
  p.dot(0, 0, 0.1, '#8e6fd8', { lw: 0.018, jitter: 0.002 });
  p.dot(0, 0, 0.035, '#ffffff', { stroke: null });
  p.shape([[-0.2, -0.035], [-0.06, -0.035], [-0.06, 0.035], [-0.2, 0.035]], { fill: '#3a3f47', smooth: false, lw: 0.012, streaks: false, jitter: 0.001 });
}

/* ------- 英雄：折纸师 ------- */
function drawOrigamiBody(p, C) {
  p.shape([[-0.055, 0.58], [0.085, 0.58], [0.085, 0.44], [-0.055, 0.44]], { fill: C.skin, smooth: false, lw: 0.016, streaks: false });
  // 和服一样交叠的纸袍
  p.shape(TORSO.map(q => [q[0] * 1.06, q[1]]), { fill: '#fff7e6', smooth: false, lw: 0.024, jitter: 0.004 });
  p.shape([[-0.2, 0.52], [-0.06, 0.52], [0.16, 0.17], [-0.22, 0.17]], { fill: '#f6e3c2', smooth: false, lw: 0.014, jitter: 0.002, streaks: false });
  p.strokeOpen([[0.2, 0.52], [-0.04, 0.3], [-0.2, 0.17]], C.main, 0.03, { smooth: false, jitter: 0.002 });
  p.strokeOpen([[-0.2, 0.52], [0.02, 0.34]], C.main, 0.03, { smooth: false, jitter: 0.002 });
  // 腰带
  p.shape([[-0.232, 0.17], [0.232, 0.17], [0.226, 0.08], [-0.226, 0.08]], { fill: C.main, smooth: false, lw: 0.014, streaks: false });
  p.shape([[-0.05, 0.19], [0.05, 0.19], [0.05, 0.06], [-0.05, 0.06]], { fill: '#f08a4b', smooth: false, lw: 0.01, streaks: false });
  p.shape(Pen.circle(0.02, 0.7, 0.195), { fill: C.skin, lw: 0.022 });
  drawFace(p, 0.02, 0.7);
  // 折纸帽：报纸叠的三角帽
  p.shape([[-0.3, 0.83], [0.34, 0.83], [0.02, 1.22]], { fill: '#fffdf2', smooth: false, lw: 0.022, jitter: 0.004 });
  p.shape([[-0.34, 0.8], [0.38, 0.8], [0.34, 0.9], [-0.3, 0.9]], { fill: C.main, smooth: false, lw: 0.016, jitter: 0.003, streaks: false });
  p.line(0.02, 1.2, 0.02, 0.9, 'rgba(60,50,40,0.35)', 0.012);
  p.line(-0.14, 0.92, 0.02, 1.08, 'rgba(60,50,40,0.22)', 0.01);
}

// 捏在手里的纸飞机
function drawPaperPlane(p) {
  p.shape([[-0.12, 0.02], [0.92, 0.0], [-0.06, 0.3]], { fill: '#fffdf2', smooth: false, lw: 0.02, jitter: 0.002, streaks: false });
  p.shape([[-0.12, 0.02], [0.92, 0.0], [-0.02, -0.2]], { fill: '#efe7d2', smooth: false, lw: 0.02, jitter: 0.002, streaks: false });
  p.shape([[-0.12, 0.02], [0.92, 0.0], [0.06, -0.07]], { fill: '#d8ccb0', smooth: false, lw: 0.012, jitter: 0.001, streaks: false });
  p.line(0.1, 0.12, 0.5, 0.06, '#f08a4b', 0.022);
}

/* ---------------- 部件定义 ---------------- */
// pos = 枢轴在父节点里的位置；off = 静止时枢轴在“单位坐标”里的位置（画卡片头像用）
// layer = 叠放顺序；scale = 整个部件的绘制放大倍数（英雄用）
function buildBase(type, C) {
  const d = [];
  const add = o => d.push(o);
  if (type.startsWith('hero_')) return buildHero(type.slice(5), C);
  if (type === 'tank') {
    add({ name: 'tracks', parent: 'body', x0: -1.26, y0: 0, x1: 1.26, y1: 0.54, pivot: [0, 0], pos: [0, 0], z: 0, layer: 0, draw: drawTracks });
    [-0.82, -0.27, 0.28, 0.83].forEach((x, i) => add({ name: 'wheel' + i, parent: 'body', x0: -0.24, y0: -0.24, x1: 0.24, y1: 0.24, pivot: [0, 0], pos: [x, 0.27], z: 0.012, layer: 1, draw: drawWheel }));
    add({ name: 'hull', parent: 'body', x0: -1.12, y0: 0.3, x1: 1.3, y1: 0.9, pivot: [0, 0], pos: [0, 0], z: 0.025, layer: 2, draw: p => drawHull(p, C) });
    add({ name: 'turret', parent: 'body', x0: -0.5, y0: 0, x1: 0.42, y1: 0.68, pivot: [0, 0.05], pos: [-0.2, 0.8], z: 0.05, layer: 3, draw: p => drawTurret(p, C) });
    add({ name: 'barrel', parent: 'turret', x0: -0.05, y0: -0.13, x1: 1.02, y1: 0.13, pivot: [0, 0], pos: [0.3, 0.21], z: -0.012, layer: 2.5, draw: drawBarrel });
    return d;
  }
  // 单张贴图的家伙：纸飞机、墨水气球、图钉塔、折纸屋
  const PROPS = {
    plane: { x0: -1.0, y0: -0.34, x1: 1.1, y1: 0.62, draw: p => drawPlaneUnit(p, C) },
    balloon: { x0: -0.9, y0: 0, x1: 0.9, y1: 2.82, draw: p => drawBalloonUnit(p, C) },
    tower: { x0: -0.95, y0: 0, x1: 0.95, y1: 2.6, draw: p => drawPinTower(p, C) },
    hut: { x0: -1.3, y0: 0, x1: 1.3, y1: 2.3, draw: p => drawPaperHut(p, C) },
    giant: { x0: -1.34, y0: 0, x1: 1.62, y1: 3.16, draw: p => drawGiant(p, C) },
  };
  if (BOSS_LOOKS[type]) { const [x0, y0, x1, y1] = BOSS_LOOKS[type].box; PROPS[type] = { x0, y0, x1, y1, draw: p => BOSS_LOOKS[type].draw(p, C) }; }
  if (PROPS[type]) { add({ name: 'main', parent: 'body', pivot: [0, 0], pos: [0, 0], z: 0.02, layer: 1, ...PROPS[type] }); return d; }
  if (type === 'catapult') {
    add({ name: 'arm', parent: 'body', x0: -1.46, y0: -0.7, x1: 0.72, y1: 0.44, pivot: [0, 0], pos: [0.02, 1.2], z: 0.012, layer: 0.5, draw: p => drawCataArm(p, C) });
    add({ name: 'frame', parent: 'body', x0: -1.12, y0: 0.2, x1: 1.12, y1: 1.32, pivot: [0, 0], pos: [0, 0], z: 0.025, layer: 1, draw: p => drawCataFrame(p, C) });
    [-0.7, 0.7].forEach((x, i) => add({ name: 'wheel' + i, parent: 'body', x0: -0.3, y0: -0.3, x1: 0.3, y1: 0.3, pivot: [0, 0], pos: [x, 0.25], z: 0.04, layer: 2, scale: 1.2, draw: drawWheel }));
    return d;
  }
  if (type === 'cavalry') {
    const leg = { parent: 'root', x0: -0.15, y0: 0, x1: 0.17, y1: 0.8, pivot: [0.01, 0.74] };
    add({ ...leg, name: 'legA', pos: [0.4, 0.76], z: 0, layer: 0, draw: p => drawHorseLeg(p, C, true) });
    add({ ...leg, name: 'legB', pos: [-0.5, 0.76], z: 0, layer: 0, draw: p => drawHorseLeg(p, C, true) });
    add({ name: 'horse', parent: 'root', x0: -1.2, y0: 0, x1: 1.28, y1: 1.82, pivot: [0, 0], pos: [0, 0], z: 0.02, layer: 1, draw: p => drawHorse(p, C) });
    add({ ...leg, name: 'legC', pos: [0.42, 0.76], z: 0.035, layer: 2, draw: p => drawHorseLeg(p, C, false) });
    add({ ...leg, name: 'legD', pos: [-0.48, 0.76], z: 0.035, layer: 2, draw: p => drawHorseLeg(p, C, false) });
    add({ name: 'rider', parent: 'horse', x0: -0.42, y0: -0.66, x1: 0.46, y1: 1.3, pivot: [0, 0], pos: [-0.05, 1.13], z: 0.05, layer: 3, draw: p => drawRider(p, C) });
    add({ name: 'lance', parent: 'rider', x0: -0.45, y0: -0.2, x1: 2.5, y1: 0.7, pivot: [0, 0.52], pos: [0.17, 0.52], z: -0.012, layer: 3.5, rot: 0.3, draw: p => drawLance(p, C) });
    return d;
  }
  // 步兵：剑士 / 弓手 / 盾兵 / 医疗兵共用一套骨架
  const bodyDraw = { sword: drawSoldierBody, archer: drawArcherBody, guard: drawGuardBody, medic: drawMedicBody, mage: drawMageBody, bomber: drawBomberBody, scout: drawScoutBody }[type];
  const sleeve = type === 'archer' ? C.dark : type === 'medic' ? '#ffffff' : C.main;
  add({ name: 'legL', parent: 'root', x0: -0.16, y0: 0, x1: 0.26, y1: 0.76, pivot: [0.02, 0.66], pos: [-0.1, 0.66], z: 0, layer: 0, draw: p => drawLeg(p, C) });
  add({ name: 'legR', parent: 'root', x0: -0.16, y0: 0, x1: 0.26, y1: 0.76, pivot: [0.02, 0.66], pos: [0.1, 0.66], z: 0.012, layer: 1, draw: p => drawLeg(p, C) });
  add({ name: 'body', parent: 'body', x0: -0.66, y0: -0.06, x1: 0.42, y1: type === 'mage' ? 1.48 : 1.18, pivot: [0, 0], pos: [0, 0], z: 0.03, layer: 2, draw: p => bodyDraw(p, C) });
  const armBox = { parent: 'body', y0: -0.56, y1: 0.52, pivot: [0, 0.45] };
  if (type === 'sword') {
    add({ ...armBox, name: 'armOff', x0: -0.5, x1: 0.3, pos: [-0.17, 0.45], z: 0.045, layer: 3, draw: p => {
      drawArm(p, C, -0.2, 0.06, C.main);
      p.shape(Pen.circle(-0.2, 0.03, 0.27, 22), { fill: C.dark, lw: 0.024, jitter: 0.004 });
      p.shape(Pen.circle(-0.2, 0.03, 0.2, 22), { stroke: C.accent, lw: 0.03, jitter: 0.004 });
      p.shape(Pen.star(-0.2, 0.03, 0.115, 0.048), { fill: C.light, lw: 0.012, jitter: 0.002, streaks: false });
    } });
    add({ ...armBox, name: 'armMain', x0: -0.2, x1: 0.3, pos: [0.17, 0.45], z: 0.05, layer: 4, draw: p => drawArm(p, C, 0.06, 0.03, C.main) });
    add({ name: 'weapon', parent: 'armMain', x0: -0.16, y0: -0.15, x1: 0.86, y1: 0.15, pivot: [0, 0], pos: [0.06, -0.42], z: -0.012, layer: 3.5, rot: 0.6, draw: drawSword });
  } else if (type === 'guard') {
    // 长矛在身后那只手上，大盾举在身前
    add({ ...armBox, name: 'armMain', x0: -0.2, x1: 0.3, pos: [-0.15, 0.45], z: 0.04, layer: 2.6, draw: p => drawArm(p, C, 0.06, 0.03, C.main) });
    add({ name: 'weapon', parent: 'armMain', x0: -0.4, y0: -0.12, x1: 1.16, y1: 0.12, pivot: [0, 0], pos: [0.06, -0.42], z: -0.006, layer: 2.4, rot: 0.6, draw: drawSpear });
    add({ ...armBox, name: 'armOff', x0: -0.56, x1: 0.34, pos: [0.2, 0.45], z: 0.06, layer: 4, draw: p => { drawArm(p, C, -0.06, 0.05, C.main); drawTowerShield(p, C); } });
  } else if (type === 'scout') {
    add({ ...armBox, name: 'armOff', x0: -0.3, x1: 0.3, pos: [-0.17, 0.45], z: 0.045, layer: 3, draw: p => drawArm(p, C, -0.04, 0.03, C.light) });
    add({ ...armBox, name: 'armMain', x0: -0.2, x1: 0.3, pos: [0.17, 0.45], z: 0.05, layer: 4, draw: p => drawArm(p, C, 0.06, 0.03, C.light) });
    add({ name: 'weapon', parent: 'armMain', x0: -0.16, y0: -0.15, x1: 0.86, y1: 0.15, pivot: [0, 0], pos: [0.06, -0.42], z: -0.012, layer: 3.5, rot: 0.6, scale: 0.62, draw: drawSword });
  } else if (type === 'mage' || type === 'bomber') {
    add({ ...armBox, name: 'armOff', x0: -0.3, x1: 0.3, pos: [-0.17, 0.45], z: 0.045, layer: 3, draw: p => drawArm(p, C, -0.04, 0.03, sleeve) });
    add({ ...armBox, name: 'armMain', x0: -0.2, x1: 0.3, pos: [0.17, 0.45], z: 0.05, layer: 4, draw: p => drawArm(p, C, 0.06, 0.03, sleeve) });
    if (type === 'mage') add({ name: 'weapon', parent: 'armMain', x0: -0.56, y0: -0.14, x1: 1.04, y1: 0.14, pivot: [0, 0], pos: [0.06, -0.42], z: -0.012, layer: 3.5, rot: 1.2, draw: p => drawPenStaff(p, C) });
    else add({ name: 'weapon', parent: 'armMain', x0: -0.06, y0: -0.16, x1: 0.84, y1: 0.22, pivot: [0, 0], pos: [0.06, -0.42], z: 0.012, layer: 4.5, rot: 0.9, draw: drawFirecracker });
  } else if (type === 'medic') {
    add({ ...armBox, name: 'armOff', x0: -0.3, x1: 0.3, pos: [-0.17, 0.45], z: 0.045, layer: 3, draw: p => drawArm(p, C, -0.04, 0.03, sleeve) });
    add({ ...armBox, name: 'armMain', x0: -0.2, x1: 0.3, pos: [0.17, 0.45], z: 0.05, layer: 4, draw: p => drawArm(p, C, 0.06, 0.03, sleeve) });
    add({ name: 'weapon', parent: 'armMain', x0: -0.1, y0: -0.15, x1: 0.56, y1: 0.15, pivot: [0, 0], pos: [0.06, -0.42], z: 0.012, layer: 4.5, rot: 0.5, draw: drawBandage });
  } else {
    add({ ...armBox, name: 'armOff', x0: -0.3, x1: 0.3, pos: [-0.17, 0.45], z: 0.045, layer: 3, draw: p => drawArm(p, C, -0.04, 0.03, C.dark) });
    add({ ...armBox, name: 'armMain', x0: -0.2, x1: 0.32, pos: [0.17, 0.45], z: 0.05, layer: 4, draw: p => drawArm(p, C, 0.08, 0.03, C.dark) });
    add({ name: 'weapon', parent: 'armMain', x0: -0.2, y0: -0.56, x1: 0.6, y1: 0.56, pivot: [0, 0], pos: [0.08, -0.42], z: -0.012, layer: 3.5, rot: 0.35, draw: drawBow });
  }
  return d;
}

// 所有部件 = 本来的样子 + 升星才亮出来的进化部件
function buildDefs(type, C) {
  const base = buildBase(type, C);
  return type.startsWith('hero_') ? base : base.concat(evoDefs(type, C, base));
}

/* ---------------- 进化造型：升到二星 / 三星才显示的部件 ---------------- */
function drawCrown(p, cy) {
  p.shape([[-0.2, cy], [0.24, cy], [0.28, cy + 0.2], [0.14, cy + 0.1], [0.02, cy + 0.25], [-0.1, cy + 0.1], [-0.24, cy + 0.2]], { fill: GOLD, smooth: false, lw: 0.02, jitter: 0.003, streaks: false });
  p.dot(0.02, cy + 0.07, 0.04, '#e2463c', { lw: 0.01 });
  for (const x of [-0.13, 0.17]) p.dot(x, cy + 0.06, 0.022, '#ffffff', { stroke: null });
}
const tri = (p, pts, fill, lw = 0.014) => p.shape(pts, { fill, smooth: false, lw, jitter: 0.002, streaks: false });

// 每个进化部件都画在它所装饰的那个部件（on）的坐标里，跟着那个部件一起动。
// star = 几星才显示；z = 比那个部件靠前（正）还是靠后（负）
function evoDefs(type, C, base) {
  const d = [], byName = {};
  for (const b of base) byName[b.name] = b;
  let n = 0;
  const ov = (on, star, box, z, draw, extra = {}) => {
    const b = byName[on];
    d.push({ name: 'evo' + n++, parent: on === 'body' && b.parent === 'body' ? 'body' : on, star, x0: box[0], y0: box[1], x1: box[2], y1: box[3], pivot: b.pivot, pos: [0, 0], z, layer: 9 + n, draw, ...extra });
  };
  const RED = '#e2463c', ROYAL = '#7a4fc0', ORANGE = '#f08a4b'; // 大块的装饰不用红蓝：那是两边的队伍颜色
  // 步兵三星：披风 + 金冠（法师是帽尖上一颗大金星）
  const royal = (crownY = 0.88) => {
    d.push({ name: 'evo' + n++, parent: 'body', star: 3, x0: -0.62, y0: 0, x1: 0.2, y1: 1.0, pivot: [0.06, 0.96], pos: [-0.1, 0.5], z: -0.014, layer: 1.5, draw: p => drawCape(p, { ...C, dark: ROYAL }) });
    if (type === 'mage') ov('body', 3, [-0.4, 1.1, 0.3, 1.75], 0.012, p => { p.shape(Pen.star(-0.06, 1.46, 0.2, 0.085), { fill: GOLD, lw: 0.016, jitter: 0.003, streaks: false }); p.dot(-0.06, 1.46, 0.04, '#ffffff', { stroke: null }); });
    else ov('body', 3, [-0.3, crownY - 0.04, 0.34, crownY + 0.3], 0.012, p => drawCrown(p, crownY));
  };
  if (type === 'sword') {
    // 双刀客：拿盾的那只手也握上一把刀
    d.push({ name: 'evo' + n++, parent: 'armOff', star: 2, x0: -0.16, y0: -0.15, x1: 0.86, y1: 0.15, pivot: [0, 0], pos: [-0.2, -0.39], z: 0.008, layer: 9, rot: 1.25, draw: drawSword });
    royal();
  } else if (type === 'archer') {
    // 连弩手：弓上横一根弩臂，多搭两支箭
    ov('weapon', 2, [-0.4, -0.34, 0.62, 0.34], 0.006, p => {
      p.shape([[-0.36, -0.05], [0.2, -0.04], [0.2, 0.04], [-0.36, 0.05]], { fill: '#6b4a34', smooth: false, lw: 0.016, jitter: 0.002, streaks: false });
      p.shape([[-0.36, -0.09], [-0.24, -0.09], [-0.24, 0.09], [-0.36, 0.09]], { fill: STEEL, smooth: false, lw: 0.012, jitter: 0.001, streaks: false });
      for (const y of [-0.2, 0.2]) { p.line(-0.08, y, 0.42, y * 0.6, '#e3b23f', 0.026); tri(p, [[0.4, y * 0.6 - 0.04], [0.52, y * 0.6], [0.4, y * 0.6 + 0.04]], INK, 0.006); }
    });
    royal(0.9);
  } else if (type === 'guard') {
    // 铁壁：盾面长出一圈钢刺
    ov('armOff', 2, [-0.66, -0.66, 0.42, 0.56], 0.008, p => {
      for (const [x, y, a] of [[-0.42, 0.3, 2.5], [0.18, 0.3, 0.7], [-0.47, -0.12, 3.14], [0.23, -0.12, 0], [-0.3, -0.46, 4.0], [0.06, -0.46, 5.4]]) {
        const cx = Math.cos(a), sy = Math.sin(a);
        tri(p, [[x - sy * 0.06, y + cx * 0.06], [x + cx * 0.19, y + sy * 0.19], [x + sy * 0.06, y - cx * 0.06]], STEEL);
      }
      p.shape(Pen.star(-0.12, 0.02, 0.17, 0.07, 8), { fill: STEEL, lw: 0.014, jitter: 0.002, streaks: false });
      p.dot(-0.12, 0.02, 0.05, RED, { lw: 0.01 });
    });
    royal();
  } else if (type === 'medic') {
    // 军医长：背上一只大药箱
    ov('body', 2, [-0.62, 0.1, -0.1, 0.72], -0.012, p => {
      p.shape(Pen.rrect(-0.56, 0.16, -0.16, 0.62, 0.05), { fill: '#ffffff', smooth: false, lw: 0.022, jitter: 0.003 });
      p.shape([[-0.42, 0.3], [-0.3, 0.3], [-0.3, 0.5], [-0.42, 0.5]], { fill: RED, smooth: false, stroke: null, offset: 0 });
      p.shape([[-0.46, 0.34], [-0.26, 0.34], [-0.26, 0.46], [-0.46, 0.46]], { fill: RED, smooth: false, stroke: null, offset: 0 });
      p.line(-0.5, 0.64, -0.22, 0.64, '#6b4a34', 0.03);
    });
    royal(0.98);
  } else if (type === 'mage') {
    // 大法师：笔尖那滴墨变成一圈带星星的光环
    ov('weapon', 2, [0.56, -0.36, 1.26, 0.36], 0.006, p => {
      p.shape(Pen.circle(0.9, 0, 0.2, 20), { stroke: GOLD, lw: 0.04, jitter: 0.004 });
      p.dot(0.9, 0, 0.12, '#bfe3ff', { lw: 0.016, jitter: 0.003 });
      p.dot(0.87, 0.04, 0.04, '#ffffff', { stroke: null });
      for (const a of [0.6, 2.6, 4.6]) p.shape(Pen.star(0.9 + Math.cos(a) * 0.28, Math.sin(a) * 0.28, 0.06, 0.025), { fill: GOLD, lw: 0.008, jitter: 0.001, streaks: false });
    });
    royal();
  } else if (type === 'bomber') {
    // 大爆竹：手里从一根变成一捆
    ov('weapon', 2, [-0.08, -0.4, 0.86, 0.44], 0.006, p => {
      for (const y of [0.2, -0.2]) {
        p.shape([[0, y - 0.1], [0.46, y - 0.1], [0.46, y + 0.1], [0, y + 0.1]], { fill: RED, smooth: false, lw: 0.02, jitter: 0.002 });
        p.strokeOpen([[0.46, y], [0.54, y + 0.05], [0.6, y]], '#6b4a34', 0.016, { smooth: true, jitter: 0.002 });
        p.shape(Pen.star(0.64, y + 0.03, 0.07, 0.03, 6), { fill: '#ffd23a', lw: 0.008, jitter: 0.002, streaks: false });
      }
      p.shape([[0.18, -0.32], [0.28, -0.32], [0.28, 0.32], [0.18, 0.32]], { fill: GOLD, smooth: false, lw: 0.012, jitter: 0.001, streaks: false });
    });
    royal(0.92);
  } else if (type === 'scout') {
    // 游骑兵：脖子上一条长长的红围巾
    ov('body', 2, [-1.0, 0.26, 0.0, 0.92], -0.012, p => {
      p.shape([[-0.08, 0.56], [-0.5, 0.78], [-0.92, 0.66], [-0.7, 0.58], [-0.9, 0.42], [-0.5, 0.5], [-0.1, 0.44]], { fill: ORANGE, lw: 0.018, jitter: 0.004 });
      p.strokeOpen([[-0.2, 0.56], [-0.5, 0.66], [-0.8, 0.62]], 'rgba(255,255,255,0.35)', 0.02, { smooth: true, jitter: 0.003 });
    });
    royal(0.92);
  } else if (type === 'cavalry') {
    // 重骑兵：马披上甲；三星镶金、头上一根金角
    const box = [-1.2, 0, 1.34, 1.9];
    ov('horse', 2, box, 0.004, p => {
      p.shape([[0.62, 1.5], [0.8, 1.6], [0.98, 1.52], [1.13, 1.34], [0.96, 1.3], [0.78, 1.38]], { fill: STEEL, lw: 0.018, jitter: 0.003 });
      p.dot(0.84, 1.47, 0.03, INK, { stroke: null });
      p.shape([[0.3, 1.2], [0.52, 1.18], [0.66, 0.98], [0.54, 0.72], [0.28, 0.68]], { fill: STEEL, lw: 0.02, jitter: 0.004 });
      p.shape([[-0.68, 1.0], [-0.5, 1.2], [-0.4, 1.2], [-0.44, 0.84], [-0.56, 0.76]], { fill: STEEL, lw: 0.02, jitter: 0.004 });
      for (const [x, y] of [[0.36, 1.08], [0.52, 0.94], [0.4, 0.8], [-0.54, 1.02], [-0.5, 0.86]]) p.dot(x, y, 0.022, '#3a3f47', { stroke: null });
    });
    ov('horse', 3, box, 0.008, p => {
      tri(p, [[0.84, 1.56], [0.98, 1.84], [0.98, 1.5]], GOLD);
      p.strokeOpen([[0.3, 1.2], [0.52, 1.18], [0.66, 0.98], [0.54, 0.72], [0.28, 0.68]], GOLD, 0.03, { smooth: false, jitter: 0.003 });
      p.strokeOpen([[-0.5, 1.2], [-0.68, 1.0], [-0.56, 0.76]], GOLD, 0.03, { smooth: false, jitter: 0.003 });
      p.shape(Pen.star(0.46, 0.94, 0.09, 0.038), { fill: GOLD, lw: 0.01, jitter: 0.002, streaks: false });
    });
  } else if (type === 'tank') {
    // 重型坦克：双管炮 + 炮塔加挂装甲；三星车体挂裙甲、车头一根撞角
    ov('turret', 2, [-0.5, 0, 1.3, 0.68], 0.004, p => {
      p.shape([[0.3, 0.07], [1.1, 0.08], [1.1, 0.18], [0.3, 0.19]], { fill: '#3b4048', smooth: false, lw: 0.02, streaks: false, jitter: 0.003 });
      p.shape([[1.06, 0.045], [1.2, 0.05], [1.2, 0.21], [1.06, 0.215]], { fill: '#2a2e35', smooth: false, lw: 0.016, streaks: false, jitter: 0.002 });
      p.shape([[0.12, 0.45], [0.35, 0.3], [0.37, 0.06], [0.2, 0.06]], { fill: STEEL, smooth: false, lw: 0.02, jitter: 0.003 });
      for (const y of [0.14, 0.3]) p.dot(0.28, y, 0.02, '#3a3f47', { stroke: null });
    });
    ov('hull', 3, [-1.12, 0.3, 1.6, 0.9], 0.004, p => {
      p.shape([[-1.0, 0.37], [1.04, 0.37], [1.0, 0.53], [-0.98, 0.53]], { fill: STEEL, smooth: false, lw: 0.022, jitter: 0.003 });
      for (let x = -0.84; x <= 0.9; x += 0.29) p.dot(x, 0.45, 0.024, '#3a3f47', { stroke: null });
      tri(p, [[1.12, 0.7], [1.52, 0.5], [1.18, 0.42]], STEEL, 0.02);
      p.shape(Pen.star(-0.02, 0.66, 0.2, 0.085), { fill: GOLD, lw: 0.016, jitter: 0.003, streaks: false });
    });
  } else if (type === 'catapult') {
    // 巨型投石车：横梁箍上铁箍、车头装撞角；三星架顶插一面金星旗
    ov('frame', 2, [-1.12, 0.2, 1.5, 1.32], 0.004, p => {
      for (const x of [-0.92, -0.5, 0.38, 0.8]) p.shape([[x, 0.24], [x + 0.12, 0.24], [x + 0.12, 0.48], [x, 0.48]], { fill: '#4a4f57', smooth: false, lw: 0.014, jitter: 0.002, streaks: false });
      tri(p, [[1.04, 0.47], [1.44, 0.36], [1.0, 0.25]], STEEL, 0.02);
    });
    ov('frame', 3, [-0.4, 0.4, 0.8, 2.0], 0.008, p => {
      p.line(0.02, 1.2, 0.02, 1.92, '#6b4a34', 0.034);
      p.shape([[0.04, 1.92], [0.66, 1.76], [0.04, 1.54]], { fill: C.main, lw: 0.016, jitter: 0.003 });
      p.shape(Pen.star(0.24, 1.74, 0.1, 0.042), { fill: GOLD, lw: 0.01, jitter: 0.002, streaks: false });
      p.shape([[-0.27, 0.5], [0.27, 0.5], [0.23, 0.82], [-0.23, 0.82]], { fill: GOLD, smooth: false, lw: 0.02, jitter: 0.003 });
      p.shape(Pen.star(0, 0.655, 0.105, 0.045), { fill: '#ffffff', lw: 0.011, jitter: 0.002, streaks: false });
    });
  } else if (type === 'plane') {
    // 王牌机：红机头 + 机翼两道红杠；三星金尾翼、机翼上一颗金星
    const box = [-1.0, -0.34, 1.1, 0.62];
    ov('main', 2, box, 0.004, p => {
      tri(p, [[0.6, 0.165], [1.0, 0.1], [0.56, 0.03]], ORANGE, 0.018);
      p.shape([[0.0, 0.2], [0.12, 0.185], [0.02, 0.01], [-0.1, 0.01]], { fill: ORANGE, smooth: false, stroke: null, offset: 0 });
      p.shape([[0.24, 0.17], [0.36, 0.155], [0.28, 0.04], [0.16, 0.025]], { fill: ORANGE, smooth: false, stroke: null, offset: 0 });
    });
    ov('main', 3, box, 0.008, p => {
      tri(p, [[-0.9, 0.34], [-0.56, 0.3], [-0.66, 0.1]], GOLD, 0.018);
      p.shape(Pen.star(-0.3, 0.2, 0.15, 0.064), { fill: GOLD, lw: 0.012, jitter: 0.002, streaks: false });
      p.shape([[-0.02, 0.34], [-0.4, 0.56], [-0.62, 0.46], [-0.3, 0.4]], { fill: ROYAL, lw: 0.012, jitter: 0.003 });
    });
  } else if (type === 'balloon') {
    // 炸弹气球：篮子底下换成一颗大炸弹，旁边再挂两颗小的；三星气球箍上金带、顶上一顶金冠
    const box = [-0.9, -0.12, 0.9, 3.05];
    ov('main', 2, box, 0.004, p => {
      for (const x of [-0.3, 0.3]) { p.line(x, 0.36, x, 0.26, '#22304f', 0.02); p.dot(x, 0.2, 0.1, '#22304f', { lw: 0.014, jitter: 0.002 }); }
      p.dot(0, 0.14, 0.22, '#1b2233', { lw: 0.02, jitter: 0.003 });
      p.dot(-0.07, 0.21, 0.05, 'rgba(255,255,255,0.5)', { stroke: null });
      p.strokeOpen([[0.12, 0.3], [0.2, 0.38], [0.27, 0.33]], '#6b4a34', 0.016, { smooth: true, jitter: 0.002 });
      p.shape(Pen.star(0.3, 0.36, 0.07, 0.03, 6), { fill: '#ffd23a', lw: 0.008, jitter: 0.002, streaks: false });
    });
    ov('main', 3, box, 0.008, p => {
      p.strokeOpen([[-0.76, 1.8], [-0.3, 1.7], [0.3, 1.7], [0.76, 1.8]], GOLD, 0.07, { smooth: true, jitter: 0.004 });
      p.strokeOpen([[-0.62, 2.42], [0, 2.34], [0.62, 2.42]], GOLD, 0.05, { smooth: true, jitter: 0.004 });
      drawCrown(p, 2.72);
    });
  } else if (type === 'tower') {
    // 连发塔：钉帽上多一门炮、底座包上铁皮；三星再朝后架一门、钉帽镶金
    const box = [-0.95, 0, 0.95, 2.85];
    ov('main', 2, box, 0.004, p => {
      p.shape([[0.04, 2.42], [0.84, 2.6], [0.84, 2.74], [0.04, 2.58]], { fill: '#2f333b', smooth: false, lw: 0.018, jitter: 0.002, streaks: false });
      for (const s of [-1, 1]) p.shape([[s * 0.82, 0.02], [s * 0.5, 0.02], [s * 0.5, 0.62], [s * 0.78, 0.62]], { fill: STEEL, smooth: false, lw: 0.02, jitter: 0.003 });
      for (const x of [-0.66, 0.66]) for (const y of [0.16, 0.48]) p.dot(x, y, 0.024, '#3a3f47', { stroke: null });
    });
    ov('main', 3, box, 0.008, p => {
      p.shape([[-0.1, 2.16], [-0.82, 2.3], [-0.82, 2.44], [-0.1, 2.34]], { fill: '#2f333b', smooth: false, lw: 0.018, jitter: 0.002, streaks: false });
      p.shape([[-0.5, 1.86], [0.5, 1.86], [0.47, 1.96], [-0.47, 1.96]], { fill: GOLD, smooth: false, lw: 0.016, jitter: 0.002, streaks: false });
      p.shape(Pen.star(0, 0.34, 0.2, 0.085), { fill: GOLD, lw: 0.014, jitter: 0.002, streaks: false });
    });
  } else if (type === 'hut') {
    // 兵营：两边扎上木栅栏；三星屋脊镶金、门上一颗大金星
    const box = [-1.4, 0, 1.4, 2.3];
    ov('main', 2, box, 0.004, p => {
      for (const x of [-1.34, -1.14, -0.94, -0.74, -0.54, 0.4, 0.6, 0.8, 1.0, 1.2]) tri(p, [[x, 0.02], [x + 0.15, 0.02], [x + 0.15, 0.4], [x + 0.075, 0.54], [x, 0.4]], WOODC, 0.016);
      p.line(-1.34, 0.26, -0.4, 0.26, '#6b4a34', 0.03);
      p.line(0.4, 0.26, 1.35, 0.26, '#6b4a34', 0.03);
    });
    ov('main', 3, box, 0.008, p => {
      p.strokeOpen([[-0.9, 0.46], [0, 1.7], [0.9, 0.46]], GOLD, 0.06, { smooth: false, jitter: 0.004 });
      p.shape(Pen.star(0, 1.16, 0.2, 0.085), { fill: GOLD, lw: 0.014, jitter: 0.002, streaks: false });
    });
  } else if (type === 'giant') {
    // 震地巨人：头顶一排钢刺、橡皮锤钉满铆钉；三星胸口换成大金星、头顶的刺镀金
    const box = [-1.34, 0, 1.62, 3.45];
    const spikes = (p, fill) => { for (let x = -0.66; x <= 0.7; x += 0.34) tri(p, [[x, 3.0], [x + 0.26, 3.0], [x + 0.13, 3.36]], fill, 0.02); };
    ov('main', 2, box, 0.004, p => {
      spikes(p, STEEL);
      for (const x of [0.98, 1.2, 1.4]) for (const y of [0.94, 1.14]) p.dot(x, y, 0.04, '#3a3f47', { stroke: null });
      p.shape([[-1.24, 2.16], [-0.78, 2.2], [-0.8, 1.96], [-1.24, 1.92]], { fill: STEEL, smooth: false, lw: 0.022, jitter: 0.003 });
      p.shape([[0.82, 2.18], [1.26, 2.14], [1.28, 1.9], [0.84, 1.94]], { fill: STEEL, smooth: false, lw: 0.022, jitter: 0.003 });
    });
    ov('main', 3, box, 0.008, p => {
      spikes(p, GOLD);
      p.shape(Pen.star(0, 1.47, 0.36, 0.15), { fill: GOLD, lw: 0.02, jitter: 0.003, streaks: false });
      p.strokeOpen([[-0.92, 2.02], [0.92, 2.02]], GOLD, 0.05, { smooth: false, jitter: 0.003 });
    });
  }
  return d;
}

// 英雄木偶。所有人共用同一套骨架（腿 / 身体 / 主手 / 副手），手里的东西各不相同。
// 部件名：legL legR body armOff armMain weapon（主手），可选 cape / off（副手）
const HERO_SCALE = { knight: 1.3, ruler: 1.24, tape: 1.38, marker: 1.26, compass: 1.24, origami: 1.24 };
function buildHero(id, C) {
  const d = [], S = HERO_SCALE[id] || 1.3;
  const add = o => d.push({ ...o, scale: S, x0: o.x0 * S, y0: o.y0 * S, x1: o.x1 * S, y1: o.y1 * S, pivot: [o.pivot[0] * S, o.pivot[1] * S], pos: [o.pos[0] * S, o.pos[1] * S] });
  const wide = id === 'tape' ? 1.3 : 1;
  const leg = { parent: 'root', x0: -0.16, y0: 0, x1: 0.26, y1: 0.76, pivot: [0.02, 0.66] };
  const arm = { parent: 'body', y0: -0.6, y1: 0.52, pivot: [0, 0.45] };
  const sleeve = id === 'ruler' || id === 'compass' ? C.dark : id === 'marker' ? '#ffffff' : id === 'origami' ? '#fff7e6' : C.main;
  add({ ...leg, name: 'legL', pos: [-0.11 * wide, 0.66], z: 0, layer: 0, draw: p => drawLeg(p, C) });
  if (id === 'knight' || id === 'compass') add({ name: 'cape', parent: 'body', x0: -0.62, y0: 0, x1: 0.2, y1: 1.0, pivot: [0.06, 0.96], pos: [-0.1, 0.5], z: -0.012, layer: 1.5, draw: p => drawCape(p, C) });
  add({ ...leg, name: 'legR', pos: [0.11 * wide, 0.66], z: 0.012, layer: 1, draw: p => drawLeg(p, C) });
  const bodyDraw = { knight: p => drawHeroBody(p, C), ruler: p => drawRulerBody(p, C), tape: p => drawTapeBody(p, C), marker: p => drawMedicBody(p, C), compass: p => drawCompassBody(p, C), origami: p => drawOrigamiBody(p, C) }[id];
  add({ name: 'body', parent: 'body', x0: -0.66, y0: 0, x1: 0.44, y1: 1.26, pivot: [0, 0], pos: [0, 0], z: 0.03, layer: 2, draw: bodyDraw });
  add({ ...arm, name: 'armOff', x0: -0.3, x1: 0.3, pos: [-0.17, 0.45], z: 0.045, layer: 3, draw: p => drawArm(p, C, -0.04, 0.03, sleeve) });
  add({ ...arm, name: 'armMain', x0: -0.2, x1: id === 'ruler' ? 0.32 : 0.3, pos: [0.17, 0.45], z: 0.05, layer: 4, draw: p => drawArm(p, C, 0.08, 0.03, sleeve) });
  if (id === 'knight') add({ name: 'weapon', parent: 'armMain', x0: -0.42, y0: -0.14, x1: 2.05, y1: 0.14, pivot: [0, 0], pos: [0.078, -0.546], z: -0.012, layer: 3.5, rot: 0.9, draw: drawPencil });
  else if (id === 'ruler') add({ name: 'weapon', parent: 'armMain', x0: -0.26, y0: -0.86, x1: 0.66, y1: 0.86, pivot: [0, 0], pos: [0.08, -0.42], z: -0.012, layer: 3.5, rot: 0.35, draw: drawRulerBow });
  else if (id === 'tape') {
    add({ name: 'weapon', parent: 'armMain', x0: -0.2, y0: -0.16, x1: 0.98, y1: 0.16, pivot: [0, 0], pos: [0.06, -0.44], z: -0.012, layer: 3.5, rot: 0.6, draw: drawGlueMace });
    add({ name: 'off', parent: 'armOff', x0: -0.56, y0: -0.78, x1: 0.7, y1: 0.56, pivot: [0, 0], pos: [-0.12, -0.4], z: 0.06, layer: 4.5, draw: p => drawTapeRoll(p, C) });
  } else if (id === 'compass') add({ name: 'weapon', parent: 'armMain', x0: -0.24, y0: -0.36, x1: 1.34, y1: 0.26, pivot: [0, 0], pos: [0.07, -0.44], z: -0.012, layer: 3.5, rot: 0.7, draw: drawCompassWeapon });
  else if (id === 'origami') add({ name: 'weapon', parent: 'armMain', x0: -0.16, y0: -0.24, x1: 0.96, y1: 0.34, pivot: [0, 0], pos: [0.07, -0.44], z: 0.012, layer: 4.5, rot: 0.45, draw: drawPaperPlane });
  else add({ name: 'weapon', parent: 'armMain', x0: -0.14, y0: -0.16, x1: 1.24, y1: 0.16, pivot: [0, 0], pos: [0.07, -0.44], z: -0.012, layer: 3.5, rot: 0.5, draw: drawHighlighter });
  return d;
}

/* ---------------- 贴图与几何体 ---------------- */
const texCache = new Map();

function partTexture(type, team, d) {
  const key = `${type}_${team}_${d.name}`;
  let tex = texCache.get(key);
  if (!tex) {
    const w = d.x1 - d.x0, h = d.y1 - d.y0, sc = d.scale || 1;
    const { canvas, ctx } = makeCanvas(w * PX + PAD * 2, h * PX + PAD * 2);
    const pen = new Pen(ctx, x => PAD + (x * sc - d.x0) * PX, y => PAD + (d.y1 - y * sc) * PX, PX * sc, 1000 + d.layer * 17 + d.name.length);
    d.draw(pen);
    tex = canvasTexture(canvas);
    texCache.set(key, tex);
  }
  return tex;
}

function partGeometry(d) {
  const w = d.x1 - d.x0, h = d.y1 - d.y0, padU = PAD / PX;
  const W = w + padU * 2, H = h + padU * 2;
  const geo = new THREE.PlaneGeometry(W, H);
  const u = (d.pivot[0] - d.x0 + padU) / W, v = (d.pivot[1] - d.y0 + padU) / H;
  geo.translate((0.5 - u) * W, (0.5 - v) * H, 0);
  return geo;
}

function easeOutBack(t) {
  const c1 = 1.70158, c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

// 关键帧插值：keys = [[时间, 值], ...]
function kf(p, keys) {
  if (p <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [t1, v1] = keys[i];
    if (p <= t1) {
      const [t0, v0] = keys[i - 1];
      const t = (p - t0) / (t1 - t0);
      return v0 + (v1 - v0) * t * t * (3 - 2 * t);
    }
  }
  return keys[keys.length - 1][1];
}

// 英雄攻击动作的关键帧：[进度, 角度]。bow = 像弓手那样先抬手再放
const HERO_ATK = {
  knight: { arm: [[0, 0.08], [0.32, -2.3], [0.5, 1.05], [1, 0.08]], wpn: [[0, 0.9], [0.32, -0.45], [0.5, 0.3], [1, 0.9]], off: [[0, -0.05], [0.32, -1.7], [0.5, 0.8], [1, -0.05]], lean: 0.2, lunge: 0.12 },
  ruler: { arm: [[0, 0.06], [0.28, 1.5], [0.62, 1.5], [1, 0.06]], off: [[0, -0.05], [0.3, 1.75], [0.55, 1.75], [0.68, -0.45], [1, -0.05]], lean: 0.05, lunge: 0, bow: true },
  tape: { arm: [[0, 0.1], [0.4, -1.9], [0.6, 0.7], [1, 0.1]], wpn: [[0, 0.6], [0.4, -0.6], [0.6, 0.1], [1, 0.6]], off: [[0, -0.05], [0.4, -0.45], [1, -0.3]], lean: 0.14, lunge: 0.08 },
  marker: { arm: [[0, 0.1], [0.25, -1.5], [0.45, 0.7], [1, 0.1]], wpn: [[0, 0.5], [0.25, 0], [0.45, 0.8], [1, 0.5]], off: [[0, -0.05], [0.3, -0.9], [1, -0.05]], lean: 0.08, lunge: 0.04 },
  compass: { arm: [[0, 0.08], [0.26, -1.0], [0.48, 1.25], [1, 0.08]], wpn: [[0, 0.7], [0.26, 0.9], [0.48, 0.1], [1, 0.7]], off: [[0, -0.05], [0.26, -1.1], [0.48, 0.5], [1, -0.05]], lean: 0.22, lunge: 0.2 },
  origami: { arm: [[0, 0.1], [0.28, -1.9], [0.45, 0.9], [1, 0.1]], wpn: [[0, 0.45], [0.28, 0.2], [0.45, 0.7], [1, 0.45]], off: [[0, -0.05], [0.3, -0.6], [1, -0.05]], lean: 0.08, lunge: 0.05 },
};

/* ---------------- 木偶（纯节点树） ---------------- */
export class UnitVisual {
  constructor(type, team) {
    this.type = type;
    this.team = team;
    this.key = type + '_' + team;
    this.heroId = type.startsWith('hero_') ? type.slice(5) : null;
    this.spec = SPEC[type];
    this.bodyY = this.spec.bodyY;
    this.defs = buildDefs(type, palette(team));
    this.root = new THREE.Object3D();
    this.body = new THREE.Object3D();
    this.body.position.y = this.bodyY;
    this.root.add(this.body);
    this.P = {};
    for (const d of this.defs) {
      const n = new THREE.Object3D();
      n.position.set(d.pos[0], d.pos[1], d.z);
      if (d.star) n.rotation.z = d.rot || 0;
      const parent = d.parent === 'body' ? this.body : d.parent === 'root' ? this.root : this.P[d.parent];
      parent.add(n);
      this.P[d.name] = n;
    }
    // 血条
    const bw = this.spec.barW;
    this.hp = new THREE.Object3D();
    this.hp.position.set(0, this.spec.hpY, 0.3);
    this.hpBg = new THREE.Object3D();
    this.hpBg.scale.set(bw, 0.13, 1);
    this.hpFill = new THREE.Object3D();
    this.hpFill.scale.set(bw * 0.94, 0.078, 1);
    this.hpFill.position.set(-bw * 0.47, 0, 0.003);
    this.hp.add(this.hpBg, this.hpFill);
    this.root.add(this.hp);
    // 头顶的金星：二星、三星的兵一眼认得出来
    this.stars = new THREE.Object3D();
    this.stars.position.set(0, this.spec.hpY, 0.3);
    this.pips = [0, 1, 2].map(() => new THREE.Object3D());
    this.stars.add(...this.pips);
    this.root.add(this.stars);

    this.phase = Math.random() * Math.PI * 2;
    this.melee = type !== 'archer'; // 挥砍的动作（弓手是拉弓）
    this.baseWpn = type === 'archer' ? 0.35 : type === 'medic' ? 0.5 : type === 'mage' ? 1.2 : type === 'bomber' ? 0.9 : 0.6;
    this.reset(0, 0);
  }

  reset(x, z) {
    this.root.position.set(x, 0, z);
    this.root.rotation.set(0, 0, 0);
    this.body.rotation.set(0, 0, 0);
    this.body.position.set(0, this.bodyY, 0);
    for (const d of this.defs) {
      const n = this.P[d.name];
      n.position.set(d.pos[0], d.pos[1], d.z);
      n.rotation.set(0, 0, d.star ? d.rot || 0 : 0);
    }
    this.face = this.faceTarget = this.team === 0 ? 1 : -1;
    this.walkT = Math.random() * 6;
    this.curMove = 0;
    this.wheelRot = 0;
    this.flashT = 0;
    this.flashV = 0;
    this.ghostV = 0; // 潜行时变成影子的程度 0～1
    this.big = 1; // 合成升星后个头变大
    this.starN = 1; // 几星（头顶画几颗金星）
    this.colB = 1; // 当前写进实例颜色的亮度倍数
    this.flashDirty = true; // 复用旧木偶时把上一个单位留下的颜色刷掉
    this.frac = 1;
    this.spawnT = 1;
    this.hp.visible = false;
    this.root.visible = true;
    this.root.scale.set(this.face * SCALE, SCALE, 1);
  }

  spawn(delay = 0) { this.spawnT = -delay; this.root.visible = false; }
  flash() { this.flashT = 0.12; }

  // s: { x, y, z, camX, camZ, face, move, attack, stretch, time, speed, showHp, frac, stun, dash, leap, ghost }
  animate(dt, s) {
    const P = this.P;
    this.root.position.set(s.x, s.y || 0, s.z); // y：站在纸山上时被抬高
    if (s.hidden) { this.root.visible = this.hp.visible = false; return; } // 对手潜行中：不画
    this.root.rotation.y = Math.atan2(s.camX - s.x, s.camZ - s.z);

    // 朝向：沿 X 镜像翻面
    if (s.face) this.faceTarget = s.face;
    const df = this.faceTarget - this.face;
    if (df !== 0) this.face = Math.abs(df) < 0.2 ? this.faceTarget : this.face + Math.sign(df) * Math.min(Math.abs(df), dt * 11);

    // 出场：从纸上“画”出来，带一点回弹
    this.spawnT += dt / 0.38;
    if (this.spawnT < 0) { this.root.visible = false; return; }
    this.root.visible = true;
    let pop = 1;
    if (this.spawnT < 1) pop = easeOutBack(Math.max(0, this.spawnT));
    const fx = Math.abs(this.face) < 0.05 ? (this.face < 0 ? -0.05 : 0.05) : this.face;
    const sx = fx * (0.55 + 0.45 * pop) * SCALE * this.big, sy = Math.max(0.001, s.stretch * pop * SCALE * this.big);
    this.root.scale.set(sx, sy, 1);

    // 受击闪白（实例颜色提亮）；潜行则变成深色的影子（压暗、带一点青灰）
    let f = 0;
    if (this.flashT > 0) { this.flashT -= dt; f = Math.max(0, this.flashT / 0.12); }
    const gv = s.ghost ? 1 : 0;
    this.ghostV += (gv - this.ghostV) * Math.min(1, dt * 9);
    if (Math.abs(gv - this.ghostV) < 0.02) this.ghostV = gv;
    this.flashV = f;
    const b = Math.max(1 + f * 1.1 - this.ghostV * 0.58, 0.3);
    if (Math.abs(b - this.colB) > 0.02) { this.colB = b; this.flashDirty = true; }

    // 血条（抵消父级的缩放）
    if (s.showHp && pop >= 1) {
      this.hp.visible = true;
      this.hp.scale.set(1 / sx, 1 / sy, 1);
      this.frac = Math.max(0, s.frac);
      this.hpFill.scale.x = Math.max(0.001, this.spec.barW * 0.94 * this.frac);
    } else this.hp.visible = false;
    if (this.starN > 1) {
      this.stars.scale.set(1 / sx, 1 / sy, 1);
      const bob = 0.05 * Math.sin(s.time * 3 + this.phase);
      for (let i = 0; i < this.starN; i++) this.pips[i].position.set((i - (this.starN - 1) / 2) * 0.46, 0.3 + bob, 0);
    }

    this.curMove += (s.move - this.curMove) * Math.min(1, dt * 14);
    if (this.type === 'tank') this.poseTank(dt, s);
    else if (this.spec.prop) this.poseProp(dt, s);
    else if (this.type === 'catapult') this.poseCatapult(dt, s);
    else if (this.type === 'cavalry') this.poseCavalry(dt, s);
    else if (this.heroId) this.poseHero(dt, s);
    else this.poseSoldier(dt, s);
  }

  poseSoldier(dt, s) {
    const P = this.P, m = this.curMove;
    this.walkT += dt * 10.5 * m;
    const w = this.walkT, tm = s.time + this.phase;
    const amp = Math.min(1.35, 0.72 + 0.42 * s.stretch) * m;
    const idle = 1 - m;
    const legL = Math.sin(w) * 0.5 * amp;
    let armMain = 0.06 + Math.sin(w) * 0.2 * amp + Math.sin(tm * 1.7) * 0.035 * idle;
    let armOff = -0.05 - Math.sin(w) * 0.28 * amp + Math.sin(tm * 1.6 + 1) * 0.035 * idle;
    let wpn = this.baseWpn + Math.sin(tm * 1.3) * 0.03 * idle;
    let lean = -0.07 * m, lunge = 0;
    let bob = 0.045 * Math.abs(Math.cos(w)) * amp + 0.012 * Math.sin(tm * 2.2) * idle;
    if (s.stun > 0) lean += Math.sin(s.time * 45) * 0.07;
    if (s.attack >= 0) {
      const p = s.attack;
      const b = Math.sin(Math.min(1, p) * Math.PI);
      if (this.melee) {
        armMain = kf(p, [[0, 0.06], [0.3, -2.0], [0.5, 0.95], [1, 0.06]]);
        wpn = kf(p, [[0, this.baseWpn], [0.3, this.baseWpn - 1.4], [0.5, this.baseWpn - 0.75], [1, this.baseWpn]]);
        armOff = kf(p, [[0, -0.05], [0.3, -0.55], [1, -0.05]]);
        lean = -0.16 * b;
        lunge = 0.09 * b;
      } else {
        armMain = kf(p, [[0, 0.06], [0.28, 1.5], [0.62, 1.5], [1, 0.06]]);
        armOff = kf(p, [[0, -0.05], [0.3, 1.75], [0.55, 1.75], [0.68, -0.45], [1, -0.05]]);
        wpn = 0.35 - armMain;
        lean = -0.05 * b;
      }
    }
    P.legL.rotation.z = legL;
    P.legR.rotation.z = -legL;
    P.armMain.rotation.z = armMain;
    P.armOff.rotation.z = this.type === 'guard' ? -0.12 + armOff * 0.25 : armOff; // 盾兵的盾一直举在身前
    P.weapon.rotation.z = wpn;
    this.body.rotation.z = lean;
    this.body.position.y = this.bodyY + bob;
    this.body.position.x = lunge;
  }

  poseCavalry(dt, s) {
    const P = this.P, m = this.curMove;
    this.walkT += dt * 15 * m;
    const w = this.walkT, tm = s.time + this.phase, idle = 1 - m;
    const A = 0.62 * m;
    P.legA.rotation.z = Math.sin(w) * A;
    P.legC.rotation.z = Math.sin(w + 0.55) * A;
    P.legB.rotation.z = Math.sin(w + Math.PI) * A;
    P.legD.rotation.z = Math.sin(w + Math.PI + 0.55) * A;
    const bob = Math.abs(Math.sin(w)) * 0.09 * m + 0.012 * Math.sin(tm * 2) * idle;
    let lance = 0.3 - 0.26 * Math.min(1, m * 1.4), lunge = 0, lean = 0;
    if (s.attack >= 0) {
      const p = s.attack, b = Math.sin(Math.min(1, p) * Math.PI);
      lance = kf(p, [[0, lance], [0.35, -0.14], [0.45, 0.06], [1, lance]]);
      lunge = 0.22 * b;
      lean = -0.1 * b;
    }
    if (s.stun > 0) lean += Math.sin(s.time * 45) * 0.07;
    P.lance.rotation.z = lance;
    P.rider.position.x = -0.05 + lunge;
    P.rider.rotation.z = lean;
    P.horse.position.y = bob;
  }

  poseHero(dt, s) {
    const P = this.P, m = this.curMove, id = this.heroId;
    this.walkT += dt * 9.5 * m;
    const w = this.walkT, tm = s.time + this.phase, idle = 1 - m;
    const amp = Math.min(1.35, 0.72 + 0.42 * s.stretch) * m;
    let legL = Math.sin(w) * 0.5 * amp;
    let armMain = 0.08 + Math.sin(w) * 0.15 * amp + Math.sin(tm * 1.5) * 0.03 * idle;
    let armOff = id === 'tape' ? -0.3 : -0.05 - Math.sin(w) * 0.12 * amp + Math.sin(tm * 1.4 + 1) * 0.03 * idle;
    let wpn = (id === 'ruler' ? 0.35 : id === 'tape' ? 0.6 : id === 'marker' ? 0.5 : id === 'compass' ? 0.7 : id === 'origami' ? 0.45 : 0.9) + Math.sin(tm * 1.2) * 0.03 * idle;
    let lean = -0.06 * m, lunge = 0;
    let bob = 0.04 * Math.abs(Math.cos(w)) * amp + 0.012 * Math.sin(tm * 2) * idle;
    let cape = -(0.06 + 0.5 * m + 0.05 * Math.sin(tm * 3.2));
    if (s.dash) {
      if (s.leap) { lean = -0.22; legL = -0.5; armMain = 2.2; armOff = 1.6; wpn = -0.5; bob = 0; }
      else { lean = -0.4; cape = -1.0; legL = 0.55; wpn = 0.15; armMain = 1.2; armOff = 0.9; bob = 0; }
    } else if (s.attack >= 0) {
      const p = s.attack, b = Math.sin(Math.min(1, p) * Math.PI), K = HERO_ATK[id];
      armMain = kf(p, K.arm);
      wpn = K.bow ? 0.35 - armMain : kf(p, K.wpn);
      armOff = kf(p, K.off);
      lean = -K.lean * b;
      lunge = K.lunge * b;
      if (P.cape) cape = -0.15 - 0.3 * b;
    }
    if (s.stun > 0) lean += Math.sin(s.time * 45) * 0.07;
    P.legL.rotation.z = legL;
    P.legR.rotation.z = -legL;
    P.armMain.rotation.z = armMain;
    P.armOff.rotation.z = armOff;
    P.weapon.rotation.z = wpn;
    if (P.cape) P.cape.rotation.z = cape;
    this.body.rotation.z = lean;
    this.body.position.y = this.bodyY + bob;
    this.body.position.x = lunge;
  }

  // 单张贴图的家伙：飞的随风晃、俯冲时一头扎下去；建筑开火时顿一下
  poseProp(dt, s) {
    const P = this.P, tm = s.time + this.phase, fly = this.spec.prop === 'fly';
    let rz = 0, y = 0, sq = 1;
    // 巨人：走起来左右一晃一晃，砸东西时往前一扑
    if (this.spec.prop === 'walk') { this.walkT += dt * 5.5 * this.curMove; rz = Math.sin(this.walkT) * 0.07 * this.curMove; y = Math.abs(Math.sin(this.walkT)) * 0.08 * this.curMove; }
    if (fly) rz = Math.sin(tm * 2.2) * 0.06 - this.curMove * (this.type === 'plane' ? 0.12 : 0.03);
    if (s.attack >= 0) {
      const b = Math.sin(Math.min(1, s.attack) * Math.PI);
      if (this.type === 'plane') { rz -= 0.5 * b; y = -0.7 * b; } else if (fly) y = -0.15 * b; else if (this.spec.prop === 'walk') rz -= 0.22 * b; else sq = 1 - 0.06 * b;
    }
    P.main.rotation.z = rz;
    P.main.position.y = y;
    P.main.scale.set(1 + (1 - sq) * 0.5, sq, 1);
  }

  poseCatapult(dt, s) {
    const P = this.P, m = this.curMove, tm = s.time + this.phase;
    this.wheelRot -= (s.speed / 0.29) * dt;
    P.wheel0.rotation.z = P.wheel1.rotation.z = this.wheelRot;
    // 抛臂：先往后压一下，再猛地甩过头顶，然后慢慢落回去
    let arm = 0.02 * Math.sin(tm * 2) * (1 - m), rz = 0.014 * Math.sin(tm * 8) * m, ry = this.bodyY;
    if (s.attack >= 0) {
      const p = s.attack;
      arm = kf(p, [[0, 0], [0.3, 0.2], [0.45, -1.95], [0.62, -1.75], [1, 0]]);
      ry += 0.05 * kf(p, [[0, 0], [0.42, 0], [0.5, 1], [0.7, 0], [1, 0]]);
    }
    P.arm.rotation.z = arm;
    this.body.position.y = ry;
    this.body.rotation.z = rz;
  }

  poseTank(dt, s) {
    const P = this.P, m = this.curMove;
    this.wheelRot -= (s.speed / 0.2) * dt;
    for (let i = 0; i < 4; i++) P['wheel' + i].rotation.z = this.wheelRot;
    const tm = s.time + this.phase;
    let rx = 0, ry = this.bodyY, rz = 0.012 * Math.sin(tm * 9) * m, br = 0;
    if (s.attack >= 0) {
      const p = s.attack;
      rx = -kf(p, [[0, 0], [0.35, 0.16], [1, 0]]);
      br = kf(p, [[0, 0], [0.25, 0.12], [0.5, 0.02], [1, 0]]);
      ry -= 0.03 * Math.sin(Math.min(1, p) * Math.PI);
      rz -= 0.02 * kf(p, [[0, 0], [0.35, 1], [1, 0]]);
    }
    P.turret.position.x = -0.2 + rx;
    P.barrel.rotation.z = br;
    this.body.position.y = ry;
    this.body.rotation.z = rz;
  }
}

/* ---------------- 实例化渲染器：所有单位共用 ---------------- */
export class UnitRenderer {
  constructor(scene, T) {
    this.scene = scene;
    this.T = T;
    this.sets = new Map();
    this.tmpC = new THREE.Color();
    this.barC = new THREE.Color();
    this.barCap = 700;
    this.barBg = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ color: 0x2b2521, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide }),
      this.barCap,
    );
    this.barFg = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(1, 1).translate(0.5, 0, 0),
      new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide }),
      this.barCap,
    );
    for (let i = 0; i < this.barCap; i++) this.barFg.setColorAt(i, WHITE);
    // 升星兵头顶的金星
    const star = new THREE.Shape();
    for (let i = 0; i < 10; i++) { const a = Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? 0.1 : 0.24; star[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); }
    this.starMesh = new THREE.InstancedMesh(new THREE.ShapeGeometry(star), new THREE.MeshBasicMaterial({ color: 0xf6b21a, side: THREE.DoubleSide }), this.barCap);
    this.starMesh.renderOrder = 8;
    for (const m of [this.barBg, this.barFg, this.starMesh]) {
      m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.count = 0;
      scene.add(m);
    }
    this.barBg.renderOrder = 7;
    this.barFg.renderOrder = 6;
  }

  makeSet(type, team) {
    const cap = 16, parts = [];
    for (const d of buildDefs(type, palette(team))) {
      const geo = partGeometry(d);
      const mat = billboardMaterial({ map: partTexture(type, team, d), alphaTest: 0.5, side: THREE.DoubleSide });
      const mesh = new THREE.InstancedMesh(geo, mat, cap);
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.count = cap;
      for (let i = 0; i < cap; i++) { mesh.setMatrixAt(i, ZERO); mesh.setColorAt(i, WHITE); }
      this.scene.add(mesh);
      parts.push({ name: d.name, star: d.star || 0, geo, mat, mesh });
    }
    return { type, team, parts, list: [], free: [], cap };
  }

  grow(set) {
    const cap = Math.ceil(set.cap * 1.6) + 4;
    for (const p of set.parts) {
      const old = p.mesh;
      const mesh = new THREE.InstancedMesh(p.geo, p.mat, cap);
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.count = cap;
      // 旧的矩阵只复制到旧容量为止，多出来的槽位必须清零 —— 否则会以单位矩阵画在地图原点
      const n0 = old.count;
      mesh.instanceMatrix.array.set(old.instanceMatrix.array);
      for (let i = n0; i < cap; i++) mesh.setMatrixAt(i, ZERO);
      // 颜色同理：只能读旧数组里确实有的那些。读到数组外面会得到 NaN，实例就被画成纯黑
      //（同一种兵超过 16 个之后冒出黑兵，就是这里造成的）
      const oc = old.instanceColor;
      for (let i = 0; i < cap; i++) mesh.setColorAt(i, oc && i < oc.count ? this.tmpC.fromArray(oc.array, i * 3) : WHITE);
      this.scene.remove(old);
      old.dispose();
      this.scene.add(mesh);
      p.mesh = mesh;
    }
    set.cap = cap;
  }

  acquire(type, team) {
    const set = this.sets.get(type + '_' + team) || (() => {
      const s = this.makeSet(type, team);
      this.sets.set(type + '_' + team, s);
      return s;
    })();
    let v = set.free.pop();
    if (!v) {
      v = new UnitVisual(type, team);
      v.index = set.list.length;
      set.list.push(v);
      if (set.list.length > set.cap) this.grow(set);
      for (const p of set.parts) { p.mesh.setMatrixAt(v.index, ZERO); p.mesh.instanceMatrix.needsUpdate = true; }
    }
    v.active = true;
    return v;
  }

  release(v) {
    v.active = false;
    v.hp.visible = false;
    const set = this.sets.get(v.key);
    for (const p of set.parts) { p.mesh.setMatrixAt(v.index, ZERO); p.mesh.instanceMatrix.needsUpdate = true; }
    set.free.push(v);
  }

  // 每帧把所有单位的节点矩阵写进实例缓冲
  upload(units) {
    let n = 0, ns = 0;
    for (const set of this.sets.values()) set.dirty = false;
    for (const u of units) {
      const v = u.vis;
      if (!v) continue;
      const set = this.sets.get(v.key);
      const on = v.root.visible;
      if (on) v.root.updateMatrixWorld(true);
      for (const p of set.parts) {
        p.mesh.setMatrixAt(v.index, on && p.star <= v.starN ? v.P[p.name].matrixWorld : ZERO); // 进化部件：星级够了才画
        if (v.flashDirty) {
          const b = v.colB;
          p.mesh.setColorAt(v.index, this.tmpC.setRGB(b, b, Math.min(1, b * (1 + 0.14 * v.ghostV))));
          if (p.mesh.instanceColor) p.mesh.instanceColor.needsUpdate = true;
        }
      }
      v.flashDirty = false;
      set.dirty = true;
      if (on && v.hp.visible && n < this.barCap) {
        this.barBg.setMatrixAt(n, v.hpBg.matrixWorld);
        this.barFg.setMatrixAt(n, v.hpFill.matrixWorld);
        this.barFg.setColorAt(n, this.barC.setHex(v.frac > 0.55 ? 0x5fd068 : v.frac > 0.25 ? 0xf6c445 : 0xf0564b));
        n++;
      }
      if (on && v.starN > 1) for (let i = 0; i < v.starN && ns < this.barCap; i++) this.starMesh.setMatrixAt(ns++, v.pips[i].matrixWorld);
    }
    this.starMesh.count = ns;
    this.starMesh.instanceMatrix.needsUpdate = true;
    for (const set of this.sets.values()) {
      if (!set.dirty) continue;
      for (const p of set.parts) p.mesh.instanceMatrix.needsUpdate = true;
    }
    this.barBg.count = this.barFg.count = n;
    this.barBg.instanceMatrix.needsUpdate = true;
    this.barFg.instanceMatrix.needsUpdate = true;
    if (this.barFg.instanceColor) this.barFg.instanceColor.needsUpdate = true;
  }
}

// 所有单位共用的实例化图层：脚下阴影 + 选中圈 + 被钉住的订书钉
export class UnitLayers {
  constructor(scene, T, max = 900) {
    this.max = max;
    this.nS = 0;
    this.nR = 0;
    this.nT = 0;
    this.dummy = new THREE.Object3D();
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const mk = (map, mat) => {
      const m = new THREE.InstancedMesh(geo, mat, max);
      m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.count = 0;
      scene.add(m);
      return m;
    };
    this.shadows = mk(T.soft, new THREE.MeshBasicMaterial({ map: T.soft, transparent: true, depthWrite: false, opacity: 0.5, color: 0x1a1410 }));
    this.rings = mk(T.ringSketch, new THREE.MeshBasicMaterial({ map: T.ringSketch, transparent: true, depthWrite: false, color: 0xffd43a, opacity: 0.95 }));
    this.stuns = mk(T.staple, new THREE.MeshBasicMaterial({ map: T.staple, transparent: true, depthWrite: false, color: 0x4a4f57, opacity: 0.95 }));
    this.shields = mk(T.ringSketch, new THREE.MeshBasicMaterial({ map: T.ringSketch, transparent: true, depthWrite: false, color: 0x8fc6ff, opacity: 0.95 }));
    this.marks = mk(T.ringSketch, new THREE.MeshBasicMaterial({ map: T.ringSketch, transparent: true, depthWrite: false, color: 0xc8f04a, opacity: 0.9 }));
    this.sneaks = mk(T.ringSketch, new THREE.MeshBasicMaterial({ map: T.ringSketch, transparent: true, depthWrite: false, color: 0x6f7686, opacity: 0.8 }));
    // 克制提示：选中部队（或正要出兵）时，敌人脚下的虚线圈 —— 绿 = 你克它，红 = 它克你
    this.advs = mk(T.ringDash, new THREE.MeshBasicMaterial({ map: T.ringDash, transparent: true, depthWrite: false, color: 0x2fb457, opacity: 0.95 }));
    this.diss = mk(T.ringDash, new THREE.MeshBasicMaterial({ map: T.ringDash, transparent: true, depthWrite: false, color: 0xe5352b, opacity: 0.95 }));
    this.advs.renderOrder = this.diss.renderOrder = 3.6;
    this.shadows.renderOrder = 1;
    this.rings.renderOrder = 4;
    this.stuns.renderOrder = 3;
    this.shields.renderOrder = 3.5;
    this.marks.renderOrder = 3.4;
    this.sneaks.renderOrder = 3.3;
  }
  begin() { this.nS = 0; this.nR = 0; this.nT = 0; this.nH = 0; this.nM = 0; this.nK = 0; this.nA = 0; this.nD = 0; }
  put(mesh, n, x, y, z, yaw, sx, sz) {
    if (n >= this.max) return n;
    const d = this.dummy;
    d.position.set(x, y, z);
    d.rotation.set(0, yaw, 0);
    d.scale.set(sx, 1, sz);
    d.updateMatrix();
    mesh.setMatrixAt(n, d.matrix);
    return n + 1;
  }
  // y：单位站在纸山上时，影子 / 圈也跟着抬高到山面上
  addShadow(x, z, yaw, sx, sz, y = 0.026) { this.nS = this.put(this.shadows, this.nS, x, y, z, yaw, sx, sz); }
  addRing(x, z, yaw, r, y = 0.05) { this.nR = this.put(this.rings, this.nR, x, y, z, yaw, r * 2.19, r * 2.19); }
  addStun(x, z, yaw, r, y = 0.06) { this.nT = this.put(this.stuns, this.nT, x, y, z, yaw, r * 2.19, r * 2.19); }
  // 脚下的一圈淡蓝胶带 = 身上有护盾
  addShield(x, z, yaw, r) { this.nH = this.put(this.shields, this.nH, x, 0.055, z, yaw, r * 2.19, r * 2.19); }
  // 脚下的一圈荧光 = 被荧光军医标记了
  addMark(x, z, yaw, r) { this.nM = this.put(this.marks, this.nM, x, 0.058, z, yaw, r * 2.19, r * 2.19); }
  // 脚下的一圈灰色 = 潜行中（人变成了影子，敌人不容易发现）
  addSneak(x, z, yaw, r) { this.nK = this.put(this.sneaks, this.nK, x, 0.054, z, yaw, r * 2.19, r * 2.19); }
  addAdv(x, z, yaw, r, y = 0.062) { this.nA = this.put(this.advs, this.nA, x, y, z, yaw, r * 2.19, r * 2.19); }
  addDis(x, z, yaw, r, y = 0.062) { this.nD = this.put(this.diss, this.nD, x, y, z, yaw, r * 2.19, r * 2.19); }
  commit() {
    this.advs.count = this.nA;
    this.diss.count = this.nD;
    this.advs.instanceMatrix.needsUpdate = true;
    this.diss.instanceMatrix.needsUpdate = true;
    this.shadows.count = this.nS;
    this.rings.count = this.nR;
    this.stuns.count = this.nT;
    this.shields.count = this.nH;
    this.marks.count = this.nM;
    this.sneaks.count = this.nK;
    this.shadows.instanceMatrix.needsUpdate = true;
    this.rings.instanceMatrix.needsUpdate = true;
    this.stuns.instanceMatrix.needsUpdate = true;
    this.shields.instanceMatrix.needsUpdate = true;
    this.marks.instanceMatrix.needsUpdate = true;
    this.sneaks.instanceMatrix.needsUpdate = true;
  }
}

// 兵种卡片头像：把同一套部件画在一张图上
export function makePortrait(type, team) {
  const defs = buildDefs(type, palette(team)).filter(d => !d.star).sort((a, b) => a.layer - b.layer);
  const box = PORTRAIT_BOX[type];
  const pad = 10;
  const { canvas, ctx } = makeCanvas((box.x1 - box.x0) * box.s + pad * 2, (box.y1 - box.y0) * box.s + pad * 2);
  // 沿父链算出每个部件枢轴在“单位坐标”里的静止位置
  const byName = {};
  for (const d of defs) byName[d.name] = d;
  const offOf = d => {
    let x = 0, y = 0;
    for (let c = d; c; c = c.parent === 'body' || c.parent === 'root' ? null : byName[c.parent]) {
      x += c.pos[0];
      y += c.pos[1] + (c.parent === 'body' ? SPEC[type].bodyY : 0);
    }
    return [x, y];
  };
  for (const d of defs) {
    const [ox, oy] = offOf(d);
    const sc = d.scale || 1;
    const pivX = pad + (ox - box.x0) * box.s, pivY = pad + (box.y1 - oy) * box.s;
    const rot = d.rot || 0;
    ctx.save();
    if (rot) { ctx.translate(pivX, pivY); ctx.rotate(-rot); ctx.translate(-pivX, -pivY); }
    const pen = new Pen(ctx,
      x => pad + (x * sc - d.pivot[0] + ox - box.x0) * box.s,
      y => pad + (box.y1 - (y * sc - d.pivot[1] + oy)) * box.s,
      box.s * sc, 2000 + d.layer * 31);
    d.draw(pen);
    ctx.restore();
  }
  return canvas.toDataURL();
}
