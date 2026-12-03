// 自动指挥。默认是「分路」（lane）：兵放下去就自己打，你只管出什么兵、出在哪一路、什么时候出。
//   分路：放在城堡左 / 中 / 右，就走左 / 中 / 右路；放在自己的墨水瓶旁边，就走那个瓶子所在的路。
//         沿路先占还没到手的墨水瓶；这一路的瓶子都到手了，就守在最前面的瓶子旁边等冲锋号；冲锋号每 45 秒响一次，一响，守着的兵一起冲向敌方城堡，冲出去的打到底。
//         放在城堡后面（背对战场的那一侧）= 防守：守在原地不走。
// 设置里打开「手动指挥」之后才有下面这些（和以前一样）：
//   占城：部队自己分头去占还没到手的墨水瓶，都占完了就守在最靠前的那个瓶子旁边
//   进攻：全军直奔敌方城堡
//   回防：全军回到自己城堡门口
//   集结：没选中任何兵的时候点一下地图，全军去那里（点敌方城堡 = 进攻，点自己的城堡 = 回防）
//   手动：不管，和以前一样自己选、自己点
// 手动给某支部队下了命令，它就归你管，直到你再按一次上面的按钮（那时全军重新听自动指挥）。
import { TEAM, WORLD } from './config.js';

// 冲锋号：每隔这么多秒响一次，守着瓶子的兵一起冲向敌方城堡
export const HORN = +(globalThis.process && process.env.HORN || 45);

export const AUTO_MODES = { lane: '分路', capture: '占城', attack: '进攻', defend: '回防', rally: '集结', manual: '手动' };

export class AutoPilot {
  // team：替哪一方指挥。联机时房主这边要开两个：一个管自己，一个替对面的真人管（对面只出牌）
  constructor(app, team = TEAM.PLAYER) {
    this.app = app;
    this.team = team;
    this.mode = 'manual';
    this.t = 0;
  }

  setMode(mode) {
    this.mode = AUTO_MODES[mode] ? mode : 'manual';
    this.t = 0;
    this.status = null;
    this.hornN = 0;
    // 换方针：全军（包括之前手动接管的）重新听指挥
    for (const s of this.app.game.squads) if (s.team === this.team) { s.auto = this.mode !== 'manual'; s.autoKey = null; }
  }

  // 点地图插一面集结旗：听指挥的部队都去那里，之后新出的兵也去
  rallyTo(x, z) {
    this.setMode('rally');
    this.rally = { x, z, n: (this.rally ? this.rally.n : 0) + 1 };
  }

  // 有墨水瓶的那几条路（map.lanes 的下标，按 x 从小到大）。没有瓶子的路不算一路：
  // 比如墨水河只有左右两边有瓶子，放在城堡正面的兵就按左右对半分
  laneIdx() {
    const world = this.app.game.world, lanes = world.map.lanes;
    const near = x => { let b = 0; lanes.forEach((v, i) => { if (Math.abs(v - x) < Math.abs(lanes[b] - x)) b = i; }); return b; };
    const has = new Set(world.pots.map(p => near(p.x)));
    const all = lanes.map((v, i) => i).filter(i => has.has(i) || !has.size);
    return all.sort((a, b) => lanes[a] - lanes[b]);
  }

  // 这个位置算哪一路（map.lanes 的下标）：城堡周围的部署圈按有瓶子的路平分；别处就看离哪条路近
  laneAt(x, z) {
    const g = this.app.game, lanes = g.world.map.lanes, base = g.world.bases[this.team], idx = this.laneIdx();
    if (Math.hypot(x - base.x, z - base.z) <= WORLD.deployRadius + 0.5) {
      const rel = (x - base.x) / WORLD.deployRadius; // -1 ～ 1
      // 三条路：左中右各占三分之一；两条路：对半分
      const cut = idx.length === 3 ? (rel < -0.33 ? 0 : rel > 0.33 ? 2 : 1) : Math.min(idx.length - 1, Math.max(0, Math.floor((rel + 1) / 2 * idx.length)));
      return idx[cut];
    }
    let best = idx[0];
    for (const i of idx) if (Math.abs(lanes[i] - x) < Math.abs(lanes[best] - x)) best = i;
    return best;
  }

  // 从自己的城堡看过去：蓝方 x 小的在左边，红方（联机里对面那个人，镜头转了 180°）反过来
  laneName(v, lo, hi) {
    if (lo === hi || (v !== lo && v !== hi)) return '中路';
    return (v === lo) === (this.team === 0) ? '左路' : '右路';
  }

  // 放在城堡后面（背对战场的那一侧）= 防守
  holdAt(x, z) {
    const g = this.app.game, base = g.world.bases[this.team], foe = g.world.bases[(1 - this.team)];
    return Math.hypot(x - base.x, z - base.z) <= WORLD.deployRadius + 0.5 && (z - base.z) * Math.sign(base.z - foe.z) > 0.8;
  }

