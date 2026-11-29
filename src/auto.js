// 自动指挥：手机上圈选、点兵很费劲，所以可以把部队交给它管——你只管出什么兵、出在哪，再用三个按钮定大方向。
//   占城：部队自己分头去占还没到手的墨水瓶，都占完了就守在最靠前的那个瓶子旁边
//   进攻：全军直奔敌方城堡
//   回防：全军回到自己城堡门口
//   集结：没选中任何兵的时候点一下地图，全军去那里（点敌方城堡 = 进攻，点自己的城堡 = 回防）
//   手动：不管，和以前一样自己选、自己点
// 手动给某支部队下了命令，它就归你管，直到你再按一次上面的按钮（那时全军重新听自动指挥）。
import { TEAM } from './config.js';

export const AUTO_MODES = { capture: '占城', attack: '进攻', defend: '回防', rally: '集结', manual: '手动' };

export class AutoPilot {
  constructor(app) {
    this.app = app;
    this.mode = 'manual';
    this.t = 0;
  }

  setMode(mode) {
    this.mode = AUTO_MODES[mode] ? mode : 'manual';
    this.t = 0;
    // 换方针：全军（包括之前手动接管的）重新听指挥
    for (const s of this.app.game.squads) if (s.team === TEAM.PLAYER) { s.auto = this.mode !== 'manual'; s.autoKey = null; }
  }

  // 点地图插一面集结旗：听指挥的部队都去那里，之后新出的兵也去
  rallyTo(x, z) {
    this.setMode('rally');
    this.rally = { x, z, n: (this.rally ? this.rally.n : 0) + 1 };
  }

  // 玩家亲手下了命令的部队：不再替它做主
  release(squads) { for (const s of squads) { s.auto = false; s.autoKey = null; } }

  update(dt) {
    if (this.mode === 'manual') return;
    this.t -= dt;
    if (this.t > 0) return;
    this.t = 0.8;
    const g = this.app.game, world = g.world, base = world.bases[TEAM.PLAYER], foe = world.bases[TEAM.ENEMY];
    if (g.state !== 'playing') return;
    const list = [];
    for (const s of g.squads) {
      if (s.team !== TEAM.PLAYER || !s.units.length || g.squadT(s).building) continue;
      if (s.auto === undefined) { s.auto = true; s.autoKey = null; } // 刚出来的兵
      if (s.auto) list.push(s);
    }
    if (!list.length) return;
    const fwd = base.z > foe.z ? -1 : 1; // 朝敌人那边是 z 的哪个方向
    const go = (s, key, x, z) => { if (s.autoKey === key) return; s.autoKey = key; g.orderMove([s], x, z, true); };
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
    const need = world.pots.filter(p => p.owner !== TEAM.PLAYER);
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
