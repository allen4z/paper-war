// 闯关：一关一个 Boss。Boss 一开局就站在红色城堡门口，boss.at 秒时出击、直奔你的城堡；
// 击败 Boss（或者照常拆掉红色城堡）就过关。
//
// 加一关 / 换一个 Boss：在 STAGES 里加一行就行。
//   map / diff / tier / deck   这一关的地图、敌军难度、敌军军衔加成、敌军卡组（theme 不写就跟着难度走）
//   boss.look   专属造型（bossart.js 的 BOSS_LOOKS 里画）
//   boss.type   借哪个兵种的基础数值和打法（克制关系也跟着它走：坦克底子的 Boss 怕弓手，天上飞的要带对空）
//   boss.hp / dmg / big        生命、攻击倍数、个头倍数（造型本来就画得大，一般不用写 big）
//   boss.stats  直接改写数值表里的字段（speed、range、splash…）
// 招式（都可以不写，也可以叠着用）。进攻招式身边有敌人就放，出击之前有人来打它也一样：
//   blast   { every, n, r, dmg, delay, range, name, slow }   远程轰炸：挑 n 个敌人脚下画红圈，delay 秒后炸；slow = 落点留一滩胶，粘几秒
//   volley  { every, n, dmg, range, name }                   连射：朝最近的敌人接连射出 n 发
//   leap    { every, range, r, dmg, stun, name }             飞扑：跳到射程里最远的敌人头上（专找后排），落地震一片
//   stomp   { every, r, dmg, stun }      跺脚：震伤并震晕身边的地面部队
//   summon  { every, type, n, life }     召唤一队限时的护卫
//   shield  { every, amount, dur }       给自己套护盾
//   enrage  { below, speed, haste }      生命低于 below（比例）时狂暴一次：移速 ×speed、攻击间隔 ÷haste
import { TEAM } from './config.js';

