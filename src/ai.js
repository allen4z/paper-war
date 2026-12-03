// 敌方指挥官：生产 → 占点 → 集结 → 进攻，老家被摸就回防。
// 参数由「难度 + 玩家军衔」决定：军衔越高，敌军决策越快、进攻越勤越早、越会出克制你的兵，还会买科技、带英雄。
// 墨水规则和玩家完全一样（收入、墨水瓶、英雄和科技的价钱），敌军不拿任何经济补贴。
import { UNITS, UNIT_TYPES, TEAM, TECHS, SKILLS, HEROES, WORLD, ECON } from './config.js';

// 敌方出得最多的兵种 → 我该出什么克制它
const COUNTER_PICK = { sword: 'tank', archer: 'guard', cavalry: 'guard', tank: 'archer', guard: 'tank', catapult: 'cavalry', medic: 'cavalry', mage: 'cavalry', bomber: 'tank', plane: 'archer', balloon: 'archer', tower: 'catapult', hut: 'catapult', giant: 'sword', scout: 'sword' };
// 第二选择：卡组里没带第一选择时用
const COUNTER_ALT = { sword: 'mage', archer: 'cavalry', cavalry: 'sword', tank: 'plane', guard: 'mage', catapult: 'plane', plane: 'mage', balloon: 'tower', bomber: 'mage', mage: 'sword', tower: 'tank', hut: 'tank' };
// 平时的出兵比例
const BASE_WEIGHT = { sword: 0.32, archer: 0.24, cavalry: 0.11, tank: 0.17, guard: 0.09, catapult: 0.03, medic: 0.04, mage: 0.12, bomber: 0.08, plane: 0.1, balloon: 0.04, tower: 0.05, hut: 0.05, scout: 0.06, giant: 0.05 };

export class Commander {
  // team：指挥哪一方（平时是红方；数值模拟时两边各一个指挥官对打）
  constructor(game, params, team = TEAM.ENEMY) {
    this.game = game;
    this.base = params; // 开局时的打法参数
    this.d = { ...params }; // 实际使用的：对局拖久了会逐步变得更凶（见 escalate）
    this.team = team;
    this.think = 4.5; // 开局先让玩家喘口气
    this.attackTimer = params.attackInterval * 0.6;
    this.launchCd = 0;
    this.lane = 1;
    this.firstWave = true;
    this.wave = null;
    this.skillT = 1; // 英雄技能单独计时，不吃开局那 4.5 秒的思考延迟
  }

  get side() { return this.game.side[this.team]; }
  // 朝敌人那边是 z 的哪个方向（红方在上，往下打是 +1）
  get fwd() { return this.game.world.bases[this.team].z < 0 ? 1 : -1; }
  // 自己这半边、离中线 k 格的那条线
  ownZ(k) { return -this.fwd * k; }

  // 敌方英雄和玩家遵守一样的规则：第一次要花自己的墨水召唤（同样的价钱），阵亡后等一会儿免费复活。
  // 攒够钱（或复活时间到了）就召出来站到集结点。
  summonHero() {
    const g = this.game, d = this.d, T = this.team, base = g.world.bases[T], S = this.side;
    if (!d.hero || S.hero) return;
    const first = !S.spawned;
    if (first && g.time < (d.heroAfter || 0)) return;
    if (first ? g.ink[T] < S.def.cost + 20 : S.deadT > 0) return;
    if (first && T === TEAM.ENEMY && !g.mp) {
      // 敌方派哪位英雄是随机的；军衔高了才会见到更多的英雄
      const pool = d.heroPool || ['knight'];
      g.pickAiHero(pool[Math.floor(Math.random() * pool.length)]);
    }
    const h = g.spawnHero(T, base.x, base.z + this.fwd * 5.2);
    if (!h) return;
    h.squad.role = 'rally';
    g.orderMove([h.squad], 0, base.z + this.fwd * 6.7, true);
    if (T === TEAM.ENEMY) g.emit('alert', { text: first ? `敌军召唤了英雄「${HEROES[h.heroId].name}」！` : `敌军英雄「${HEROES[h.heroId].name}」回到了战场` });
  }

