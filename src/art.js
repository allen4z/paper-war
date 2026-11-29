// 手绘画笔 + 所有程序化贴图。整张纸、桌面、士兵、墨渍都不用外部图片。
import * as THREE from 'three';
import { INK, WORLD, HAND_FONT, ECON, TEAM_INFO } from './config.js';

export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export function makeCanvas(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w);
  canvas.height = Math.ceil(h);
  const ctx = canvas.getContext('2d');
  return { canvas, ctx };
}

export function canvasTexture(canvas, { repeat = false, aniso = 4 } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

/* ------------------------------------------------------------------ */
/* Pen：在“世界单位坐标”里作画，输出带抖动的手绘线条                      */
/* ------------------------------------------------------------------ */
export class Pen {
  // toX/toY 把坐标映射成像素，unit = 每世界单位的像素数
  constructor(ctx, toX, toY, unit, seed = 1) {
    this.c = ctx;
    this.toX = toX;
    this.toY = toY;
    this.u = unit;
    this.setSeed(seed);
  }
  setSeed(s) { this.rnd = mulberry32(s); }
  X(x) { return this.toX(x); }
  Y(y) { return this.toY(y); }
  K(v) { return v * this.u; }

  // 把折线打散成小段并加入垂直抖动 —— 手抖的效果
  wobble(pts, amp, close) {
    const r = this.rnd, out = [];
    const n = pts.length;
    if (n < 2) return pts.slice();
    const v = pts.map(p => [p[0] + (r() * 2 - 1) * amp * 0.6, p[1] + (r() * 2 - 1) * amp * 0.6]);
    const segs = close ? n : n - 1;
    const step = 7 / this.u;
    for (let i = 0; i < segs; i++) {
      const a = v[i], b = v[(i + 1) % n];
      out.push(a);
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const len = Math.hypot(dx, dy) || 1e-6;
      const k = Math.floor(len / step);
      const nx = -dy / len, ny = dx / len;
      for (let j = 1; j <= k; j++) {
        const t = j / (k + 1);
        const o = (r() * 2 - 1) * amp;
        out.push([a[0] + dx * t + nx * o, a[1] + dy * t + ny * o]);
      }
    }
    if (!close) out.push(v[n - 1]);
    return out;
  }

  trace(pts, smooth, close) {
    const c = this.c, n = pts.length;
    c.beginPath();
    if (n < 2) return;
    if (!smooth || n < 3) {
      c.moveTo(this.X(pts[0][0]), this.Y(pts[0][1]));
      for (let i = 1; i < n; i++) c.lineTo(this.X(pts[i][0]), this.Y(pts[i][1]));
      if (close) c.closePath();
      return;
    }
    const mid = (p, q) => [this.X((p[0] + q[0]) / 2), this.Y((p[1] + q[1]) / 2)];
    if (!close) {
      c.moveTo(this.X(pts[0][0]), this.Y(pts[0][1]));
      for (let i = 1; i < n - 1; i++) {
        const m = mid(pts[i], pts[i + 1]);
        c.quadraticCurveTo(this.X(pts[i][0]), this.Y(pts[i][1]), m[0], m[1]);
      }
      c.lineTo(this.X(pts[n - 1][0]), this.Y(pts[n - 1][1]));
      return;
    }
    const m0 = mid(pts[n - 1], pts[0]);
    c.moveTo(m0[0], m0[1]);
    for (let i = 0; i < n; i++) {
      const p = pts[i], q = pts[(i + 1) % n];
      const m = mid(p, q);
      c.quadraticCurveTo(this.X(p[0]), this.Y(p[1]), m[0], m[1]);
    }
    c.closePath();
  }

  // 填色 + 记号笔笔触 + 两遍勾线（填色故意略微出界，像小学生涂色）
  shape(pts, o = {}) {
    const c = this.c;
    const {
      fill, stroke = INK, lw = 0.022, jitter = 0.006, smooth = true,
      streaks = true, passes = 2, offset = 0.008,
    } = o;
    const amp = smooth ? jitter * 0.5 : jitter;
    if (fill) {
      const r = this.rnd, a = r() * Math.PI * 2;
      const fp = this.wobble(pts.map(p => [p[0] + Math.cos(a) * offset, p[1] + Math.sin(a) * offset]), amp, true);
      c.save();
      this.trace(fp, smooth, true);
      c.clip();
      c.fillStyle = fill;
      c.fillRect(0, 0, c.canvas.width, c.canvas.height);
      if (streaks) this.streaks(pts);
      c.restore();
    }
    if (stroke && lw > 0) {
      c.strokeStyle = stroke;
      c.lineJoin = 'round';
      c.lineCap = 'round';
      for (let i = 0; i < passes; i++) {
        c.globalAlpha = i ? 0.4 : 1;
        c.lineWidth = this.K(lw) * (i ? 0.6 : 1);
        this.trace(this.wobble(pts, amp * (i ? 1.6 : 1), true), smooth, true);
        c.stroke();
      }
      c.globalAlpha = 1;
    }
  }

  streaks(pts) {
    const c = this.c, r = this.rnd;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) {
      if (p[0] < x0) x0 = p[0];
      if (p[0] > x1) x1 = p[0];
      if (p[1] < y0) y0 = p[1];
      if (p[1] > y1) y1 = p[1];
    }
    c.lineCap = 'round';
    const n = 7;
    for (let i = 0; i < n; i++) {
      const y = y0 + (i + 0.5 + (r() - 0.5) * 0.6) / n * (y1 - y0);
      c.strokeStyle = r() < 0.55 ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.07)';
      c.lineWidth = this.K((y1 - y0) / n * (0.4 + r() * 0.5));
      c.beginPath();
      c.moveTo(this.X(x0 - 0.05), this.Y(y + (r() - 0.5) * (y1 - y0) * 0.1));
      c.lineTo(this.X(x1 + 0.05), this.Y(y + (r() - 0.5) * (y1 - y0) * 0.1));
      c.stroke();
    }
  }

  // 在某个形状内部作画（比如迷彩块不能涂出车身）
  clip(pts, fn, { smooth = false, jitter = 0.004 } = {}) {
    const c = this.c;
    c.save();
    this.trace(this.wobble(pts, smooth ? jitter * 0.5 : jitter, true), smooth, true);
    c.clip();
    fn();
    c.restore();
  }

  dot(x, y, r, fill, o = {}) {
    this.shape(Pen.circle(x, y, r, 16), {
      fill, lw: o.lw ?? 0.014, stroke: o.stroke === undefined ? INK : o.stroke,
      streaks: false, jitter: o.jitter ?? 0.004, offset: 0,
    });
  }

  line(x0, y0, x1, y1, color, lw, o = {}) {
    this.strokeOpen([[x0, y0], [x1, y1]], color, lw, { smooth: false, jitter: 0.004, ...o });
  }

  strokeOpen(pts, color, lw, { smooth = true, jitter = 0.006, passes = 1 } = {}) {
    const c = this.c;
    c.strokeStyle = color;
    c.lineWidth = this.K(lw);
    c.lineCap = 'round';
    c.lineJoin = 'round';
    for (let i = 0; i < passes; i++) {
      c.globalAlpha = i ? 0.4 : 1;
      this.trace(this.wobble(pts, jitter * (smooth ? 0.5 : 1) * (i ? 1.6 : 1), false), smooth, false);
      c.stroke();
    }
    c.globalAlpha = 1;
  }

  static circle(cx, cy, r, n = 26) {
    const pts = [];
    for (let i = 0; i < n; i++) {
      const a = i / n * Math.PI * 2;
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
    return pts;
  }

  static arc(cx, cy, r, a0, a1, n = 12) {
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const a = a0 + (a1 - a0) * i / n;
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
    return pts;
  }

  static rrect(x0, y0, x1, y1, r, n = 5) {
    const pts = [];
    const corner = (cx, cy, a0) => {
      for (let i = 0; i <= n; i++) {
        const a = a0 + Math.PI / 2 * i / n;
        pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
      }
    };
    corner(x1 - r, y0 + r, -Math.PI / 2);
    corner(x1 - r, y1 - r, 0);
    corner(x0 + r, y1 - r, Math.PI / 2);
    corner(x0 + r, y0 + r, Math.PI);
    return pts;
  }

  static star(cx, cy, r1, r2, n = 5, rot = Math.PI / 2) {
    const pts = [];
    for (let i = 0; i < n * 2; i++) {
      const a = rot + Math.PI * i / n;
      const r = i % 2 ? r2 : r1;
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
    return pts;
  }
}

/* ------------------------------------------------------------------ */
/* 纸张：三种主题                                                      */
/* ------------------------------------------------------------------ */
const PAPER_STYLES = {
  grid: {
    top: '#f7f2e4', bottom: '#efe7d4', edge: 'rgba(110,90,60,0.22)',
    minor: 'rgba(86,124,168,0.17)', major: 'rgba(86,124,168,0.30)', vertical: true,
    margin: 'rgba(222,96,96,0.5)', ink: [50, 46, 60], pencil: [70, 68, 80], stamp: [214, 64, 52], grain: 0.05,
  },
  ruled: {
    top: '#fdfcf6', bottom: '#f2f0e6', edge: 'rgba(90,100,130,0.2)',
    minor: 'rgba(74,128,214,0.32)', major: 'rgba(74,128,214,0.32)', vertical: false,
    margin: 'rgba(230,96,96,0.6)', ink: [44, 48, 72], pencil: [66, 70, 96], stamp: [214, 64, 52], grain: 0.035,
  },
  kraft: {
    top: '#cfae7e', bottom: '#b28d60', edge: 'rgba(60,38,18,0.4)',
    minor: 'rgba(70,45,22,0.15)', major: 'rgba(70,45,22,0.26)', vertical: true,
    margin: 'rgba(140,40,30,0.4)', ink: [46, 30, 18], pencil: [60, 40, 24], stamp: [112, 22, 18], grain: 0.09,
  },
};

// 方格草稿纸 / 横线作业本 / 牛皮作战图：格子、红线、折痕、涂鸦、印章……全部画在一张透明画布上
export function makePaperTexture(variant = 'grid') {
  const V = PAPER_STYLES[variant] || PAPER_STYLES.grid;
  const S = 36, W = WORLD.paperW, H = WORLD.paperH;
  const { canvas, ctx } = makeCanvas(W * S, H * S);
  const w = canvas.width, h = canvas.height;
  const X = x => (x + W / 2) * S, Y = z => (z + H / 2) * S;
  const pen = new Pen(ctx, X, Y, S, 11);
  const r = mulberry32(5);
  const J = 0.09;

  // 1) 纸的轮廓（剪刀剪出来的不规则边）
  const m = 0.7, x0 = -W / 2 + m, x1 = W / 2 - m, z0 = -H / 2 + m, z1 = H / 2 - m;
  const edge = [];
  const seg = (ax, az, bx, bz, n, nx, nz) => {
    for (let i = 0; i < n; i++) {
      const t = i / n, o = (r() - 0.5) * 0.22;
      edge.push([ax + (bx - ax) * t + nx * o, az + (bz - az) * t + nz * o]);
    }
  };
  seg(x0, z0, x1, z0, 64, 0, 1); seg(x1, z0, x1, z1, 48, 1, 0);
  seg(x1, z1, x0, z1, 64, 0, 1); seg(x0, z1, x0, z0, 48, 1, 0);
  const g0 = ctx.createLinearGradient(0, 0, 0, h);
  g0.addColorStop(0, V.top);
  g0.addColorStop(1, V.bottom);
  ctx.fillStyle = g0;
  pen.trace(edge, false, true);
  ctx.fill();
  ctx.save();
  pen.trace(edge, false, true);
  ctx.clip();

  // 2) 轻微的明暗（中间亮、边缘暗一点）
  const g = ctx.createRadialGradient(w / 2, h / 2, h * 0.15, w / 2, h / 2, w * 0.72);
  g.addColorStop(0, 'rgba(255,255,255,0.26)');
  g.addColorStop(1, 'rgba(70,50,25,0.2)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // 3) 纸纤维颗粒
  for (let i = 0; i < 70000; i++) {
    ctx.fillStyle = r() < 0.5 ? `rgba(120,100,70,${V.grain})` : `rgba(255,255,255,${V.grain + 0.02})`;
    ctx.fillRect(r() * w, r() * h, 1.6, 1.6);
  }
  ctx.strokeStyle = 'rgba(150,130,95,0.05)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 500; i++) {
    const x = r() * w, y = r() * h, a = r() * Math.PI;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * 14, y + Math.sin(a) * 14); ctx.stroke();
  }

  // 4) 格线
  if (V.vertical) {
    for (let gx = -28; gx <= 28; gx++) {
      const major = gx % 5 === 0;
      ctx.strokeStyle = major ? V.major : V.minor;
      ctx.lineWidth = major ? 1.6 : 1;
      ctx.beginPath(); ctx.moveTo(X(gx), 0); ctx.lineTo(X(gx), h); ctx.stroke();
    }
  }
  for (let gz = -Math.floor(H / 2) + 1; gz < H / 2; gz++) {
    const major = gz % 5 === 0 && V.vertical;
    ctx.strokeStyle = major ? V.major : V.minor;
    ctx.lineWidth = major ? 1.6 : 1.1;
    ctx.beginPath(); ctx.moveTo(0, Y(gz)); ctx.lineTo(w, Y(gz)); ctx.stroke();
  }
  // 左侧红色页边线（作业本是双线）
  ctx.strokeStyle = V.margin;
  ctx.lineWidth = 2.2;
  ctx.beginPath(); ctx.moveTo(X(-25.4), 0); ctx.lineTo(X(-25.4), h); ctx.stroke();
  if (!V.vertical) {
    ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(X(-25.0), 0); ctx.lineTo(X(-25.0), h); ctx.stroke();
  }

  // 5) 折痕（一明一暗两条渐变，假装纸被对折过）
  const crease = (vertical, pos) => {
    const a = pos - 1.4, b = pos + 1.4;
    const cg = vertical ? ctx.createLinearGradient(X(a), 0, X(b), 0) : ctx.createLinearGradient(0, Y(a), 0, Y(b));
    cg.addColorStop(0, 'rgba(0,0,0,0)');
    cg.addColorStop(0.42, 'rgba(90,75,50,0.08)');
    cg.addColorStop(0.5, 'rgba(255,255,255,0.38)');
    cg.addColorStop(0.58, 'rgba(255,255,255,0.12)');
    cg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = cg;
    if (vertical) ctx.fillRect(X(a), 0, X(b) - X(a), h); else ctx.fillRect(0, Y(a), w, Y(b) - Y(a));
  };
  crease(true, 1.2);
  crease(false, -0.8);

  // 6) 牛皮纸：四角贴胶带，再来几块油印
  if (variant === 'kraft') {
    for (const [tx, tz, a] of [[-26.2, -H / 2 + 2.4, -0.75], [26.2, -H / 2 + 2.4, 0.75], [-26.2, H / 2 - 2.4, 0.75], [26.2, H / 2 - 2.4, -0.75]]) {
      ctx.save();
      ctx.translate(X(tx), Y(tz));
      ctx.rotate(a);
      ctx.fillStyle = 'rgba(238,224,180,0.55)';
      ctx.fillRect(-S * 0.9, -S * 3.2, S * 1.8, S * 6.4);
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      ctx.fillRect(-S * 0.9, -S * 3.2, S * 0.5, S * 6.4);
      ctx.restore();
    }
    for (let i = 0; i < 4; i++) {
      const cx = (r() * 2 - 1) * 24, cz = (r() * 2 - 1) * 18;
      const og = ctx.createRadialGradient(X(cx), Y(cz), 0, X(cx), Y(cz), S * (2 + r() * 3));
      og.addColorStop(0, 'rgba(90,55,20,0)');
      og.addColorStop(0.8, 'rgba(90,55,20,0.13)');
      og.addColorStop(1, 'rgba(90,55,20,0)');
      ctx.fillStyle = og;
      ctx.fillRect(0, 0, w, h);
    }
  }

  // 7) 手绘涂鸦（战场边框、部署圈、行军路线跟着地图走，画在 world.js 的记号层上）
  const HZ = WORLD.playH / 2, ZS = HZ - 18; // 页边的涂鸦跟着纸的高度挪
  // 井字棋（左下角空白）
  const t0 = -22.2, t1 = -19.2, tz = 18.45 + ZS, ts = (t1 - t0) / 3;
  for (let i = 1; i < 3; i++) {
    pen.line(t0 + ts * i, tz - 0.2, t0 + ts * i, tz + ts * 3, rgba(V.ink, 0.5), 0.06);
    pen.line(t0 - 0.2, tz + ts * i, t0 + ts * 3, tz + ts * i, rgba(V.ink, 0.5), 0.06);
  }
  pen.line(t0 + ts * 0.25, tz + ts * 0.25, t0 + ts * 0.75, tz + ts * 0.75, rgba(V.ink, 0.6), 0.06);
  pen.line(t0 + ts * 0.75, tz + ts * 0.25, t0 + ts * 0.25, tz + ts * 0.75, rgba(V.ink, 0.6), 0.06);
  pen.shape(Pen.circle(t0 + ts * 1.5, tz + ts * 1.5, ts * 0.26), { stroke: rgba(V.stamp, 0.6), lw: 0.06, jitter: 0.03 });
  pen.line(t0 + ts * 2.25, tz + ts * 0.25, t0 + ts * 2.75, tz + ts * 0.75, rgba(V.ink, 0.6), 0.06);
  pen.line(t0 + ts * 2.75, tz + ts * 0.25, t0 + ts * 2.25, tz + ts * 0.75, rgba(V.ink, 0.6), 0.06);
  // 太阳（右上角）
  const sx = 25.6, sz = -20.1 - ZS;
  pen.shape(Pen.circle(sx, sz, 0.95, 20), { stroke: 'rgba(230,170,40,0.75)', lw: 0.09, jitter: 0.04 });
  for (let i = 0; i < 10; i++) {
    const a = i / 10 * Math.PI * 2;
    pen.line(sx + Math.cos(a) * 1.3, sz + Math.sin(a) * 1.3, sx + Math.cos(a) * 1.85, sz + Math.sin(a) * 1.85, 'rgba(230,170,40,0.7)', 0.08);
  }
  // 右边距的“正”字计数
  ctx.save();
  ctx.translate(X(26.6), Y(-6));
  ctx.rotate(Math.PI / 2);
  ctx.fillStyle = rgba(V.ink, 0.55);
  ctx.font = `600 ${S * 1.5}px ${HAND_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('正 正 正 正', 0, 0);
  ctx.restore();

  // 8) 咖啡杯印
  ctx.strokeStyle = 'rgba(150,96,44,0.17)';
  ctx.lineWidth = S * 0.3;
  ctx.beginPath(); ctx.arc(X(21), Y(11.2), S * 3.3, 0.3, 6.1); ctx.stroke();
  ctx.strokeStyle = 'rgba(150,96,44,0.10)';
  ctx.lineWidth = S * 0.08;
  ctx.beginPath(); ctx.arc(X(21.2), Y(11.0), S * 2.9, 0, 6.3); ctx.stroke();

  // 9) 铅笔写的标题 & 红色印章
  ctx.save();
  ctx.translate(X(-12.5), Y(-20.0 - ZS));
  ctx.rotate(-0.03);
  ctx.fillStyle = rgba(V.ink, 0.8);
  ctx.font = `italic 700 ${S * 2.0}px ${HAND_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('纸上战争', 0, 0);
  pen.strokeOpen([[-4.3, 1.25], [0, 1.05], [4.3, 1.3]], rgba(V.ink, 0.6), 0.07, { smooth: true, jitter: 0.04 });
  ctx.restore();

  ctx.save();
  ctx.translate(X(13.5), Y(-20.1 - ZS));
  ctx.rotate(-0.2);
  ctx.strokeStyle = rgba(V.stamp, 0.62);
  ctx.lineWidth = 3;
  ctx.strokeRect(-S * 2.7, -S * 1.25, S * 5.4, S * 2.5);
  ctx.fillStyle = rgba(V.stamp, 0.72);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 ${S * 1.7}px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif`;
  ctx.fillText('绝密', 0, -S * 0.15);
  ctx.font = `700 ${S * 0.4}px "Helvetica Neue", Arial, sans-serif`;
  ctx.fillText('TOP SECRET · 作战地图', 0, S * 0.9);
  ctx.restore();

  // 10) 剪切边的一道暗边
  pen.trace(edge, false, true);
  ctx.strokeStyle = V.edge;
  ctx.lineWidth = 4;
  ctx.stroke();

  ctx.restore();
  return canvasTexture(canvas, { aniso: 8 });
}

/* ------------------------------------------------------------------ */
/* 桌面：木桌 / 绿色切割垫 / 深色书桌                                   */
/* ------------------------------------------------------------------ */
export function makeDeskTexture(variant = 'wood') {
  const S = 1024;
  const { canvas, ctx } = makeCanvas(S, S);
  const r = mulberry32(variant === 'mat' ? 33 : variant === 'dark' ? 55 : 21);

  if (variant === 'mat') {
    ctx.fillStyle = '#1f6b4a';
    ctx.fillRect(0, 0, S, S);
    for (let i = 0; i < 40000; i++) {
      ctx.fillStyle = r() < 0.5 ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.035)';
      ctx.fillRect(r() * S, r() * S, 1.5, 1.5);
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.lineWidth = 1.5;
    for (let i = 0; i <= 16; i++) {
      ctx.beginPath(); ctx.moveTo(i * S / 16, 0); ctx.lineTo(i * S / 16, S); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i * S / 16); ctx.lineTo(S, i * S / 16); ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.13)';
    ctx.lineWidth = 3;
    for (let i = 0; i <= 4; i++) {
      ctx.beginPath(); ctx.moveTo(i * S / 4, 0); ctx.lineTo(i * S / 4, S); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i * S / 4); ctx.lineTo(S, i * S / 4); ctx.stroke();
    }
    // 边缘的刻度
    ctx.strokeStyle = 'rgba(255,255,255,0.3)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 64; i++) {
      const x = i * S / 64;
      ctx.beginPath(); ctx.moveTo(x, 10); ctx.lineTo(x, i % 4 === 0 ? 46 : 26); ctx.stroke();
    }
  } else if (variant === 'dark') {
    ctx.fillStyle = '#1f2126';
    ctx.fillRect(0, 0, S, S);
    for (let i = 0; i < 36000; i++) {
      ctx.fillStyle = r() < 0.5 ? 'rgba(0,0,0,0.07)' : 'rgba(255,255,255,0.025)';
      ctx.fillRect(r() * S, r() * S, 2, 1);
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.03)';
    ctx.lineWidth = 1;
    for (let i = 0; i < 90; i++) {
      const y = r() * S, x = r() * S, l = 60 + r() * 260;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + l, y + (r() - 0.5) * 6); ctx.stroke();
    }
  } else {
    ctx.fillStyle = '#6d4a2e';
    ctx.fillRect(0, 0, S, S);
    for (let p = 0; p < 4; p++) {
      const y0 = p * S / 4, tint = 0.92 + r() * 0.16;
      ctx.fillStyle = `rgb(${Math.round(116 * tint)},${Math.round(78 * tint)},${Math.round(47 * tint)})`;
      ctx.fillRect(0, y0, S, S / 4);
      for (let i = 0; i < 80; i++) {
        const y = y0 + r() * S / 4, a = 0.05 + r() * 0.12;
        ctx.strokeStyle = r() < 0.6 ? `rgba(52,32,16,${a})` : `rgba(196,146,94,${a * 0.7})`;
        ctx.lineWidth = 0.6 + r() * 2.2;
        ctx.beginPath();
        ctx.moveTo(0, y);
        const ph = r() * 9, amp = 2 + r() * 5;
        for (let x = 0; x <= S; x += 32) ctx.lineTo(x, y + Math.sin(x * 0.012 + ph) * amp + (r() - 0.5) * 2);
        ctx.stroke();
      }
      if (r() < 0.8) {
        const kx = r() * S, ky = y0 + S / 8 + (r() - 0.5) * S / 6;
        for (let k = 7; k > 0; k--) {
          ctx.strokeStyle = `rgba(50,30,14,${0.05 + k * 0.02})`;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.ellipse(kx, ky, k * 7, k * 3.2, 0.2, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      ctx.fillStyle = 'rgba(30,18,8,0.55)';
      ctx.fillRect(0, y0 - 1.5, S, 3);
    }
    for (let i = 0; i < 30000; i++) {
      ctx.fillStyle = r() < 0.5 ? 'rgba(0,0,0,0.05)' : 'rgba(255,220,170,0.04)';
      ctx.fillRect(r() * S, r() * S, 2, 1);
    }
  }
  const t = canvasTexture(canvas, { repeat: true, aniso: 8 });
  t.repeat.set(3, 3);
  return t;
}

export function makeGrainTexture() {
  const S = 256;
  const { canvas, ctx } = makeCanvas(S, S);
  const r = mulberry32(77);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 9000; i++) {
    ctx.fillStyle = r() < 0.5 ? 'rgba(0,0,0,0.055)' : 'rgba(255,255,255,0.5)';
    ctx.fillRect(r() * S, r() * S, 1 + r() * 2, 1 + r() * 1.5);
  }
  return canvasTexture(canvas, { repeat: true, aniso: 4 });
}

export function makeBrickTexture(door) {
  const S = 512;
  const { canvas, ctx } = makeCanvas(S, S);
  const r = mulberry32(door ? 31 : 30);
  const pen = new Pen(ctx, x => x, y => y, 1, door ? 41 : 40);
  ctx.fillStyle = '#f2e7d0';
  ctx.fillRect(0, 0, S, S);
  const bh = S / 8, bw = S / 4;
  for (let row = 0; row < 8; row++) {
    const off = (row % 2) * bw / 2;
    for (let col = -1; col < 5; col++) {
      const x = col * bw + off, y = row * bh;
      pen.shape(Pen.rrect(x + 5, y + 5, x + bw - 5, y + bh - 5, 9), {
        fill: r() < 0.5 ? '#f4ead5' : '#ecdfc4', stroke: 'rgba(96,74,56,0.32)',
        lw: 3, jitter: 2.2, streaks: false, offset: 0,
      });
    }
  }
  for (let i = 0; i < 6000; i++) {
    ctx.fillStyle = r() < 0.5 ? 'rgba(120,100,70,0.05)' : 'rgba(255,255,255,0.2)';
    ctx.fillRect(r() * S, r() * S, 2, 2);
  }
  if (door) {
    const dx = S / 2;
    ctx.fillStyle = '#5a3d29';
    ctx.beginPath();
    ctx.moveTo(dx - 75, S);
    ctx.lineTo(dx - 75, S - 150);
    ctx.arc(dx, S - 150, 75, Math.PI, 0);
    ctx.lineTo(dx + 75, S);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(30,20,12,0.5)';
    ctx.lineWidth = 3;
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath(); ctx.moveTo(dx + i * 26, S - 10); ctx.lineTo(dx + i * 26, S - 205 + Math.abs(i) * 16); ctx.stroke();
    }
    for (const wx of [128, 384]) {
      ctx.fillStyle = '#3a3028';
      ctx.beginPath();
      ctx.moveTo(wx - 30, 150);
      ctx.lineTo(wx - 30, 105);
      ctx.arc(wx, 105, 30, Math.PI, 0);
      ctx.lineTo(wx + 30, 150);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }
  return canvasTexture(canvas);
}

// 揉皱的纸团：把多面体的顶点按位置做一致的随机收缩
export function crumpleGeometry(radius, detail = 1, seed = 1) {
  const g = new THREE.IcosahedronGeometry(radius, detail);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const n = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719 + seed * 0.37) * 43758.5453;
    const f = 0.76 + (n - Math.floor(n)) * 0.36;
    pos.setXYZ(i, x * f, y * f, z * f);
  }
  g.computeVertexNormals();
  return g;
}

// 墨渍（白色，用材质 color 上色）
export function makeSplatTexture(seed) {
  const S = 256, c = S / 2;
  const { canvas, ctx } = makeCanvas(S, S);
  const r = mulberry32(seed);
  ctx.fillStyle = '#ffffff';
  const blob = (cx, cy, base, squash, ang) => {
    const n = 30, p1 = r() * 6, p2 = r() * 6, pts = [];
    for (let i = 0; i < n; i++) {
      const a = i / n * Math.PI * 2;
      const rad = base * (0.8 + 0.2 * Math.sin(a * 3 + p1) + 0.14 * Math.sin(a * 5 + p2) + (r() - 0.5) * 0.1);
      pts.push([cx + Math.cos(a) * rad, cy + Math.sin(a) * rad]);
    }
    const ca = Math.cos(ang), sa = Math.sin(ang);
    ctx.beginPath();
    pts.forEach((p, i) => {
      const dx = p[0] - cx, dy = p[1] - cy;
      const ex = dx * ca + dy * sa, ey = -dx * sa + dy * ca;
      const x = cx + (ex * squash) * ca - ey * sa, y = cy + (ex * squash) * sa + ey * ca;
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    });
    ctx.closePath();
    ctx.fill();
  };
  blob(c, c, 66, 1, 0);
  for (let i = 0; i < 14; i++) {
    const a = r() * 6.283, d = 72 + r() * 46;
    blob(c + Math.cos(a) * d, c + Math.sin(a) * d, 3 + r() * 12, 1.5 + r() * 1.6, a);
  }
  return canvasTexture(canvas, { aniso: 4 });
}

// 平面贴图（白色，用材质 color 上色）：
// soft 柔和圆斑 · x 落点叉 · dashed 虚线圈 · sketch 手绘圈 · staple 订书钉 · hazard 斜纹 · streak 擦痕 · slash 挥砍弧
export function makeFlatTexture(kind) {
  const S = 512, c = S / 2;
  const { canvas, ctx } = makeCanvas(S, S);
  const r = mulberry32(kind.length * 97 + 3);
  ctx.strokeStyle = '#ffffff';
  ctx.fillStyle = '#ffffff';
  ctx.lineCap = 'round';
  if (kind === 'soft') {
    const g = ctx.createRadialGradient(c, c, 0, c, c, c);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.55, 'rgba(255,255,255,0.6)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
  } else if (kind === 'x') {
    const e = 92;
    for (let pass = 0; pass < 2; pass++) {
      ctx.globalAlpha = pass ? 0.5 : 1;
      ctx.lineWidth = pass ? 14 : 24;
      const j = () => (r() - 0.5) * 14;
      ctx.beginPath();
      ctx.moveTo(c - e + j(), c - e + j()); ctx.lineTo(c + e + j(), c + e + j());
      ctx.moveTo(c + e + j(), c - e + j()); ctx.lineTo(c - e + j(), c + e + j());
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  } else if (kind === 'dashed') {
    const n = 32;
    ctx.lineWidth = 10;
    for (let i = 0; i < n; i++) {
      const a0 = i / n * Math.PI * 2 + 0.014, a1 = (i + 1) / n * Math.PI * 2 - 0.014;
      ctx.beginPath();
      for (let k = 0; k <= 6; k++) {
        const a = a0 + (a1 - a0) * k / 6;
        const rr = 236 + Math.sin(a * 5 + i) * 2 + (r() - 0.5) * 3;
        k ? ctx.lineTo(c + Math.cos(a) * rr, c + Math.sin(a) * rr) : ctx.moveTo(c + Math.cos(a) * rr, c + Math.sin(a) * rr);
      }
      ctx.stroke();
    }
  } else if (kind === 'sketch') {
    for (let pass = 0; pass < 2; pass++) {
      ctx.globalAlpha = pass ? 0.45 : 1;
      ctx.lineWidth = pass ? 7 : 12;
      ctx.beginPath();
      const n = 72;
      for (let i = 0; i <= n; i++) {
        const a = i / n * Math.PI * 2;
        const rr = 234 + (pass ? 4 : 0) + Math.sin(a * 3 + pass * 2) * 4 + (r() - 0.5) * 5;
        i ? ctx.lineTo(c + Math.cos(a) * rr, c + Math.sin(a) * rr) : ctx.moveTo(c + Math.cos(a) * rr, c + Math.sin(a) * rr);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  } else if (kind === 'staple') {
    // 三根钉在纸上的订书钉
    for (let i = -1; i <= 1; i++) {
      const y = c + i * 58;
      ctx.lineWidth = 26;
      ctx.beginPath(); ctx.moveTo(c - 150, y + (r() - 0.5) * 10); ctx.lineTo(c + 150, y + (r() - 0.5) * 10); ctx.stroke();
    }
  } else if (kind === 'hazard') {
    ctx.save();
    ctx.translate(c, c);
    ctx.rotate(-0.6);
    for (let x = -S; x < S; x += 64) ctx.fillRect(x, -S, 32, S * 2);
    ctx.restore();
  } else if (kind === 'streak') {
    ctx.shadowColor = '#ffffff';
    ctx.shadowBlur = 46;
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.fillRect(46, 70, S - 92, S - 140);
    ctx.fillRect(46, 70, S - 92, S - 140);
  } else if (kind === 'slash') {
    for (const [rr, lw, al] of [[176, 30, 1], [150, 10, 0.45], [200, 6, 0.4]]) {
      ctx.strokeStyle = `rgba(255,255,255,${al})`;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.arc(c, c, rr, -1.0, 1.0);
      ctx.stroke();
    }
  }
  return canvasTexture(canvas, { aniso: 4 });
}

// 燕尾旗：旗面 + 五角星（直接画成实际颜色，每个阵营一张）
export function makeFlagTexture(flagColor, starColor) {
  const { canvas, ctx } = makeCanvas(256, 160);
  const pen = new Pen(ctx, x => x, y => y, 1, 9);
  pen.shape([[8, 12], [248, 12], [198, 80], [248, 148], [8, 148]], { fill: flagColor, lw: 6, jitter: 1.6, smooth: false });
  pen.shape(Pen.star(92, 80, 46, 19, 5), { fill: starColor, lw: 4, jitter: 0.8, streaks: false, offset: 0 });
  return canvasTexture(canvas, { aniso: 4 });
}

// 界面小图标（手绘风，返回 dataURL）
export function makeIcon(kind) {
  const S = 96;
  const { canvas, ctx } = makeCanvas(S, S);
  const p = new Pen(ctx, x => x, y => y, 1, 400 + kind.length * 13);
  const box = { smooth: false, lw: 4, jitter: 1.2, streaks: true };
  if (kind === 'erase') {
    p.shape([[12, 64], [32, 30], [84, 30], [64, 64]], { fill: '#f08a9b', ...box });
    p.shape([[32, 30], [84, 30], [75, 45], [23, 45]], { fill: '#fbf8f1', ...box });
  } else if (kind === 'dash') {
    p.line(8, 40, 38, 40, INK, 5); p.line(12, 56, 42, 56, INK, 5); p.line(18, 72, 46, 72, INK, 4);
    p.shape([[42, 22], [86, 48], [42, 74], [54, 48]], { fill: '#3f7df2', ...box });
  } else if (kind === 'staple') {
    p.shape([[14, 68], [84, 68], [84, 77], [14, 77]], { fill: '#4a4f57', ...box });
    p.shape([[16, 62], [78, 44], [86, 53], [22, 69]], { fill: '#ee574c', ...box });
    p.strokeOpen([[22, 60], [22, 50], [40, 50], [40, 58]], '#c9ccd2', 4, { smooth: false, jitter: 0.4 });
  } else if (kind === 'plane') {
    p.shape([[8, 52], [88, 18], [54, 62], [44, 52]], { fill: '#fffdf2', ...box });
    p.shape([[44, 52], [54, 62], [46, 82]], { fill: '#e9e2cf', ...box });
    p.line(44, 52, 88, 18, INK, 3);
  } else if (kind === 'atk') {
    p.shape([[10, 38], [56, 33], [56, 59], [10, 54]], { fill: '#f2b632', ...box });
    p.shape([[56, 33], [88, 46], [56, 59]], { fill: '#e6c79a', ...box });
    p.shape([[78, 41.5], [88, 46], [78, 50.5]], { fill: '#2d2a2e', stroke: null, offset: 0 });
  } else if (kind === 'hp') {
    p.shape([[14, 54], [46, 54], [46, 76], [14, 76]], { fill: '#e9e2cf', ...box });
    p.shape([[24, 40], [56, 40], [56, 62], [24, 62]], { fill: '#f6f3ea', ...box });
    p.shape([[34, 26], [66, 26], [66, 48], [34, 48]], { fill: '#ffffff', ...box });
  } else if (kind === 'spd') {
    p.line(8, 34, 34, 34, INK, 5); p.line(6, 50, 28, 50, INK, 5); p.line(8, 66, 34, 66, INK, 5);
    p.shape([[46, 30], [62, 30], [64, 56], [86, 62], [86, 72], [46, 72]], { fill: '#6b4a34', ...box });
  } else if (kind === 'triple') {
    // 扇形排开的三支铅笔
    for (const q of [[14, 78, 72, 20], [24, 88, 84, 36], [6, 64, 58, 10]]) {
      p.line(q[0], q[1], q[2] - 9, q[3] + 7, INK, 11, { jitter: 0.5 });
      p.line(q[0], q[1], q[2] - 9, q[3] + 7, '#f2b632', 6, { jitter: 0.5 });
      p.line(q[2] - 9, q[3] + 7, q[2], q[3], INK, 6, { jitter: 0.2 });
    }
  } else if (kind === 'hop') {
    // 折尺 + 起跳线
    p.strokeOpen([[10, 78], [34, 24], [56, 70], [86, 20]], INK, 10, { smooth: false, jitter: 0.5 });
    p.strokeOpen([[10, 78], [34, 24], [56, 70], [86, 20]], '#f2b632', 5, { smooth: false, jitter: 0.5 });
    p.line(6, 90, 30, 90, INK, 4); p.line(10, 82, 26, 82, INK, 3);
  } else if (kind === 'rain') {
    // 一朵云 + 落下来的铅笔
    p.dot(32, 26, 13, '#ffffff'); p.dot(50, 19, 17, '#ffffff'); p.dot(68, 27, 12, '#ffffff');
    for (const x of [26, 48, 70]) {
      p.line(x, 44, x - 2, 68, '#f2b632', 8);
      p.line(x - 2, 68, x - 3, 80, INK, 6);
    }
  } else if (kind === 'shield') {
    // 当盾用的一大卷胶带
    p.dot(48, 50, 34, '#f7f9fc'); p.dot(48, 50, 23, '#e2e7ee', { stroke: '#8a95a6' }); p.dot(48, 50, 10, '#3f7df2');
    p.line(74, 70, 88, 86, '#f7f9fc', 9);
  } else if (kind === 'glue') {
    // 斜贴的一条胶带
    p.shape([[8, 58], [88, 34], [88, 50], [8, 74]], { fill: '#f6e9a6', ...box });
    p.line(12, 66, 84, 44, 'rgba(255,255,255,0.8)', 3);
    p.dot(26, 26, 7, '#ffffff'); p.dot(70, 80, 7, '#ffffff');
  } else if (kind === 'fortress') {
    // 回形针围住一颗星
    p.strokeOpen(Pen.rrect(20, 12, 76, 84, 17, 5), INK, 8, { smooth: false, jitter: 0.4 });
    p.strokeOpen(Pen.rrect(20, 12, 76, 84, 17, 5), '#c9ccd2', 4, { smooth: false, jitter: 0.4 });
    p.shape(Pen.star(48, 48, 14, 6), { fill: '#f6c445', lw: 3, jitter: 0.5, streaks: false });
  } else if (kind === 'mend') {
    // 荧光绿十字
    p.shape([[38, 12], [58, 12], [58, 38], [84, 38], [84, 58], [58, 58], [58, 84], [38, 84], [38, 58], [12, 58], [12, 38], [38, 38]], { fill: '#c8f04a', ...box });
    p.dot(86, 14, 4, '#ffe08a'); p.dot(10, 82, 4, '#ffe08a'); p.dot(88, 86, 3, '#ffffff');
  } else if (kind === 'lane') {
    // 荧光笔划出的一道箭头
    p.shape([[6, 52], [60, 44], [60, 30], [90, 56], [60, 82], [60, 68], [6, 74]], { fill: '#d6f45a', ...box });
    p.line(12, 62, 54, 57, 'rgba(255,255,255,0.8)', 3);
  } else if (kind === 'revive') {
    // 大号荧光笔 + 炸开的十字光
    p.shape(Pen.star(30, 30, 24, 10, 8), { fill: '#ffe08a', ...box });
    p.shape(Pen.star(30, 30, 11, 4.5, 8), { fill: '#ffffff', streaks: false });
    p.shape([[12, 88], [28, 62], [82, 18], [92, 30], [40, 78]], { fill: '#c8f04a', ...box });
    p.line(30, 74, 78, 34, 'rgba(255,255,255,0.7)', 3);
  } else if (kind === 'spin') {
    // 圆规画出的一个圆
    p.strokeOpen(Pen.arc(48, 50, 32, 0.5, 6.0, 30), INK, 9, { jitter: 0.5 });
    p.strokeOpen(Pen.arc(48, 50, 32, 0.5, 6.0, 30), '#8e6fd8', 5, { jitter: 0.5 });
    p.line(48, 50, 76, 34, INK, 5); p.dot(48, 50, 6, '#c9ccd2');
    p.shape([[70, 30], [84, 28], [78, 40]], { fill: '#2d2a2e', stroke: null, offset: 0 });
  } else if (kind === 'lunge') {
    // 一根扎出去的钢针
    p.line(8, 70, 30, 60, INK, 4); p.line(12, 84, 36, 72, INK, 4);
    p.shape([[22, 66], [34, 78], [70, 36], [88, 10], [62, 26]], { fill: '#c9ccd2', ...box });
    p.dot(30, 72, 9, '#8e6fd8');
  } else if (kind === 'rings') {
    for (const [r, c] of [[38, '#8e6fd8'], [25, '#b39cf0'], [12, '#e0d6ff']]) {
      p.strokeOpen(Pen.arc(48, 48, r, 0, 6.3, 30), INK, 8, { jitter: 0.5 });
      p.strokeOpen(Pen.arc(48, 48, r, 0, 6.3, 30), c, 4.5, { jitter: 0.5 });
    }
    p.dot(48, 48, 4, INK);
  } else if (kind === 'fold') {
    // 一顶折纸帽 + 小人
    p.shape([[18, 50], [78, 50], [48, 12]], { fill: '#fffdf2', ...box });
    p.line(48, 14, 48, 50, 'rgba(60,50,40,0.4)', 2.5);
    p.dot(48, 62, 11, '#fbdcb4');
    p.shape([[32, 72], [64, 72], [68, 90], [28, 90]], { fill: '#f08a4b', ...box });
  } else if (kind === 'dart') {
    p.line(6, 30, 30, 34, INK, 4); p.line(4, 46, 24, 48, INK, 4); p.line(10, 62, 28, 60, INK, 3);
    p.shape([[26, 44], [90, 24], [58, 70], [50, 54]], { fill: '#fffdf2', ...box });
    p.shape([[50, 54], [58, 70], [48, 84]], { fill: '#e9e2cf', ...box });
    p.line(50, 54, 90, 24, INK, 3);
  } else if (kind === 'cranes') {
    // 千纸鹤
    p.shape([[10, 40], [44, 46], [36, 62]], { fill: '#fffdf2', ...box });
    p.shape([[36, 62], [44, 46], [84, 18], [60, 60]], { fill: '#ffe9d2', ...box });
    p.shape([[36, 62], [60, 60], [70, 84], [44, 76]], { fill: '#f6c9a0', ...box });
    p.shape([[10, 40], [4, 30], [18, 36]], { fill: '#f08a4b', stroke: null, offset: 0 });
  } else if (kind === 'hero') {
    p.shape([[20, 84], [30, 30], [66, 30], [76, 84]], { fill: '#3f7df2', ...box });
    p.shape(Pen.star(48, 54, 16, 7), { fill: '#f6c445', lw: 3, jitter: 0.5, streaks: false });
  }
  return canvas.toDataURL();
}

export function makeTextures() {
  return {
    papers: { grid: makePaperTexture('grid'), ruled: makePaperTexture('ruled'), kraft: makePaperTexture('kraft') },
    desks: { wood: makeDeskTexture('wood'), mat: makeDeskTexture('mat'), dark: makeDeskTexture('dark') },
    grain: makeGrainTexture(),
    brick: makeBrickTexture(false),
    brickDoor: makeBrickTexture(true),
    splats: [makeSplatTexture(1), makeSplatTexture(2), makeSplatTexture(3), makeSplatTexture(4)],
    ringDash: makeFlatTexture('dashed'),
    ringSketch: makeFlatTexture('sketch'),
    markerX: makeFlatTexture('x'),
    soft: makeFlatTexture('soft'),
    staple: makeFlatTexture('staple'),
    hazard: makeFlatTexture('hazard'),
    streak: makeFlatTexture('streak'),
    slash: makeFlatTexture('slash'),
    flags: [
      makeFlagTexture(TEAM_INFO[0].main, '#ffffff'),
      makeFlagTexture(TEAM_INFO[1].main, '#ffffff'),
      makeFlagTexture('#efe8d6', '#9aa0ad'),
    ],
  };
}