  // 刚放下的一队兵：定下它走哪一路 / 是不是防守。返回给界面显示的字
  placed(s, x, z) {
    if (this.mode !== 'lane' || s.auto !== undefined) return '';
    s.auto = true; s.autoKey = null;
    s.hold = this.holdAt(x, z) && !this.app.game.squadT(s).siege; // 攻城兵（巨人、气球、投石车）打不了兵，放在后面也按最近的一路出征
    s.homeX = x; s.homeZ = z;
    s.lane = this.laneAt(x, z);
    this.t = 0;
    if (s.hold) return '防守';
    const lanes = this.app.game.world.map.lanes, used = this.laneIdx().map(i => lanes[i]), v = lanes[s.lane], lo = Math.min(...used), hi = Math.max(...used);
    return this.laneName(v, lo, hi);
  }

  updateLanes(list, go, fwd) {
    const g = this.app.game, world = g.world, lanes = world.map.lanes, foe = world.bases[(1 - this.team)], base = world.bases[this.team];
    const laneOfPot = p => { let b = 0; lanes.forEach((v, i) => { if (Math.abs(v - p.x) < Math.abs(lanes[b] - p.x)) b = i; }); return b; };
    // 每一路现在在干什么：界面顶上那条「左路 / 中路 / 右路」状态条照着它画（按从左到右排）
    const used = this.laneIdx(), lo = Math.min(...used.map(i => lanes[i])), hi = Math.max(...used.map(i => lanes[i]));
    // 没有瓶子的路不画在状态条上（skip）
    const status = lanes.map((v, i) => ({ x: this.team === 0 ? v : -v, name: this.laneName(v, lo, hi), text: '没有兵', kind: '', skip: !used.includes(i) }));
    this.status = status.filter(l => !l.skip);
    // 冲锋号：按对局时间算，双方同一时刻响（联机时两边一起冲，在中间撞上）
    const hn = Math.floor(g.time / HORN), horn = hn > (this.hornN || 0);
    this.hornN = hn;
    this.hornIn = HORN - (g.time % HORN);
    // 墨水快递：离得最近、又没在打城堡的一队顺路去捡（太远就算了）
    const busy = new Set();
    for (const e of g.events.list) {
      if (e.kind !== 'crate') continue;
      let best = null, bd = 20;
      for (const s of list) {
        if (s.hold || busy.has(s) || s.autoKey === 'atk' || g.squadT(s).speed < 2.5) continue;
        const c = s.centroid(), d = Math.hypot(c.x - e.x, c.z - e.z);
        if (d < bd) { bd = d; best = s; }
      }
      if (best) { busy.add(best); go(best, 'crate', e.x, e.z); }
    }
    // 防守的兵：平时站在城堡后面；敌人打到家门口（离城堡 11 格以内）就迎上去，打完回原位
    let threat = null, td = 11;
    for (const u of g.units) {
      if (!u.alive || u.team === this.team || g.sneaking(u)) continue;
      const d = Math.hypot(u.x - base.x, u.z - base.z);
      if (d < td) { td = d; threat = u; }
    }
    for (const s of list) {
      if (!s.hold) continue;
      if (threat) go(s, 'def' + Math.round(threat.x / 3) + ',' + Math.round(threat.z / 3), threat.x, threat.z);
      else go(s, 'home', s.homeX, s.homeZ);
    }
    for (let li = 0; li < lanes.length; li++) {
      const mine = list.filter(s => !s.hold && s.lane === li && !busy.has(s));
      if (!mine.length) continue;
      // 这一路的瓶子，从离家近的排到离家远的
      const pots = world.pots.filter(p => laneOfPot(p) === li).sort((a, b) => Math.hypot(a.x - base.x, a.z - base.z) - Math.hypot(b.x - base.x, b.z - base.z));
      const need = pots.find(p => p.owner !== this.team);
      // 第一步：这一路还有没到手的瓶子，就去占
      if (need) {
        status[li].text = '去占墨水瓶'; status[li].kind = 'go';
        // 气球占不了瓶子，也打不了兵：号一响就自己出发，别一直飘在瓶子上空
        const air = mine.filter(q => g.squadT(q).siege && g.squadT(q).fly);
        if (foe.alive && horn) for (const q of air) if (q.autoKey !== 'atk') { q.autoKey = 'atk'; g.orderAttack([q], foe); }
        for (const q of air) if (q.autoKey === 'atk' && q.focus !== foe && foe.alive) g.orderAttack([q], foe);
        mine.filter(q => q.autoKey !== 'atk' || !air.includes(q)).forEach((s, i) => go(s, 'pot' + need.index, need.x + [0, -1, 1][i % 3] * 1.6, need.z - fwd * (1.6 + Math.floor(i / 3) * 1.4)));
        continue;
      }
      // 第二步：瓶子都到手了，守在最前面的瓶子旁边等冲锋号；号一响，守着的兵一起冲向敌方城堡，冲出去的打到底
      const front = pots[pots.length - 1];
      const fx = front ? front.x : lanes[li], fz = front ? front.z - fwd * 2.0 : -fwd * world.map.stageZ;
      const waiting = mine.filter(q => q.autoKey !== 'atk');
      if (foe.alive && horn && waiting.length) {
        if (this.app.fx && this.team === 0) this.app.fx.label('冲锋号响了，冲！', fx, 3.2, fz, '#c0392b');
        for (const q of waiting) { q.autoKey = 'atk'; g.orderAttack([q], foe); }
        status[li].text = '冲向城堡！'; status[li].kind = 'atk';
        continue;
      }
      for (const q of mine) if (q.autoKey === 'atk' && q.focus !== foe && foe.alive) g.orderAttack([q], foe); // 半路追别人去了的，打完接着去打城堡
      status[li].text = waiting.length ? `${waiting.length} 队守瓶子，等冲锋号` : '冲向城堡！';
      status[li].kind = waiting.length ? 'wait' : 'atk';
      waiting.forEach((s, i) => go(s, 'wait' + li, fx + [0, -1, 1][i % 3] * 2.2, fz - fwd * Math.floor(i / 3) * 1.6));
    }
  }