  // 久战升级：拖过 3 分钟后，敌军进攻越来越勤、兵力上限逐步提高，免得两边都啃不动对方打成无尽的僵局。
  // 只是打法更凶，墨水并不多一分。
  escalate() {
    const t = this.game.time, b = this.base;
    if (t <= 180) return;
    const k = Math.min(1, (t - 180) / 420); // 3 分钟到 10 分钟之间逐步升到满
    this.d.attackInterval = b.attackInterval * (1 - 0.5 * k);
    this.d.relaunch = b.relaunch * (1 - 0.4 * k);
    this.d.patience = b.patience * (1 - 0.5 * k);
    this.d.maxSquads = b.maxSquads + Math.floor((t - 180) / 90);
  }

  update(dt) {
    if (this.game.state !== 'playing') return;
    this.escalate();
    // 英雄技能每半秒看一次：回防、进攻哪个分支都得会放
    this.skillT -= dt;
    if (this.skillT <= 0) {
      this.skillT = 0.5;
      try { this.heroSkills(); } catch (e) { console.error('[AI hero]', e); }
    }
    this.think -= dt;
    if (this.think > 0) return;
    this.think = this.d.think;
    try { this.decide(); } catch (e) { console.error('[AI]', e); }
  }

  decide() {
    const g = this.game, d = this.d, T = this.team;
    const base = g.world.bases[T];
    if (!base.alive) return;
    const mine = g.squads.filter(s => s.team === T && s.units.length && !s.noAi); // noAi：闯关的 Boss 和它的护卫自己走
    this.summonHero();
    this.updateRaid(g.world.bases[1 - T]);

    // --- 回防：敌人摸到老家附近（潜行中、还没暴露的敌人，敌军指挥部是看不见的）
    const threats = g.units.filter(u => u.alive && u.team !== T && !g.sneaking(u) && Math.hypot(u.x - base.x, u.z - base.z) < 12.5);
    if (threats.length) {
      let cx = 0, cz = 0;
      for (const u of threats) { cx += u.x; cz += u.z; }
      cx /= threats.length; cz /= threats.length;
      // 只召回老家附近的部队，远在敌境的进攻部队继续打；
      // 来的敌人太多时，连驻守墨水瓶的部队也一起调回来救火
      const serious = threats.length >= 8;
      // 来的敌人不止一两个时，连驻守墨水瓶的部队也要回来救火——守着瓶子的兵救不了城堡
      const guardsToo = serious || threats.length >= 4;
      // 进驻城堡的部队不出来：他们待在城里往外射，外壳破了自然会接战
      const helpers = mine
        .filter(s => s.role !== 'defend' && s.role !== 'garrison' && s.role !== 'building' && (guardsToo || (s.role !== 'capture' && s.role !== 'guard')))
        .map(s => ({ s, d: Math.hypot(s.centroid().x - base.x, s.centroid().z - base.z) }))
        .filter(o => o.d < (serious ? 34 : 24))
        .sort((a, b) => a.d - b.d)
        .slice(0, serious ? 12 : guardsToo ? 8 : 4);
      for (const { s } of helpers) {
        s.role = 'defend';
        s.queueTarget = null;
        g.orderMove([s], base.x + (cx - base.x) * 0.5, base.z + (cz - base.z) * 0.5, true);
      }
      this.produce(mine, threats, true);
      this.attackTimer = Math.max(this.attackTimer, 10);
      return;
    }
    for (const s of mine) if (s.role === 'defend') s.role = 'rally';

    this.buyTech();
    this.produce(mine, threats, false);

    // --- 占点：没人负责的墨水瓶派一队空闲部队去
    const claimed = new Set(mine.filter(s => (s.role === 'capture' || s.role === 'guard') && s.aiTarget).map(s => s.aiTarget));
    const potsByDist = g.world.pots.slice().sort((a, b) =>
      Math.hypot(a.x - base.x, a.z - base.z) - Math.hypot(b.x - base.x, b.z - base.z));
    for (const pot of potsByDist) {
      if (pot.owner === T || claimed.has(pot)) continue;
      // 敌人已经在墨水瓶附近集结了优势兵力：不派单队去送，先在集结点攒兵
      let foe = 0;
      for (const u of g.units) {
        if (u.alive && u.team !== T && !g.sneaking(u) && Math.hypot(u.x - pot.x, u.z - pot.z) < 7) foe += u.isHero ? 6 : 1.2;
      }
      if (foe > 3.5 && mine.length < 6) continue;
      // 可选的“老家留守”：没任务的兵不够 homeGuard 队时墨水瓶先不派人。
      // 默认 0 —— 实测敌军晚一步占瓶，瓶子就全让给玩家，经济直接输掉
      if (d.homeGuard) {
        const home = mine.filter(s => (s.role === 'rally' || s.role === 'idle') && s.settled && !s.units.some(u => u.target));
        if (home.length <= d.homeGuard) break;
      }
      const s = this.freeSquad(mine);
      if (!s) break;
      s.role = 'capture';
      s.aiTarget = pot;
      g.orderMove([s], pot.x, pot.z, true);
      claimed.add(pot);
    }
    for (const s of mine) {
      if (s.role === 'capture' && s.aiTarget && s.aiTarget.owner === T) s.role = 'guard';
      // 没有任务的部队回集结点
      if (s.role === 'rally' && s.settled && !s.units.some(u => u.target)) {
        const rp = this.rallyPoint();
        if (Math.hypot(s.centroid().x - rp.x, s.centroid().z - rp.z) > 7) g.orderMove([s], rp.x, rp.z, true);
      }
    }

    // --- 进攻
    this.attackTimer -= d.think;
    this.launchCd = Math.max(0, this.launchCd - d.think);
    // 只统计还没出发的部队；已经在路上的不会被打回重来
    const attackers = mine.filter(s => s.role !== 'capture' && s.role !== 'guard' && s.role !== 'attack' && s.role !== 'garrison' && s.role !== 'building');
    const strength = attackers.reduce((a, s) => a + s.strength, 0);
    // 掂量对面的家底：自己的兵力不到对方的这个比例就先忍着，别拿一两队兵去送（简单难度不管这个）
    const foeStrength = g.squads.reduce((n, s) => n + (s.team !== T ? s.strength : 0), 0);
    const enough = strength >= foeStrength * d.patience
      && (strength >= d.attackStrength || (this.attackTimer <= 0 && strength >= d.minAttack));
    if (enough && this.launchCd <= 0 && g.time >= d.firstAttack) {
      this.launch(attackers, base);
      this.attackTimer = d.attackInterval;
      this.launchCd = d.relaunch;
    } else if (this.attackTimer < -30) this.attackTimer = 12; // 别让计时器无限往下掉

    // 进攻分两步：先到路口集结，人到齐了再一起压过去（不会一队一队地送）
    if (this.wave && !this.wave.go) {
      this.wave.t += d.think;
      const alive = this.wave.squads.filter(s => s.units.length);
      const ready = alive.filter(s => s.settled && !s.units.some(u => u.target)).length;
      if (alive.length < 2 || ready >= alive.length * 0.7 || this.wave.t > 14) {
        this.wave.go = true;
        for (const s of alive) {
          if (!s.units.length) continue;
          s.role = 'attack';
          s.queueTarget = null;
          g.orderAttack([s], this.wave.foe);
        }
      }
    }
  }

