// 寻路网格 + 从目标点反向扩散的流场（Flow Field）。
// 每支小队下达命令时算一次流场，再把流场拉直成几个路点，全队沿同一条路走。

const TH_WALL = 0.5; // 城墙厚度（和 Castle 模型一致）

export class NavGrid {
  constructor(w, h, cell) {
    this.cell = cell;
    this.cols = Math.round(w / cell);
    this.rows = Math.round(h / cell);
    this.minX = -w / 2;
    this.minZ = -h / 2;
    const N = this.cols * this.rows;
    this.blocked = new Uint8Array(this.cols * this.rows);
    // 陡地（能走，但有代价）：1 = 纸山（爬上去慢，寻路宁可绕路），2 = 墨渍（只是走得慢）
    this.rough = new Uint8Array(this.cols * this.rows);
    this.small = new Uint8Array(this.cols * this.rows); // 墨水瓶、树、纸团这类绕一步就过去的小障碍
    // 城门格：城堡外壳没破时，只有这座城的主人能走（敌人得先把外壳打破）
    this.gates = [new Uint8Array(N), new Uint8Array(N)];
    this.castles = [null, null]; // 每座城堡挡路的格子（外壳 + 主楼），外壳打破时要把外壳那部分放开
    this.pen = null;
  }

  cx(x) { return Math.floor((x - this.minX) / this.cell); }
  cz(z) { return Math.floor((z - this.minZ) / this.cell); }
  inBounds(cx, cz) { return cx >= 0 && cz >= 0 && cx < this.cols && cz < this.rows; }
  // team >= 0 时同时考虑城门：别家的城门对本队是关着的
  isBlocked(cx, cz, team = -1) {
    if (!this.inBounds(cx, cz)) return true;
    const i = cz * this.cols + cx;
    if (this.blocked[i] === 1) return true;
    return team >= 0 && ((this.gates[0][i] === 1 && team !== 0) || (this.gates[1][i] === 1 && team !== 1));
  }

  index(x, z) {
    const cx = Math.min(this.cols - 1, Math.max(0, this.cx(x)));
    const cz = Math.min(this.rows - 1, Math.max(0, this.cz(z)));
    return cz * this.cols + cx;
  }

  blockedAt(x, z, team = -1) { return this.isBlocked(this.cx(x), this.cz(z), team); }

  centerX(cx) { return this.minX + (cx + 0.5) * this.cell; }
  centerZ(cz) { return this.minZ + (cz + 0.5) * this.cell; }

  blockCircle(x, z, r) {
    const c0 = Math.max(0, this.cx(x - r)), c1 = Math.min(this.cols - 1, this.cx(x + r));
    const r0 = Math.max(0, this.cz(z - r)), r1 = Math.min(this.rows - 1, this.cz(z + r));
    for (let cz = r0; cz <= r1; cz++) {
      for (let cx = c0; cx <= c1; cx++) {
        const dx = this.centerX(cx) - x, dz = this.centerZ(cz) - z;
        if (dx * dx + dz * dz <= r * r) this.blocked[cz * this.cols + cx] = this.small[cz * this.cols + cx] = 1;
      }
    }
  }

  // 一块长方形的障碍（橡皮墙、墨水河）
  blockRect(x0, z0, x1, z1) {
    const c0 = Math.max(0, this.cx(Math.min(x0, x1))), c1 = Math.min(this.cols - 1, this.cx(Math.max(x0, x1) - 1e-6));
    const r0 = Math.max(0, this.cz(Math.min(z0, z1))), r1 = Math.min(this.rows - 1, this.cz(Math.max(z0, z1) - 1e-6));
    for (let cz = r0; cz <= r1; cz++) for (let cx = c0; cx <= c1; cx++) this.blocked[cz * this.cols + cx] = 1;
  }

  // 换地图：把障碍、陡地、城堡全部清掉重来
  clear() {
    this.blocked.fill(0);
    this.small.fill(0);
    this.rough.fill(0);
    this.gates[0].fill(0);
    this.gates[1].fill(0);
    this.castles = [null, null];
    this.pen = null;
  }