  // 玩家亲手下了命令的部队：不再替它做主
  release(squads) { for (const s of squads) { s.auto = false; s.autoKey = null; } }

  update(dt) {
    if (this.mode === 'manual') return;
    this.t -= dt;
    if (this.t > 0) return;
    this.t = 0.8;
    const g = this.app.game, world = g.world, base = world.bases[this.team], foe = world.bases[(1 - this.team)];
    if (g.state !== 'playing') return;
    const list = [];
    for (const s of g.squads) {
      if (s.team !== this.team || !s.units.length || g.squadT(s).building) continue;
      if (s.auto === undefined) { // 刚出来的兵（折纸屋走出来的纸剑士、英雄复活……）：按它现在站的地方分路
        const c = s.centroid();
        s.auto = true; s.autoKey = null; s.lane = this.laneAt(c.x, c.z); s.hold = false;
      }
      if (s.auto) list.push(s);
    }
    if (!list.length && this.mode !== 'lane') return;
    const fwd = base.z > foe.z ? -1 : 1; // 朝敌人那边是 z 的哪个方向
    // 同一个去处不重复下令；但要是它追敌人追远了、打完架站在半路发呆（没有目标、离该去的地方挺远），就再叫它回来
    const go = (s, key, x, z) => {
      if (s.autoKey === key) {
        const c = s.centroid();
        if (s.focus || !s.settled || Math.hypot(c.x - s.autoX, c.z - s.autoZ) < 3.5) return;
      }
      s.autoKey = key;
      g.orderMove([s], x, z, true);
      s.autoX = s.dest.x; s.autoZ = s.dest.z;
    };
    if (this.mode === 'lane') { this.updateLanes(list, go, fwd); return; }
    this.status = null;
    if (this.mode === 'attack') {
      for (const s of list) if (s.autoKey !== 'atk' && foe.alive) { s.autoKey = 'atk'; g.orderAttack([s], foe); s.auto = true; }
      return;
    }
    if (this.mode === 'rally' && this.rally) {
      const r = this.rally;
      list.forEach((s, i) => go(s, 'r' + r.n, r.x + ((i % 4) - 1.5) * 2.4, r.z - fwd * Math.floor(i / 4) * 2));
      return;
    }
    if (this.mode === 'defend') {
      list.forEach((s, i) => go(s, 'home', base.x + ((i % 5) - 2) * 2.6, base.z + fwd * (6 + Math.floor(i / 5) * 1.8)));
      return;
    }
    // 占城：还没到手的瓶子，每支部队挑一个又近、去的人又少的
    const need = world.pots.filter(p => p.owner !== this.team);
    if (!need.length) {
      // 都占完了：守在离敌人最近的那个瓶子旁边（靠自己这一侧）
      const front = world.pots.slice().sort((a, b) => Math.hypot(a.x - foe.x, a.z - foe.z) - Math.hypot(b.x - foe.x, b.z - foe.z))[0];
      list.forEach((s, i) => go(s, 'hold', (front ? front.x : base.x) + ((i % 5) - 2) * 2.2, (front ? front.z : base.z) - fwd * (2.5 + Math.floor(i / 5) * 1.6)));
      return;
    }
    const count = new Map();
    for (const s of list) {
      const T = g.squadT(s), c = s.centroid();
      // 天上飞的占不了瓶子：跟着大部队去离家最近的那个目标掩护
      let best = need[0], bs = Infinity;
      for (const p of need) {
        const sc = Math.hypot(p.x - c.x, p.z - c.z) + 7 * (count.get(p) || 0) + (T.fly ? 0 : 0);
        if (sc < bs) { bs = sc; best = p; }
      }
      if (!T.fly) count.set(best, (count.get(best) || 0) + 1);
      go(s, 'pot' + best.index, best.x + (Math.random() - 0.5) * 2, best.z - fwd * 1.6);
    }
  }
}