  // 召一队偷袭用的骑兵（墨水或冷却不够、或已经有一队潜行小队活着，就不派）。
  // 它不走大路：先绕到玩家箭塔远的那一侧，到位以后自己动手（见 updateRaid）
  raid(base, foe) {
    const g = this.game, d = this.d, T = this.team;
    if (!d.sneak || g.squadCount(T) > d.maxSquads) return null;
    if (g.squads.some(s => s.team === T && s.sneak && s.units.length >= 2)) return null;
    let type = 'cavalry';
    if (!g.canBuy(T, type)) { type = 'sword'; if (!g.canBuy(T, type)) return null; }
    const s = g.spawnSquad(T, type, base.x + (Math.random() - 0.5) * 6, base.z + this.fwd * 5.6);
    if (!s) return null;
    s.sneak = true;
    s.role = 'attack'; // 不算进下一次出击的队伍里，它有自己的一条线
    const side = foe.towerX > foe.x ? -1 : 1;
    this.raidX = side * (WORLD.playW / 2 - 5);
    this.raidZ = this.fwd * 1.5;
    this.raidT = g.time;
    g.orderMove([s], this.raidX, this.raidZ, true);
    this.raider = s;
    return s;
  }

  // 偷袭小队不走总攻的流程：绕到侧翼、站定了才自己动手（最多等 14 秒），优先扑向附近的远程部队
  updateRaid(foe) {
    const g = this.game, r = this.raider;
    if (!r) return;
    if (!r.units.length) { this.raider = null; return; }
    if (r.focus) return;
    const c = r.centroid();
    const inPlace = r.settled || Math.hypot(c.x - this.raidX, c.z - this.raidZ) < 5 || g.time - this.raidT > 14;
    if (!inPlace) return;
    r.role = 'attack';
    r.queueTarget = null;
    g.orderAttack([r], this.raidTarget(r) || foe);
  }