  // 标出一块陡地。kind 1 = 纸山：走上去速度 ×0.55，寻路时每格多花 ROUGH_COST，离得远就绕着走；
  // kind 2 = 墨渍：走上去速度 ×0.7，不影响寻路
  roughCircle(x, z, r, kind = 1) {
    const c0 = Math.max(0, this.cx(x - r)), c1 = Math.min(this.cols - 1, this.cx(x + r));
    const r0 = Math.max(0, this.cz(z - r)), r1 = Math.min(this.rows - 1, this.cz(z + r));
    for (let cz = r0; cz <= r1; cz++) {
      for (let cx = c0; cx <= c1; cx++) {
        const i = cz * this.cols + cx;
        if (this.blocked[i]) continue;
        const dx = this.centerX(cx) - x, dz = this.centerZ(cz) - z;
        if (dx * dx + dz * dz <= r * r) this.rough[i] = kind;
      }
    }
  }
  // 这一点的陡地类型：0 不是，1 纸山，2 墨渍
  roughAt(x, z) { return this.rough[this.index(x, z)]; }
  // 站在这一点时的移速倍数
  slowAt(x, z) { const k = this.rough[this.index(x, z)]; return k === 1 ? 0.55 : k === 2 ? 0.7 : 1; }

  // 所有障碍物放好之后调用一次：给贴着障碍的格子加“绕行代价”，路径就会自然离山和树远一点
  bake() {
    const N = this.cols * this.rows, cols = this.cols, rows = this.rows;
    const pen = this.pen = new Uint8Array(N);
    for (let cz = 0; cz < rows; cz++) {
      for (let cx = 0; cx < cols; cx++) {
        const i = cz * cols + cx;
        if (this.blocked[i]) continue;
        let n1 = 0, n2 = 0;
        for (let dz = -2; dz <= 2; dz++) {
          for (let dx = -2; dx <= 2; dx++) {
            if (!dx && !dz) continue;
            const nx = cx + dx, nz = cz + dz;
            if (this.isBlocked(nx, nz)) {
              if (Math.max(Math.abs(dx), Math.abs(dz)) === 1) n1++; else n2++;
            }
          }
        }
        pen[i] = Math.min(30, n1 * 9 + n2 * 2);
      }
    }
  }