export const STAGES = [
  {
    name: '墨水瓶大王', map: 'classic', diff: 'easy', tier: 0,
    deck: ['sword', 'archer', 'guard', 'scout', 'tower', 'glue'],
    boss: {
      name: '墨水瓶大王', look: 'boss_inkpot', type: 'giant', hp: 2200, dmg: 0.8, at: 70,
      tip: '只砸城堡和建筑，不还手；人多围上去就行。会往人堆里甩墨水炮弹（红圈亮了快散开，落点还粘脚），贴身了就跺脚震晕',
      stomp: { every: 9, r: 3.2, dmg: 22, stun: 1.2 },
      blast: { every: 8, n: 3, r: 1.8, dmg: 26, delay: 1.1, range: 11, name: '墨水炮弹', slow: 4 },
    },
  },
  {
    name: '卷笔刀战车', map: 'plain', diff: 'easy', tier: 3,
    deck: ['sword', 'archer', 'cavalry', 'tank', 'medic', 'eraser'],
    boss: {
      name: '卷笔刀战车', look: 'boss_sharpener', type: 'tank', hp: 1800, dmg: 1.0, at: 80,
      tip: '炮弹溅一大片，还会一口气连射五支铅笔；弓手克它。身边一直有纸兵护卫',
      stats: { splash: 2.0 },
      summon: { every: 18, type: 'sword', n: 3, life: 30 },
      volley: { every: 8, n: 5, dmg: 16, range: 10, name: '铅笔连射' },
    },
  },
  {
    name: '千纸鹤王', map: 'river', diff: 'normal', tier: 0,
    deck: ['sword', 'archer', 'plane', 'balloon', 'mage', 'tower'],
    boss: {
      name: '千纸鹤王', look: 'boss_crane', type: 'balloon', big: 1.3, hp: 1300, dmg: 0.7, at: 90,
      tip: '天上飞的：只有弓手、法师、图钉塔、纸飞机、箭塔和英雄打得到。一路往下扔墨水弹（红圈亮了快散开），会放出纸飞机护航',
      stats: { speed: 1.7 },
      summon: { every: 16, type: 'plane', n: 2, life: 35 },
      shield: { every: 20, amount: 200, dur: 6 },
      blast: { every: 7, n: 4, r: 1.5, dmg: 24, delay: 1.0, range: 9, name: '墨水轰炸' },
    },
  },
  {
    name: '剪刀将军', map: 'zigzag', diff: 'normal', tier: 3,
    deck: ['sword', 'cavalry', 'bomber', 'scout', 'archer', 'glue'],
    boss: {
      name: '剪刀将军', look: 'boss_scissors', type: 'cavalry', hp: 2400, dmg: 1.4, at: 80,
      tip: '跑得飞快，冲过来的第一剪极疼；剑士和盾兵克它。会飞扑到后排头上，残血时狂暴',
      stats: { speed: 4.6 },
      stomp: { every: 12, r: 2.6, dmg: 30, stun: 0.8 },
      enrage: { below: 0.4, speed: 1.3, haste: 1.7 },
      leap: { every: 10, range: 10, r: 2.4, dmg: 34, stun: 0.8, name: '飞身一剪' },
    },
  },
  {
    name: '图钉王', map: 'plain', diff: 'normal', tier: 2,
    deck: ['sword', 'archer', 'guard', 'catapult', 'tower', 'eraser'],
    boss: {
      name: '图钉王', look: 'boss_tack', type: 'archer', hp: 1700, dmg: 1.6, at: 95,
      tip: '射程远，一口气甩出六颗图钉；骑兵和盾兵贴上去最好使。走到哪把图钉塔插到哪，残血狂暴',
      stats: { speed: 2.3, range: 8, acquire: 9 },
      volley: { every: 8, n: 6, dmg: 12, range: 10, name: '图钉雨' },
      summon: { every: 30, type: 'tower', n: 1, life: 0 },
      shield: { every: 20, amount: 200, dur: 6 },
      enrage: { below: 0.35, speed: 1.2, haste: 1.6 },
    },
  },
  {
    name: '胶水瓶怪', map: 'zigzag', diff: 'normal', tier: 2,
    deck: ['sword', 'archer', 'tank', 'mage', 'tower', 'glue'],
    boss: {
      name: '胶水瓶怪', look: 'boss_glue', type: 'tank', hp: 2000, dmg: 0.9, at: 95,
      tip: '到处甩胶：落点粘脚粘很久，别让兵扎堆；弓手克它。会召爆竹兵，贴身了跺脚粘住你',
      stats: { splash: 2.0, speed: 2.1 },
      blast: { every: 8, n: 3, r: 2.0, dmg: 20, delay: 1.0, range: 11, name: '甩胶', slow: 5 },
      stomp: { every: 10, r: 3.0, dmg: 20, stun: 1.6 },
      summon: { every: 20, type: 'bomber', n: 2, life: 25 },
    },
  },
  {
    name: '橡皮巨人', map: 'plain', diff: 'normal', tier: 1,
    deck: ['sword', 'guard', 'archer', 'medic', 'hut', 'eraser'],
    boss: {
      name: '橡皮巨人', look: 'boss_eraser', type: 'guard', hp: 1800, dmg: 1.6, at: 90,
      tip: '皮厚，弓箭和箭塔打它只有一半伤害；坦克和法师克它。会往人堆里砸橡皮块，贴身了跺脚，还会给自己套护盾',
      stats: { speed: 2.4 },
      stomp: { every: 8, r: 3.0, dmg: 28, stun: 1.0 },
      blast: { every: 12, n: 3, r: 1.9, dmg: 24, delay: 1.2, range: 10, name: '橡皮块' },
      shield: { every: 20, amount: 200, dur: 6 },
    },
  },
  {
    name: '圆规蜘蛛', map: 'river', diff: 'normal', tier: 3,
    deck: ['sword', 'scout', 'cavalry', 'plane', 'bomber', 'glue'],
    boss: {
      name: '圆规蜘蛛', look: 'boss_compass', type: 'sword', hp: 2300, dmg: 3.2, at: 85,
      tip: '跳来跳去专扎后排，隔一阵甩一把钢针；骑兵之外的近战围住它，坦克和盾兵克它',
      stats: { speed: 4.4, atkInterval: 0.7, range: 1.6 },
      leap: { every: 9, range: 11, r: 2.2, dmg: 24, stun: 0.6, name: '针尖一跃' },
      volley: { every: 8, n: 4, dmg: 14, range: 8, name: '钢针' },
      enrage: { below: 0.4, speed: 1.25, haste: 1.5 },
    },
  },
  {
    name: '钢笔魔王', map: 'classic', diff: 'normal', tier: 1, theme: 'hard',
    deck: ['sword', 'archer', 'mage', 'tank', 'giant', 'eraser'],
    boss: {
      name: '钢笔魔王', look: 'boss_pen', type: 'mage', hp: 1500, dmg: 0.7, at: 100,
      tip: '墨水弹一炸一大片；骑兵和坦克克它。会砸墨水陨石（红圈亮了快散开）、甩笔尖飞刺，套护盾、召盾兵，残血狂暴',
      stats: { splash: 1.9, speed: 2.2 },
      summon: { every: 20, type: 'guard', n: 2, life: 15 },
      shield: { every: 20, amount: 200, dur: 6 },
      enrage: { below: 0.35, speed: 1.2, haste: 1.6 },
      blast: { every: 12, n: 3, r: 1.7, dmg: 20, delay: 1.2, range: 12, name: '墨水陨石' },
      volley: { every: 8, n: 3, dmg: 14, range: 9, name: '笔尖飞刺' },
    },
  },
  {
    name: '纸龙', map: 'classic', diff: 'normal', tier: 2, theme: 'hard',
    deck: ['sword', 'archer', 'mage', 'plane', 'balloon', 'giant'],
    boss: {
      name: '纸龙', look: 'boss_dragon', type: 'plane', hp: 1700, dmg: 2.0, at: 100,
      tip: '最后一关。天上飞的：只有弓手、法师、图钉塔、纸飞机、箭塔和英雄打得到。喷墨轰炸、甩鳞片，放纸飞机护航，残血狂暴',
      stats: { speed: 3.0, range: 2.2 },
      blast: { every: 10, n: 3, r: 1.7, dmg: 24, delay: 1.1, range: 12, name: '龙息' },
      volley: { every: 8, n: 4, dmg: 14, range: 9, name: '纸鳞' },
      summon: { every: 20, type: 'plane', n: 2, life: 30 },
      shield: { every: 22, amount: 250, dur: 6 },
      enrage: { below: 0.35, speed: 1.25, haste: 1.6 },
    },
  },
];