  // 偷袭小队的目标：离它 20 格以内最近的敌方弓手 / 坦克 / 英雄
  raidTarget(s) {
    const g = this.game, c = s.centroid();
    let best = null, bd = 20;
    for (const u of g.units) {
      if (!u.alive || u.team === this.team || u.isBase || g.garrisoned(u)) continue;
      if (!u.isHero && !(u.T.range >= 2.5)) continue;
      const d = Math.hypot(u.x - c.x, u.z - c.z);
      if (d < bd) { bd = d; best = u; }
    }
    return best;
  }

  // 敌方英雄：按技能的类型决定往哪放——打人的技能找人堆，护盾和治疗找伤员。一次只放一个
  heroSkills() {
    const g = this.game, T = this.team, h = this.side.hero, cds = this.side.skills;
    if (!h || !h.alive || h.dash || g.state !== 'playing') return;
    const foes = g.units.filter(u => u.alive && u.team !== T && !g.sneaking(u));
    if (!foes.length) return;
    const mates = g.units.filter(u => u.alive && u.team === T);
    const dist = (u, x, z) => Math.hypot(u.x - x, u.z - z);
    const avg = list => {
      let x = 0, z = 0;
      for (const u of list) { x += u.x; z += u.z; }
      return { x: x / list.length, z: z / list.length };
    };
    for (const k of h.T.skills) {
      const S = SKILLS[k];
      if (cds[k].cd > 0 || !g.hasSkill(k, h)) continue;
      const cast = S.cast || 0;
      const reach = u => dist(u, h.x, h.z) <= cast + 2;
      let pt = null;
      if (S.aim === 'band' || S.aim === 'charge') {
        const n = foes.filter(u => dist(u, h.x, h.z) < 7.5);
        if (n.length >= 3) pt = avg(n);
      } else if (S.aim === 'aoe') {
        // 找敌人最密的一点
        let best = null, bn = 2;
        for (const o of foes) {
          if (!reach(o)) continue;
          const n = foes.filter(u => dist(u, o.x, o.z) < S.r * 0.8).length;
          if (n > bn) { bn = n; best = o; }
        }
        if (best) pt = { x: best.x, z: best.z };
      } else if (S.aim === 'volley') {
        const n = foes.filter(u => dist(u, h.x, h.z) < h.T.range + 1.5);
        if (n.length >= 2) pt = { x: n[0].x, z: n[0].z };
      } else if (S.aim === 'leap') {
        // 血少就往远离最近敌人的方向跳
        if (h.hp < h.maxHp * 0.35) {
          let near = null, nd = Infinity;
          for (const o of foes) {
            const dd = dist(o, h.x, h.z);
            if (dd < nd) { nd = dd; near = o; }
          }
          if (near && nd < 5) pt = { x: h.x + (h.x - near.x) / (nd || 1) * 5, z: h.z + (h.z - near.z) / (nd || 1) * 5 };
        }
      } else if (S.aim === 'mates' || S.aim === 'self') {
        // 附近有伤员、或者自己快撑不住了，才值得放
        const hurt = mates.filter(u => u.hp + u.shield < u.maxHp * 0.75 && (cast === 0 || reach(u)));
        if (hurt.length >= 2 || (hurt.includes(h) && h.hp < h.maxHp * 0.5)) pt = S.aim === 'self' ? { x: h.x, z: h.z } : avg(hurt);
      } else if (S.aim === 'around') {
        // 以自己为中心的技能：身边围了够多的人才放
        if (foes.filter(u => dist(u, h.x, h.z) < S.r * 0.85).length >= (S.r > 4 ? 4 : 3)) pt = { x: h.x, z: h.z };
      } else if (S.aim === 'snipe') {
        // 突刺：扎向够得着的远程兵 / 英雄（自己血太少就不往里跳）
        if (h.hp > h.maxHp * 0.4) {
          let best = null, bd = cast;
          for (const o of foes) {
            if (!(o.isHero || o.T.range >= 2.5) || g.garrisoned(o)) continue;
            const dd = dist(o, h.x, h.z);
            if (dd < bd && dd > 2.5) { bd = dd; best = o; }
          }
          if (best) pt = { x: best.x, z: best.z };
        }
      } else if (S.aim === 'summon') {
        // 折纸兵：附近有敌人就往敌人那边折
        let near = null, nd = 13;
        for (const o of foes) { const dd = dist(o, h.x, h.z); if (dd < nd) { nd = dd; near = o; } }
        if (near) pt = { x: h.x + (near.x - h.x) / (nd || 1) * Math.min(cast, nd * 0.6), z: h.z + (near.z - h.z) / (nd || 1) * Math.min(cast, nd * 0.6) };
      } else if (S.aim === 'lane') {
        const n = mates.filter(u => u !== h && dist(u, h.x, h.z) < 4.5);
        const foe = g.world.bases[1 - T];
        if (n.length >= 3 && foe.alive) pt = { x: h.x + (foe.x - h.x) * 0.3, z: h.z + (foe.z - h.z) * 0.3 };
      }
      if (pt && g.castHero(k, pt.x, pt.z, h)) break;
    }
  }

