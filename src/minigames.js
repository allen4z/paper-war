// 课间小游戏：接墨滴、削铅笔、擦掉涂鸦。每个都是一张 560×340 的手绘风画布，打完给奖励。
import { Pen, makeCanvas } from './art.js';
import { INK } from './config.js';

const W = 560, H = 340;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const HAND = '"Hannotate SC", "HanziPen SC", "Wawati SC", "YouYuan", "Comic Sans MS", "Chalkboard SE", "PingFang SC", "Microsoft YaHei", sans-serif';
const BLUE = '#2557b9', RED = '#b1342c', GOLD = '#b8860b', GREEN = '#2f8f57';

function text(ctx, str, x, y, size, color, align = 'center', weight = 700) {
  ctx.font = `${weight} ${size}px ${HAND}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(str, x, y);
}

function paperBG(ctx) {
  ctx.fillStyle = '#fbf8ec';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(86,124,168,0.16)';
  ctx.lineWidth = 1;
  for (let y = 28; y < H; y += 28) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  ctx.strokeStyle = 'rgba(222,96,96,0.35)';
  ctx.beginPath(); ctx.moveTo(46, 0); ctx.lineTo(46, H); ctx.stroke();
}

function timerBar(ctx, frac) {
  ctx.fillStyle = 'rgba(43,37,33,0.12)';
  ctx.fillRect(14, 12, W - 28, 8);
  ctx.fillStyle = frac > 0.3 ? '#3f7df2' : '#ee574c';
  ctx.fillRect(14, 12, (W - 28) * clamp(frac, 0, 1), 8);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  ctx.strokeRect(14, 12, W - 28, 8);
}

function drop(ctx, x, y, r, color) {
  ctx.fillStyle = color;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(x, y - r * 2.1);
  ctx.bezierCurveTo(x + r * 1.5, y - r * 0.4, x + r, y + r * 0.8, x, y + r);
  ctx.bezierCurveTo(x - r, y + r * 0.8, x - r * 1.5, y - r * 0.4, x, y - r * 2.1);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ctx.beginPath();
  ctx.ellipse(x - r * 0.3, y, r * 0.22, r * 0.4, -0.4, 0, Math.PI * 2);
  ctx.fill();
}

/* ---------------- 1. 接墨滴 ---------------- */
const drops = {
  init(s) {
    s.cup = W / 2; s.nextD = 0.4; s.drops = []; s.splats = []; s.caught = 0; s.bestStreak = 0;
  },
  update(s, dt) {
    let vx = 0;
    if (s.keys.has('arrowleft') || s.keys.has('a')) vx -= 1;
    if (s.keys.has('arrowright') || s.keys.has('d')) vx += 1;
    if (vx) s.cup += vx * 440 * dt;
    else if (s.pointerSeen) s.cup += (s.mx - s.cup) * Math.min(1, dt * 18);
    s.cup = clamp(s.cup, 48, W - 48);
    s.nextD -= dt;
    if (s.nextD <= 0) {
      s.nextD = 0.24 + Math.random() * 0.3;
      const r = Math.random();
      s.drops.push({ x: 44 + Math.random() * (W - 88), y: 54, vy: 80 + Math.random() * 80, kind: r < 0.12 ? 'gold' : r < 0.32 ? 'red' : 'blue' });
    }
    const top = H - 84;
    for (let i = s.drops.length - 1; i >= 0; i--) {
      const d = s.drops[i];
      d.vy += 170 * dt;
      d.y += d.vy * dt;
      if (d.y < top) continue;
      if (Math.abs(d.x - s.cup) < 42) {
        if (d.kind === 'red') {
          s.ink = Math.max(0, s.ink - 15);
          s.streak = 0;
          s.shake = 7;
          s.texts.push({ x: d.x, y: top - 8, str: '-15', t: 0, color: RED });
          s.sound.play('mgBad');
        } else {
          const v = d.kind === 'gold' ? 25 : 10;
          s.ink += v;
          s.caught++;
          s.streak = (s.streak || 0) + 1;
          s.bestStreak = Math.max(s.bestStreak, s.streak);
          s.texts.push({ x: d.x, y: top - 8, str: '+' + v, t: 0, color: d.kind === 'gold' ? GOLD : BLUE });
          if (s.streak % 5 === 0) s.texts.push({ x: s.cup, y: top - 40, str: '连击 ×' + s.streak, t: 0, color: '#e08a00' });
          s.sound.play('mgOk');
        }
      } else if (d.kind !== 'red') {
        s.streak = 0;
        s.splats.push({ x: d.x, t: 0, kind: d.kind });
      }
      s.drops.splice(i, 1);
    }
    for (const sp of s.splats) sp.t += dt;
    s.splats = s.splats.filter(sp => sp.t < 1.3);
  },
  draw(s, ctx) {
    // 顶上的墨水管
    ctx.fillStyle = '#22304f';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(28, 30);
    ctx.lineTo(W - 28, 30);
    ctx.quadraticCurveTo(W - 16, 30, W - 16, 42);
    ctx.lineTo(W - 16, 50);
    ctx.lineTo(16, 50);
    ctx.lineTo(16, 42);
    ctx.quadraticCurveTo(16, 30, 28, 30);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#3f7df2';
    ctx.fillRect(28, 36, W - 56, 4);
    // 地面
    ctx.fillStyle = '#d9c7a3';
    ctx.fillRect(0, H - 30, W, 30);
    ctx.strokeStyle = 'rgba(80,60,40,0.4)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, H - 30); ctx.lineTo(W, H - 30); ctx.stroke();
    for (const sp of s.splats) {
      ctx.globalAlpha = 1 - sp.t / 1.3;
      ctx.fillStyle = sp.kind === 'gold' ? '#d4a017' : '#1f3f8f';
      ctx.beginPath();
      ctx.ellipse(sp.x, H - 26, 14 + sp.t * 14, 4 + sp.t * 3, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    for (const d of s.drops) drop(ctx, d.x, d.y, d.kind === 'gold' ? 11 : 9, d.kind === 'red' ? '#ee574c' : d.kind === 'gold' ? '#f6c445' : '#3f7df2');
    // 墨水瓶（玩家）
    const x = s.cup, y = H - 58;
    ctx.fillStyle = '#22304f';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x - 42, y);
    ctx.lineTo(x + 42, y);
    ctx.lineTo(x + 34, y + 46);
    ctx.lineTo(x - 34, y + 46);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#f4ecd6';
    ctx.fillRect(x - 36, y + 12, 72, 16);
    ctx.strokeRect(x - 36, y + 12, 72, 16);
    text(ctx, '墨', x, y + 20, 15, '#22304f');
    ctx.fillStyle = '#111';
    ctx.fillRect(x - 30, y - 8, 60, 8);
    ctx.strokeRect(x - 30, y - 8, 60, 8);
    text(ctx, `墨水 +${s.ink}`, W / 2, 70, 20, INK);
    text(ctx, `接到 ${s.caught} 滴`, W - 30, H - 14, 14, 'rgba(60,45,30,0.8)', 'right', 600);
  },
  result(s) {
    return { ink: s.ink, xp: MINI_GAMES.drops.xp + (s.bestStreak >= 5 ? 3 : 0), text: `接到 ${s.caught} 滴墨水，最长连击 ×${s.bestStreak}`, win: s.ink >= 90 };
  },
};

/* ---------------- 2. 削铅笔 ---------------- */
const BX = 90, BW = 380;
const sharpen = {
  init(s) {
    s.ok = 0; s.tries = 0; s.need = 5; s.maxTries = 9;
    s.cx = BX + 20; s.dir = 1; s.speed = 330; s.zoneW = 0.18; s.wait = 0; s.msg = ''; s.msgT = 0;
    sharpen.newZone(s);
  },
  newZone(s) { s.zone = 0.13 + Math.random() * 0.74; },
  press(s) {
    if (s.wait > 0 || s.over) return;
    s.tries++;
    const pos = (s.cx - BX) / BW;
    if (Math.abs(pos - s.zone) < s.zoneW / 2) {
      s.ok++;
      s.ink += 15;
      s.msg = ['沙沙——', '很稳！', '笔尖更尖了', '漂亮', "完美！削好了"] [Math.min(4, s.ok - 1)];
      s.msgT = 0.8;
      s.sound.play('mgOk');
      if (s.ok >= s.need) { s.over = true; s.sound.play('mgWin'); }
      else { s.speed += 50; s.zoneW = Math.max(0.085, s.zoneW - 0.018); }
    } else {
      s.msg = pos < s.zone ? '太早了…断铅了' : '太晚了…划到桌面了';
      s.msgT = 0.8;
      s.shake = 5;
      s.sound.play('mgBad');
      if (s.tries >= s.maxTries) s.over = true;
    }
    s.wait = 0.42;
  },
  update(s, dt) {
    if (s.msgT > 0) s.msgT -= dt;
    if (s.wait > 0) {
      s.wait -= dt;
      if (s.wait <= 0 && !s.over) sharpen.newZone(s);
      return;
    }
    s.cx += s.dir * s.speed * dt;
    if (s.cx > BX + BW) { s.cx = BX + BW; s.dir = -1; }
    if (s.cx < BX) { s.cx = BX; s.dir = 1; }
  },
  draw(s, ctx) {
    // 铅笔：越削越尖
    const tip = 34 + s.ok * 26, y = 96;
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = INK;
    ctx.fillStyle = '#f08a9b'; ctx.fillRect(54, y - 22, 26, 44); ctx.strokeRect(54, y - 22, 26, 44);
    ctx.fillStyle = '#c9ccd2'; ctx.fillRect(80, y - 23, 18, 46); ctx.strokeRect(80, y - 23, 18, 46);
    ctx.fillStyle = '#f2b632'; ctx.fillRect(98, y - 22, 190, 44); ctx.strokeRect(98, y - 22, 190, 44);
    ctx.strokeStyle = 'rgba(0,0,0,0.2)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(100, y - 7); ctx.lineTo(286, y - 7); ctx.moveTo(100, y + 8); ctx.lineTo(286, y + 8); ctx.stroke();
    ctx.strokeStyle = INK; ctx.lineWidth = 3.5;
    ctx.fillStyle = '#e6c79a';
    ctx.beginPath(); ctx.moveTo(288, y - 22); ctx.lineTo(288 + tip, y); ctx.lineTo(288, y + 22); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#2d2a2e';
    const lt = tip * 0.3;
    ctx.beginPath(); ctx.moveTo(288 + tip - lt, y - lt * 0.95); ctx.lineTo(288 + tip, y); ctx.lineTo(288 + tip - lt, y + lt * 0.95); ctx.closePath(); ctx.fill(); ctx.stroke();
    text(ctx, '在绿色区间里点击 / 按空格', W / 2, 150, 16, 'rgba(60,45,30,0.8)', 'center', 600);
    // 刻度条
    const by = 200, bh = 30;
    ctx.fillStyle = '#fffdf2';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    ctx.fillRect(BX, by, BW, bh);
    ctx.strokeRect(BX, by, BW, bh);
    ctx.fillStyle = 'rgba(47,143,87,0.75)';
    ctx.fillRect(BX + (s.zone - s.zoneW / 2) * BW, by + 3, s.zoneW * BW, bh - 6);
    // 游标
    ctx.fillStyle = '#ee574c';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(s.cx - 9, by - 14); ctx.lineTo(s.cx + 9, by - 14); ctx.lineTo(s.cx, by); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.fillRect(s.cx - 3, by, 6, bh);
    ctx.strokeRect(s.cx - 3, by, 6, bh);
    text(ctx, `已削尖 ${s.ok} / ${s.need}`, BX, by + bh + 24, 18, BLUE, 'left');
    text(ctx, `剩余机会 ${s.maxTries - s.tries}`, BX + BW, by + bh + 24, 16, 'rgba(60,45,30,0.8)', 'right', 600);
    if (s.msgT > 0) text(ctx, s.msg, W / 2, 176, 22, s.msg.includes('断') || s.msg.includes('晚') ? RED : GREEN);
    text(ctx, `墨水 +${s.ink}`, W - 30, 40, 18, BLUE, 'right');
  },
  result(s) {
    const win = s.ok >= s.need;
    return {
      ink: s.ink, xp: MINI_GAMES.sharpen.xp + (win ? 6 : 0), win,
      buff: s.ok >= 4 ? { ranged: 45 } : null,
      text: `削尖 ${s.ok} 次${s.ok >= 4 ? '，全军弓手攻击 +30%（45 秒）' : ''}`,
    };
  },
};

/* ---------------- 3. 擦掉涂鸦 ---------------- */
function drawMonster(ctx, x, y, r, seed) {
  const p = new Pen(ctx, a => a, b => b, 1, seed);
  const col = '#c62f2f';
  p.strokeOpen(Pen.circle(x, y, r, 22), col, 4.5, { smooth: true, jitter: 3, passes: 2 });
  p.strokeOpen(Pen.circle(x + 3, y - 2, r * 0.72, 18), col, 3.5, { smooth: true, jitter: 3, passes: 1 });
  p.strokeOpen(Pen.circle(x - 4, y + 3, r * 0.46, 14), col, 3, { smooth: true, jitter: 2, passes: 1 });
  // 眼睛和牙
  for (const sx of [-1, 1]) {
    p.dot(x + sx * r * 0.3, y - r * 0.12, r * 0.17, '#ffffff', { stroke: col, lw: 2.5, jitter: 0.6 });
    p.dot(x + sx * r * 0.3, y - r * 0.1, r * 0.07, '#1a1a1a', { stroke: null });
  }
  p.strokeOpen([[x - r * 0.36, y + r * 0.3], [x - r * 0.18, y + r * 0.44], [x, y + r * 0.3], [x + r * 0.18, y + r * 0.44], [x + r * 0.36, y + r * 0.3]], col, 3, { smooth: false, jitter: 0.5 });
  p.strokeOpen([[x - r * 0.5, y - r * 0.7], [x - r * 0.66, y - r * 1.02], [x - r * 0.3, y - r * 0.86]], col, 3, { smooth: false, jitter: 0.5 });
  p.strokeOpen([[x + r * 0.5, y - r * 0.7], [x + r * 0.66, y - r * 1.02], [x + r * 0.3, y - r * 0.86]], col, 3, { smooth: false, jitter: 0.5 });
}

const erase = {
  init(s) {
    const layer = makeCanvas(W, H);
    s.layer = layer.canvas;
    s.ctxL = layer.ctx;
    s.doodles = [];
    s.erased = 0;
    s.prev = null;
    s.checkT = 0.2;
    s.rub = 0;
    // 在九宫格里挑六个不重叠的位置画小怪物
    const cells = [];
    for (let gy = 0; gy < 3; gy++) for (let gx = 0; gx < 3; gx++) cells.push([gx, gy]);
    for (let i = cells.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [cells[i], cells[j]] = [cells[j], cells[i]]; }
    cells.slice(0, 6).forEach(([gx, gy], i) => {
      const x = 128 + gx * 160 + (Math.random() - 0.5) * 24, y = 106 + gy * 78 + (Math.random() - 0.5) * 10, r = 28 + Math.random() * 8;
      drawMonster(s.ctxL, x, y, r, 900 + i * 7);
      s.doodles.push({ x, y, r, done: false });
    });
  },
  down(s) { s.prev = [s.mx, s.my]; erase.rub(s); },
  move(s) { if (s.down) erase.rub(s); },
  up(s) { s.prev = null; },
  rub(s) {
    const c = s.ctxL;
    c.globalCompositeOperation = 'destination-out';
    c.lineWidth = 30;
    c.lineCap = 'round';
    c.strokeStyle = '#000';
    c.beginPath();
    c.moveTo(s.prev ? s.prev[0] : s.mx, s.prev ? s.prev[1] : s.my);
    c.lineTo(s.mx, s.my);
    c.stroke();
    c.globalCompositeOperation = 'source-over';
    s.prev = [s.mx, s.my];
    s.rub += 1;
    if (s.rub % 5 === 0) s.sound.play('mgOk');
  },
  update(s, dt) {
    if (!s.down) s.prev = null;
    if (s.over) return;
    s.checkT -= dt;
    if (s.checkT > 0) return;
    s.checkT = 0.12;
    for (const d of s.doodles) {
      if (d.done) continue;
      const img = s.ctxL.getImageData(Math.round(d.x - 12), Math.round(d.y - 12), 24, 24).data;
      let a = 0;
      for (let i = 3; i < img.length; i += 4) a += img[i];
      if (a / (24 * 24 * 255) < 0.2) {
        d.done = true;
        s.erased++;
        s.ink += 12;
        s.texts.push({ x: d.x, y: d.y, str: '擦掉了！+12', t: 0, color: GREEN });
      }
    }
    if (s.erased >= s.doodles.length) { s.over = true; s.bonus = 40; s.sound.play('mgWin'); }
  },
  draw(s, ctx) {
    ctx.drawImage(s.layer, 0, 0);
    text(ctx, `还剩 ${s.doodles.length - s.erased} 只涂鸦`, W / 2, 42, 20, INK);
    text(ctx, `墨水 +${s.ink}`, W - 30, 72, 18, BLUE, 'right');
    if (s.pointerSeen) {
      // 手里的橡皮
      ctx.save();
      ctx.translate(s.mx, s.my);
      ctx.rotate(-0.5);
      ctx.fillStyle = '#fbf8f1';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3;
      ctx.fillRect(-26, -17, 40, 34);
      ctx.strokeRect(-26, -17, 40, 34);
      ctx.fillStyle = '#f08a9b';
      ctx.fillRect(14, -17, 20, 34);
      ctx.strokeRect(14, -17, 20, 34);
      ctx.restore();
    }
  },
  result(s) {
    const all = s.erased >= s.doodles.length;
    const ink = 12 * s.erased + (all ? 40 : 0);
    return { ink, xp: 5 * s.erased + (all ? 6 : 0), win: all, text: `擦掉了 ${s.erased} / ${s.doodles.length} 只涂鸦${all ? '，全干净了！奖励 +40 墨水' : ''}` };
  },
};

export const MINI_GAMES = {
  drops: { name: '接墨滴', how: '左右移动鼠标（或按 ← →）接住墨滴：蓝 +10、金 +25，红色是敌军墨水 −15', dur: 8, xp: 6 },
  sharpen: { name: '削铅笔', how: '指针走到绿色区间时点击（或按空格）。削尖 5 次过关，手越稳奖励越多', dur: 14, xp: 8 },
  erase: { name: '擦掉涂鸦', how: '按住鼠标在红色涂鸦上来回擦，把它们全部擦干净。每只都给英雄经验', dur: 9, xp: 10 },
};
const IMPL = { drops, sharpen, erase };
export const MINI_IDS = Object.keys(MINI_GAMES);

// 打开一个小游戏。返回 { update(dt), destroy() }；结束时调用 onDone(result)
export function runMiniGame(id, mount, sound, onDone) {
  const def = MINI_GAMES[id], impl = IMPL[id];
  const { canvas, ctx } = makeCanvas(W, H);
  canvas.className = 'mg-canvas';
  mount.appendChild(canvas);
  const s = {
    id, def, ctx, t: 0, left: def.dur, over: false, mx: W / 2, my: H / 2, down: false, keys: new Set(),
    ink: 0, texts: [], shake: 0, pointerSeen: false, done: false, sound, bonus: 0,
  };
  impl.init(s);

  const toLocal = e => {
    const r = canvas.getBoundingClientRect();
    s.mx = (e.clientX - r.left) / r.width * W;
    s.my = (e.clientY - r.top) / r.height * H;
    s.pointerSeen = true;
  };
  const onDown = e => { toLocal(e); s.down = true; if (impl.press) impl.press(s); if (impl.down) impl.down(s); e.preventDefault(); };
  const onMove = e => { toLocal(e); if (s.down && impl.move) impl.move(s); };
  const onUp = () => { s.down = false; if (impl.up) impl.up(s); };
  const onKey = e => {
    const k = e.key.toLowerCase();
    if (k === ' ' || k.startsWith('arrow')) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) { if (k === ' ') { if (impl.press) impl.press(s); } else s.keys.add(k); }
    }
  };
  const onKeyUp = e => s.keys.delete(e.key.toLowerCase());
  canvas.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKeyUp, true);

  function draw() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    if (s.shake > 0) ctx.translate((Math.random() - 0.5) * s.shake, (Math.random() - 0.5) * s.shake);
    paperBG(ctx);
    impl.draw(s, ctx);
    timerBar(ctx, s.left / def.dur);
    for (const t of s.texts) {
      ctx.globalAlpha = 1 - t.t / 0.9;
      text(ctx, t.str, t.x, t.y - t.t * 30, 20, t.color);
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  function destroy() {
    canvas.removeEventListener('pointerdown', onDown);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', onKeyUp, true);
    canvas.remove();
  }

  draw();
  return {
    s,
    update(dt) {
      if (s.done) return;
      s.t += dt;
      s.left -= dt;
      impl.update(s, dt);
      s.shake = Math.max(0, s.shake - dt * 45);
      for (const t of s.texts) t.t += dt;
      s.texts = s.texts.filter(t => t.t < 0.9);
      draw();
      if (s.left <= 0 || s.over) {
        s.done = true;
        const r = impl.result(s);
        if (s.bonus) r.ink += s.bonus;
        onDone(r);
      }
    },
    destroy,
  };
}