export class BossFight {
  constructor(game, stage) {
    this.g = game;
    this.B = stage.boss;
    this.unit = null;
    this.cd = {};
    this.later = []; // 过一会儿才生效的事（红圈之后的爆炸、连射的下一发）：{ t, fn }
    this.raged = false;
    this.marched = false;
    this.done = false;
  }

  get hpFrac() { return this.unit ? Math.max(0, this.unit.hp) / this.unit.maxHp : 1; }
  get eta() { return this.marched ? 0 : Math.max(0, Math.ceil(this.B.at - this.g.time)); } // 还有几秒出击

  // 从红色城堡门口走出来，直奔蓝色城堡。敌军指挥官不管它（squad.noAi）
  march(s) {
    s.noAi = true;
    this.g.orderAttack([s], this.g.world.bases[TEAM.PLAYER]);
  }

  spawn() {
    const g = this.g, B = this.B, eb = g.world.bases[TEAM.ENEMY];
    const s = g.summon(TEAM.ENEMY, B.type, 1, eb.x, eb.z + 4.5);
    if (!s) return;
    const u = this.unit = s.units[0];
    s.noAi = true;
    s.auto = true; // 天上飞的攻城兵平时会自己飘去找城堡；标成「听指挥」它才肯在门口等到出击
    u.T = { ...u.T, radius: 1.1, dmg: u.T.dmg * (B.dmg || 1), ...(B.stats || {}) };
    u.radius = u.T.radius;
    u.acquire = u.T.acquire;
    u.maxHp = u.hp = B.hp;
    // 换上专属造型（兵种的木偶还回池子里）
    if (B.look) { g.pool.release(u.vis); u.vis = g.pool.acquire(B.look, u.team); u.vis.reset(u.x, u.z); u.vis.spawn(0); }
    u.vis.big = B.big || 1;
    for (const k of ['stomp', 'summon', 'shield', 'blast', 'volley', 'leap']) if (B[k]) this.cd[k] = B[k].every * 0.6;
  }

  ready(k, dt) {
    if (!this.B[k] || (this.cd[k] -= dt) > 0) return false;
    this.cd[k] = this.B[k].every;
    return true;
  }