  // 法术：卡组里带了、墨水够，就往对手最扎堆的地方扔（至少值回票价才扔）
  castSpells() {
    const g = this.game, T = this.team;
    for (const k of ['eraser', 'glue']) {
      if (!g.inDeck(T, k) || !g.canBuy(T, k)) continue;
      const S = UNITS[k], foes = g.units.filter(u => u.alive && u.team !== T && !u.isHero && !u.T.building && !g.sneaking(u) && !g.garrisoned(u) && (k === 'eraser' ? u.hp <= S.dmg * 1.2 : !u.T.fly));
      let best = null, bv = k === 'eraser' ? 55 : 110; // 擦掉的 / 粘住的兵至少值这么多墨水
      for (const o of foes) {
        let v = 0;
        for (const u of foes) if (Math.hypot(u.x - o.x, u.z - o.z) < S.r * 0.85) v += UNITS[u.type].cost / UNITS[u.type].count;
        if (v > bv) { bv = v; best = o; }
      }
      // 胶水只在自己人就在旁边（能趁机打）的时候用
      if (best && (k === 'eraser' || g.units.some(u => u.alive && u.team === T && Math.hypot(u.x - best.x, u.z - best.z) < 9))) { g.castSpell(T, k, best.x, best.z); return; }
    }
  }

  rallyPoint() {
    const b = this.game.world.bases[this.team];
    return { x: (Math.random() - 0.5) * 8, z: b.z + this.fwd * (7.3 + (Math.random() - 0.5) * 2) };
  }

  freeSquad(mine) {
    const g0 = this.game; // 天上飞的占不了瓶子，不派它去
    // 优先派刚生产出来、还没事做的部队；英雄要留着跟大部队走，不单独去占点
    return mine.find(s => s.type !== 'hero' && !g0.squadT(s).fly && (s.role === 'rally' || s.role === 'idle') && s.settled && !s.units.some(u => u.target)) || null;
  }

  // 还没满级的科技里最便宜的一级要多少墨水（没有就返回 -1）
  cheapestTech() {
    const lv = this.game.tech[this.team];
    let cost = -1;
    for (const k of Object.keys(TECHS)) {
      if (lv[k] >= TECHS[k].costs.length) continue;
      const c = TECHS[k].costs[lv[k]];
      if (cost < 0 || c < cost) cost = c;
    }
    return cost;
  }