  // 两点之间（沿直线）是否没有障碍。pad > 0 时同时检查两侧偏移的平行线
  lineClear(x0, z0, x1, z1, pad = 0, team = -1) {
    const dx = x1 - x0, dz = z1 - z0;
    const d = Math.hypot(dx, dz);
    const steps = Math.ceil(d / (this.cell * 0.5));
    if (pad > 0 && d > 1e-6) {
      const ox = (-dz / d) * pad, oz = (dx / d) * pad;
      // 中线也要查：一棵小树只占一两格，正好能卡在两条平行线中间
      return this.lineClear(x0, z0, x1, z1, 0, team) && this.lineClear(x0 + ox, z0 + oz, x1 + ox, z1 + oz, 0, team) && this.lineClear(x0 - ox, z0 - oz, x1 - ox, z1 - oz, 0, team);
    }
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      if (this.blockedAt(x0 + dx * t, z0 + dz * t, team)) return false;
    }
    return true;
  }

  // 两点之间有没有隔着墙、河、城墙。墨水瓶、树、纸团不算：绕一步就过去了
  wallBetween(x0, z0, x1, z1, team = -1) {
    const dx = x1 - x0, dz = z1 - z0;
    const steps = Math.ceil(Math.hypot(dx, dz) / (this.cell * 0.5));
    for (let i = 1; i <= steps; i++) {
      const x = x0 + dx * i / steps, z = z0 + dz * i / steps;
      if (this.blockedAt(x, z, team) && !this.small[this.index(x, z)]) return true;
    }
    return false;
  }

  /* ---------- 城堡布局 ---------- */
  // 城堡（见 world.js 的 Castle）：边长一半 R = 3.2 的方形城墙，正面（朝战场中央）留一个门洞，中间是主楼。
  //   城墙、四角塔楼、主楼 —— 挡路；门洞 —— 只有城的主人能走；其余是能进的院子。
  // facing = 城门朝哪边（世界的 z 方向）：我方城堡在纸的下方，门朝 -z；敌方相反。
  buildCastle(team, cx, cz, facing) {
    const R = 3.2, half = TH_WALL / 2 + this.cell / 2, keepX = 1.45 + 0.05, keepZ = 1.5;
    // 世界 → 城堡本地坐标（和 world.js 里模型的本地坐标一致：门在本地 -z，主楼偏 +z）。
    // facing 是门的朝向（我方朝 -z，敌方朝 +z），本地 z 轴正好和它相反
    const s = -facing;
    const rec = this.castles[team] = { cx, cz, facing, shell: [], gate: [] };
    const gate = this.gates[team].fill(0);
    const c0 = this.cx(cx) - 12, c1 = this.cx(cx) + 12, r0 = this.cz(cz) - 12, r1 = this.cz(cz) + 12;
    for (let cz2 = r0; cz2 <= r1; cz2++) {
      for (let cx2 = c0; cx2 <= c1; cx2++) {
        if (!this.inBounds(cx2, cz2)) continue;
        const i = cz2 * this.cols + cx2;
        const lx = (this.centerX(cx2) - cx) * s, lz = (this.centerZ(cz2) - cz) * s;
        const ax = Math.abs(lx), az = Math.abs(lz);
        const onWall = (ax <= R + half && ax >= R - half && az <= R + half) || (az <= R + half && az >= R - half && ax <= R + half);
        const corner = Math.hypot(ax - R, az - R) <= 1.0;
        // 门洞在正面（本地 -z），2 格宽
        if (az >= R - half && az <= R + half && ax <= 1.0 && lz < 0) { rec.gate.push(i); gate[i] = 1; continue; }
        if (onWall || corner) { rec.shell.push(i); this.blocked[i] = 1; continue; }
        if (ax <= keepX && Math.abs(lz - 0.5) <= keepZ) this.blocked[i] = 1; // 主楼：外壳破了也还在
      }
    }
    // 院子里主人能站的格子（门洞不算）：进驻的部队一人一格，保证都站在城墙里面
    rec.yard = [];
    for (let cz2 = r0; cz2 <= r1; cz2++) {
      for (let cx2 = c0; cx2 <= c1; cx2++) {
        if (!this.inBounds(cx2, cz2)) continue;
        const i = cz2 * this.cols + cx2;
        if (this.blocked[i] || gate[i]) continue;
        if (Math.abs(this.centerX(cx2) - cx) < R && Math.abs(this.centerZ(cz2) - cz) < R) rec.yard.push(i);
      }
    }
    return rec;
  }

  // 院子里离 (x,z) 最近的 n 个空位，彼此至少隔开 minD（used / taken 里是已经有人站的位置）。
  // 只在“从最近的那个格子走得过去”的格子里挑：大家到了落脚点，再各自走到位置上，不会卡在主楼后面
  yardSlots(team, x, z, n, used, minD = 0.7, taken = []) {
    const rec = this.castles[team], cols = this.cols;
    if (!rec || !rec.yard.length) return null;
    const list = [];
    for (const i of rec.yard) {
      if (used && used.has(i)) continue;
      const px = this.centerX(i % cols), pz = this.centerZ((i - i % cols) / cols);
      list.push({ i, x: px, z: pz, d: (px - x) ** 2 + (pz - z) ** 2 });
    }
    if (!list.length) return null;
    list.sort((a, b) => a.d - b.d);
    const m2 = minD * minD;
    const c0 = list.find(k => taken.every(o => (o.x - k.x) ** 2 + (o.z - k.z) ** 2 >= m2)) || list[0];
    const near = list.filter(k => k === c0 || this.lineClear(c0.x, c0.z, k.x, k.z, 0, team));
    const out = [];
    const far = k => out.every(o => (o.x - k.x) ** 2 + (o.z - k.z) ** 2 >= m2) && taken.every(o => (o.x - k.x) ** 2 + (o.z - k.z) ** 2 >= m2);
    for (const k of near) {
      if (far(k)) { out.push(k); if (out.length >= n) break; }
    }
    return out;
  }

  // 外壳被打破：城墙和角楼不再挡路，城门也对所有人开放
  openCastle(team) {
    const rec = this.castles[team];
    if (!rec || !rec.shell.length) return;
    for (const i of rec.shell) this.blocked[i] = 0;
    rec.shell.length = 0;
    this.gates[team].fill(0);
  }

  // 这一点是不是在某座城堡的院子里（城墙以内）
  inCourtyard(team, x, z) {
    const rec = this.castles[team];
    if (!rec) return false;
    const lx = Math.abs((x - rec.cx) * rec.facing), lz = Math.abs((z - rec.cz) * rec.facing);
    return lx <= 3.2 - TH_WALL / 2 && lz <= 3.2 - TH_WALL / 2;
  }

  // 把点限制在战场范围之内（离边缘至少 pad）
  clamp(x, z, pad = 0.6) {
    const hx = -this.minX - pad, hz = -this.minZ - pad;
    return { x: Math.min(hx, Math.max(-hx, x)), z: Math.min(hz, Math.max(-hz, z)) };
  }

  // 离 (x,z) 最近的可行走位置。
  // 传入 (fx,fz)（通常是小队所在位置）时，离点击处差不多远的空位里取离小队更近的那个：
  // 部队会停在自己这一侧，而不是统一挤到某个固定的角上。
  nearestFree(x, z, maxR = 16, fx, fz, team = -1) {
    if (!this.blockedAt(x, z, team)) return { x, z };
    const cx = this.cx(x), cz = this.cz(z);
    if (fx === undefined) {
      for (let r = 1; r <= maxR; r++) {
        for (let dz = -r; dz <= r; dz++) {
          for (let dx = -r; dx <= r; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
            if (!this.isBlocked(cx + dx, cz + dz, team)) return { x: this.centerX(cx + dx), z: this.centerZ(cz + dz) };
          }
        }
      }
      return null;
    }
    // 城堡这种大圆障碍，靠“一圈一圈往外找”会先碰到斜角；这里把范围内的空位全部看一遍
    let bestD = Infinity;
    const cand = [];
    for (let dz = -maxR; dz <= maxR; dz++) {
      for (let dx = -maxR; dx <= maxR; dx++) {
        if (this.isBlocked(cx + dx, cz + dz, team)) continue;
        const px = this.centerX(cx + dx), pz = this.centerZ(cz + dz);
        const d = Math.hypot(px - x, pz - z);
        if (d < bestD) bestD = d;
        cand.push(d, px, pz);
      }
    }
    if (!cand.length) return null;
    let best = null, bestScore = Infinity;
    for (let i = 0; i < cand.length; i += 3) {
      const d = cand[i], px = cand[i + 1], pz = cand[i + 2];
      // 离点击处最近的那些空位才算数（1.5 格以内），其中取离小队近的
      if (d > bestD + 1.5) continue;
      const score = d + Math.hypot(px - fx, pz - fz) * 0.25;
      if (score < bestScore) { bestScore = score; best = { x: px, z: pz }; }
    }
    return best;
  }

  // 在指定范围内随机找一个空地（用于投放事件）
  randomFree(zMin, zMax, xMax = 21) {
    for (let i = 0; i < 60; i++) {
      const x = (Math.random() * 2 - 1) * xMax, z = zMin + Math.random() * (zMax - zMin);
      if (!this.blockedAt(x, z)) return { x, z };
    }
    return { x: 0, z: 0 };
  }

  // 以 (tx,tz) 为终点做 Dijkstra，返回每格指向下一格的方向。
  // ok[i] === 0 表示该格不可走或到不了。贴着障碍的格子代价更高。
  computeFlow(tx, tz, team = -1) {
    const N = this.cols * this.rows;
    const start = this.index(tx, tz);
    const dirsX = new Float32Array(N);
    const dirsZ = new Float32Array(N);
    const ok = new Uint8Array(N);
    if (this.isBlocked(start % this.cols, Math.floor(start / this.cols), team)) return { x: dirsX, z: dirsZ, ok };

    const pen = this.pen;
    // 按整数代价分桶的优先队列（直行 10，斜行 14，再加上绕行代价）
    const dist = new Int32Array(N).fill(-1);
    const buckets = [];
    dist[start] = 0;
    buckets[0] = [start];
    const cols = this.cols, blocked = this.blocked;
    for (let d = 0; d < buckets.length; d++) {
      const b = buckets[d];
      if (!b) continue;
      for (let k = 0; k < b.length; k++) {
        const c = b[k];
        if (dist[c] !== d) continue; // 过期条目
        const cx = c % cols, cz = (c - cx) / cols;
        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dz) continue;
            const nx = cx + dx, nz = cz + dz;
            if (!this.inBounds(nx, nz)) continue;
            const n = nz * cols + nx;
            if (this.isBlocked(nx, nz, team)) continue;
            // 不允许贴角斜穿
            if (dx && dz && (this.isBlocked(cx + dx, cz, team) || this.isBlocked(cx, cz + dz, team))) continue;
            // 翻山每格多花 12：山路 1 格的代价约等于平地 2.2 格。横穿整座山（绕路只多一半）还是绕，
            // 只是从山脚切过去（绕路要远一倍以上）就直接爬
            const nd = d + (dx && dz ? 14 : 10) + (pen ? pen[n] : 0) + (this.rough[n] === 1 ? 12 : 0);
            if (dist[n] < 0 || nd < dist[n]) {
              dist[n] = nd;
              (buckets[nd] || (buckets[nd] = [])).push(n);
            }
          }
        }
      }
    }

    for (let c = 0; c < N; c++) {
      if (dist[c] < 0 || c === start) continue;
      const cx = c % cols, cz = (c - cx) / cols;
      let bestD = dist[c], bx = 0, bz = 0;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dz) continue;
          const nx = cx + dx, nz = cz + dz;
          if (!this.inBounds(nx, nz)) continue;
          const nd2 = dist[nz * cols + nx];
          if (nd2 >= 0 && nd2 < bestD) { bestD = nd2; bx = dx; bz = dz; }
        }
      }
      if (bx || bz) {
        const len = Math.hypot(bx, bz);
        dirsX[c] = bx / len;
        dirsZ[c] = bz / len;
        ok[c] = 1;
      }
    }
    return { x: dirsX, z: dirsZ, ok };
  }

  // 沿流场从起点走到终点，再“拉直”成尽量少的路点（每段路中间都没有障碍）
  extractPath(sx, sz, tx, tz, flow, team = -1) {
    const cols = this.cols;
    const start = this.index(sx, sz), goal = this.index(tx, tz);
    if (!flow || start === goal || !flow.ok[start]) return [{ x: tx, z: tz }];
    const pts = [];
    let c = start, guard = 0;
    while (c !== goal && guard++ < 8000 && flow.ok[c]) {
      const cx = c % cols, cz = (c - cx) / cols;
      const nx = cx + Math.round(flow.x[c]), nz = cz + Math.round(flow.z[c]);
      if (nx === cx && nz === cz) break;
      c = nz * cols + nx;
      pts.push({ x: this.centerX(nx), z: this.centerZ(nz) });
    }
    if (!pts.length) return [{ x: tx, z: tz }];
    pts[pts.length - 1] = { x: tx, z: tz };

    const out = [];
    let fx = sx, fz = sz, i = 0;
    while (i < pts.length) {
      let j = pts.length - 1;
      // 从终点往回找第一个能直接看见的点（两侧留 0.3 的空隙）
      for (; j > i; j--) if (this.lineClear(fx, fz, pts[j].x, pts[j].z, 0.3, team)) break;
      if (j === i && !this.lineClear(fx, fz, pts[j].x, pts[j].z, 0.3, team)) {
        // 城门洞、院子里的夹道这种窄地方：留不出空隙，就允许贴着走
        for (j = pts.length - 1; j > i; j--) if (this.lineClear(fx, fz, pts[j].x, pts[j].z, 0, team)) break;
        if (j === i && !this.lineClear(fx, fz, pts[j].x, pts[j].z, 0, team)) break;
      }
      out.push(pts[j]);
      fx = pts[j].x;
      fz = pts[j].z;
      i = j + 1;
    }
    if (!out.length) out.push({ x: tx, z: tz });
    return out;
  }
}