  update(dt) {
    const g = this.g, B = this.B;
    if (this.done || g.state !== 'playing') return;
    if (!this.unit) { this.spawn(); if (!this.unit) return; }
    const u = this.unit;
    if (!u.alive) {
      this.done = true;
      g.emit('toast', { text: `Boss「${B.name}」被打倒了！`, kind: 'me' });
      g.endGame(TEAM.PLAYER);
      return;
    }
    u.stun = Math.min(u.stun, 0.4); // Boss 不吃长时间的眩晕，不然一瓶胶水就能粘到死
    if (!this.marched && g.time >= B.at) {
      this.marched = true;
      u.squad.auto = false;
      this.march(u.squad);
      g.fx.ring(u.x, u.z, 3, '#ee574c', 0.8);
      g.fx.shake(0.25);
      g.emit('alert', { text: `Boss「${B.name}」出击了！${B.tip}` });
    }
    for (let i = this.later.length - 1; i >= 0; i--) if ((this.later[i].t -= dt) <= 0) this.later.splice(i, 1)[0].fn();
    const src = { type: 'boss', team: u.team }, RED = '#ee574c';
    // 打得着的敌人，由近到远
    const foes = range => g.units.filter(o => o.alive && o.team !== u.team && !g.garrisoned(o) && !g.sneaking(o) && Math.hypot(o.x - u.x, o.z - u.z) < range)
      .sort((a, b) => Math.hypot(a.x - u.x, a.z - u.z) - Math.hypot(b.x - u.x, b.z - u.z));
    const shout = S => { g.fx.label(S.name + '！', u.x, 3.6, u.z, '#b1342c'); g.sound.play('alert', 0.5); };
    // 范围伤害：(x, z) 周围 r 以内的敌人
    const splash = (x, z, r, dmg, stun = 0, air = true) => {
      for (const o of g.units) {
        if (!o.alive || o.team === u.team || (!air && o.T.fly) || g.garrisoned(o) || !g.inRadius(o, x, z, r)) continue;
        g.hit(src, o, dmg, u.alive ? u : null);
        if (stun && o.alive && !o.T.building) o.stun = Math.max(o.stun, stun);
      }
    };
    if (this.ready('stomp', dt)) {
      const S = B.stomp;
      if (foes(S.r + 0.5).some(o => !o.T.fly)) {
        splash(u.x, u.z, S.r, S.dmg, S.stun, false);
        g.fx.ring(u.x, u.z, S.r, RED, 0.5); g.fx.shake(0.18); g.sound.play('staple', 0.8);
      } else this.cd.stomp = 1; // 身边没人：留着，等有人贴上来再跺
    }
    if (this.ready('blast', dt)) {
      const S = B.blast, near = foes(S.range);
      if (near.length) {
        shout(S);
        // 挑 n 个落点：打乱了挑，离已有落点太近的跳过（不然全砸在同一队头上）
        const spots = [];
        for (const o of near.slice().sort(() => Math.random() - 0.5)) {
          if (spots.length < S.n && !spots.some(q => Math.hypot(q.x - o.x, q.z - o.z) < S.r)) spots.push({ x: o.x, z: o.z });
        }
        spots.forEach((q, i) => {
          const t = S.delay + i * 0.18;
          g.fx.area(q.x, q.z, S.r, RED, t);
          g.fx.ring(q.x, q.z, S.r, RED, t);
          this.later.push({ t, fn: () => {
            g.fx.boom(q.x, q.z, u.team); g.fx.shake(0.12); g.sound.play('boom', 0.6);
            splash(q.x, q.z, S.r, S.dmg);
            if (S.slow) { g.zones.push({ kind: 'glue', x: q.x, z: q.z, r: S.r, t: 0, dur: S.slow, team: u.team }); g.fx.area(q.x, q.z, S.r, '#22304f', S.slow, 'splat'); }
          } });
        });
      } else this.cd.blast = 1;
    }
    if (this.ready('volley', dt)) {
      const S = B.volley, near = foes(S.range);
      if (near.length) {
        shout(S);
        for (let i = 0; i < S.n; i++) {
          const tg = near[i % near.length];
          this.later.push({ t: i * 0.14, fn: () => { if (u.alive && g.isAlive(tg)) g.fireArrow(u, tg, S.dmg, 'boss'); } });
        }
      } else this.cd.volley = 1;
    }
    if (this.ready('leap', dt)) {
      const S = B.leap, near = foes(S.range).filter(o => !o.T.fly), tg = near[near.length - 1];
      const p = tg && Math.hypot(tg.x - u.x, tg.z - u.z) > 3 && g.nav.nearestFree(tg.x, tg.z, 3, undefined, undefined, u.team);
      if (p) {
        shout(S);
        g.fx.area(p.x, p.z, S.r, RED, 0.7);
        g.fx.ring(p.x, p.z, S.r, RED, 0.7);
        this.later.push({ t: 0.7, fn: () => {
          if (!u.alive) return;
          g.fx.ring(u.x, u.z, 1.6, RED, 0.4);
          u.x = p.x; u.z = p.z; u.target = null; u.slotValid = false;
          g.fx.boom(p.x, p.z, u.team); g.fx.shake(0.2); g.sound.play('staple', 0.8);
          splash(p.x, p.z, S.r, S.dmg, S.stun, false);
        } });
      } else this.cd.leap = 1;
    }
    if (this.marched && this.ready('summon', dt)) {
      const S = B.summon, s = g.summon(u.team, S.type, S.n, u.x, u.z + 1.5, 1, S.life);
      if (s) { this.march(s); g.fx.label('护卫！', u.x, 3.2, u.z, '#b1342c'); }
    }
    if (this.marched && this.ready('shield', dt)) g.giveShield(u, B.shield.amount, B.shield.dur);
    if (B.enrage && !this.raged && this.hpFrac < B.enrage.below) {
      this.raged = true;
      u.T = { ...u.T, speed: u.T.speed * B.enrage.speed, atkInterval: u.T.atkInterval / B.enrage.haste };
      g.fx.ring(u.x, u.z, 3.4, '#ee574c', 0.8);
      g.fx.label('狂暴！', u.x, 3.4, u.z, '#b1342c');
      g.emit('alert', { text: `「${B.name}」狂暴了：跑得更快、打得更快！` });
    }
  }
}