  // 困难难度 / 高军衔的敌军会攒钱买科技（花它自己的墨水）：手上有 5 队以上兵、攒够了就买
  buyTech() {
    const g = this.game, T = this.team, lv = g.tech[T];
    if (!this.d.tech || g.squadCount(T) < 5) return;
    const keys = Object.keys(TECHS).filter(k => lv[k] < TECHS[k].costs.length).sort((a, b) => TECHS[a].costs[lv[a]] - TECHS[b].costs[lv[b]]);
    if (!keys.length) return;
    const k = keys[0], cost = TECHS[k].costs[lv[k]];
    if (g.ink[T] >= cost + 20 && Math.random() < 0.7) g.buyTech(T, k);
  }

  produce(mine, threats, defending) {
    const g = this.game, T = this.team, d = this.d;
    if (mine.length >= d.maxSquads) return;
    const cd = g.cooldown[T], ink = g.ink[T];
    this.castSpells();
    const full = g.atCap(T); // 部队满了：只能修建筑
    // 手里没有能出的兵（全是法术、或者都在冷却）：有闲钱就转运换一手
    if (g.hands[T] && !g.hands[T].hand.some(k => UNITS[k] && !UNITS[k].spell && cd[k] <= 0) && ink > 80) g.reroll(T);
    const options = UNIT_TYPES.filter(k => cd[k] <= 0 && g.inDeck(T, k) && g.inHand(T, k) && !UNITS[k].spell && (!full || UNITS[k].building)); // 只能出自己卡组里的兵；法术另算
    if (!options.length) return;

    // 按对手部队的构成出克制兵：对手哪种兵多，就多出克它的那种（counter 越大越针对）
    const pc = {};
    let pcSum = 0;
    for (const k of UNIT_TYPES) pc[k] = 0;
    // 英雄不在 UNITS 表里，统计兵种构成时要跳过（否则会抛异常，整个决策都会被打断）
    for (const u of g.units) {
      if (!u.alive || u.team === T || !UNITS[u.type]) continue;
      const v = UNITS[u.type].cost / UNITS[u.type].count; // 按墨水价值算，不按人头
      pc[u.type] += v;
      pcSum += v;
    }
    const w = { ...BASE_WEIGHT }, foeBase0 = g.world.bases[1 - T];
    // 克制兵：卡组里有第一选择就出它，没有就退到第二选择
    const ctr = k => (g.inDeck(T, COUNTER_PICK[k]) && g.inHand(T, COUNTER_PICK[k]) ? COUNTER_PICK[k] : COUNTER_ALT[k]);
    if (pcSum) for (const k of UNIT_TYPES) { const c = ctr(k); if (c) w[c] = (w[c] || 0) + (pc[k] / pcSum) * d.counter * 1.1; }
    if (threats.length) { const ct = ctr(threats[0].type); if (ct) w[ct] = (w[ct] || 0) + 0.4; }
    // 斥候是开局抢瓶子用的，后面就少出；巨人要等下半场墨水多了才攒得出来
    if (g.time < 70) w.scout += 0.3; else w.scout *= 0.4;
    if (g.time >= ECON.doubleAt - 20 && !defending) w.giant += 0.22;
    // 流派：龟缩的多修建筑，快攻的多出便宜兵
    if (d.style === 'turtle') { w.tower += 0.1; w.hut += 0.08; w.guard += 0.08; }
    if (d.style === 'rush') { w.bomber += 0.06; w.cavalry += 0.06; w.plane += 0.05; }
    // 建筑：场上各留一座就够了；老家挨打时图钉塔优先
    for (const b of ['tower', 'hut']) if (mine.some(s => s.type === b)) w[b] = 0;
    if (defending && !mine.some(s => s.type === 'tower')) w.tower += 0.35;
    if (defending) w.balloon = 0;
    else if (foeBase0.shellAlive && mine.length >= 4) w.balloon += 0.05;
    // 投石车是攻城用的：对面外壳还在、自己手里已经有前排时才多造；老家被打时不造
    const foeBase = g.world.bases[1 - T];
    if (defending) w.catapult = 0;
    else if (foeBase.shellAlive && mine.length >= 4) w.catapult += 0.07;
    // 医疗兵要有人可治：部队少的时候不出，手里有两队以上就别再出了
    const medics = mine.filter(s => s.type === 'medic').length;
    if (mine.length < 4 || medics >= 2) w.medic = 0;
    // 数值模拟用：强行偏向某个兵种
    if (d.bias) for (const k of Object.keys(d.bias)) w[k] = Math.max(0, (w[k] || 0) + d.bias[k]);

    let pick = this.weighted(options, w);
    // 手上已经有规模时会为科技攒钱（攒够了就买），不把墨水立刻花光；英雄还没出来时也先把召唤的钱留着
    const techLeft = d.tech && g.squadCount(T) >= 5 ? this.cheapestTech() : -1;
    const heroLeft = d.hero && !this.side.spawned && g.time >= (d.heroAfter || 0) - 12 ? this.side.def.cost : 0;
    const budget = ink - (techLeft > 0 ? techLeft + 20 : 0) - heroLeft;
    if (budget < UNITS[pick].cost) {
      const cheap = options.filter(k => UNITS[k].cost <= budget).sort((a, b) => w[b] - w[a]);
      if (!cheap.length) return;
      pick = cheap[0];
    }

    const base = g.world.bases[T];
    let x = base.x + (Math.random() - 0.5) * 9, z = base.z + this.fwd * (5.6 + (Math.random() - 0.5) * 1.2);
    // 手里有墨水瓶时，偶尔在前线直接出兵
    const owned = g.world.pots.filter(p => p.owner === T);
    if (owned.length && !defending && Math.random() < 0.35) {
      const pot = owned[Math.floor(Math.random() * owned.length)];
      x = pot.x + (Math.random() - 0.5) * 3; z = pot.z + this.fwd * (2.4 + Math.random() * 0.8);
    }
    const s = g.spawnSquad(T, pick, x, z);
    if (!s) return;
    if (UNITS[pick].building) { s.role = 'building'; return; } // 建筑就地立着，不参加调动
    s.role = 'rally';
    const rp = this.rallyPoint();
    g.orderMove([s], rp.x, rp.z, true);
  }

  weighted(list, w) {
    let sum = 0;
    for (const k of list) sum += w[k];
    let r = Math.random() * sum;
    for (const k of list) { r -= w[k]; if (r <= 0) return k; }
    return list[list.length - 1];
  }

  launch(attackers, base) {
    const g = this.game, d = this.d, foe = g.world.bases[1 - this.team];
    if (!foe.alive) return;
    if (!attackers.length) return;
    // 箭塔每局随机架在一座角楼上：六成概率从离箭塔远的那一侧压过去（那一侧箭塔够不着）
    const farSide = foe.towerX > foe.x ? -1 : 1;
    if (Math.random() < 0.6) this.lane = farSide < 0 ? 0 : 2;
    else this.lane = (this.lane + 1 + (Math.random() < 0.4 ? 1 : 0)) % 3;
    const group = attackers.slice();
    // 城里最多留一队：每次出击都留一队的话，家里越积越多，进攻就没人了
    const garrisoned = g.squads.filter(s => s.team === this.team && s.role === 'garrison' && s.units.length).length;
    if (d.keepDefender && group.length > 2 && !garrisoned) {
      // 留一队看家：优先留远程的，让它进驻城堡（外壳没破时在城里往外射，打不到它）
      let si = group.findIndex(s => s.type === 'archer' || s.type === 'tank');
      if (si < 0) si = group.length - 1;
      const stay = group.splice(si, 1)[0];
      stay.role = 'garrison';
      g.orderGarrison([stay], base);
    }
    const map = g.world.map, lx = map.lanes[this.lane] || 0;
    for (const s of group) {
      s.role = 'stage'; // 先去路口集结
      s.queueTarget = null;
      g.orderMove([s], lx + (Math.random() - 0.5) * 3, this.ownZ(map.stageZ) + (Math.random() - 0.5) * 1.5, true);
    }
    // 偷袭：出击时额外召一队骑兵（花敌军自己的墨水，不从主攻里抽人），开着潜行绕到玩家箭塔远的那一侧，
    // 到位后从侧面扑向远程部队。潜行的部队玩家的箭塔看不见、部队也不会主动拦，出手才暴露
    this.raid(base, foe);
    this.wave = { squads: group.slice(), foe, t: 0, go: false };
    if (this.team === TEAM.ENEMY) g.emit('alert', { text: this.firstWave ? '敌军部队正在推进！' : '敌军大部队来袭！' });
    this.firstWave = false;
  }
}
