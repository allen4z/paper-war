// 数值模拟（不开浏览器）。
//   node tools/sim.mjs duel [每组几场]            同样墨水的 A 兵种对 B 兵种，在空地上对冲，看克制关系
//   node tools/sim.mjs match [场数] [k=v ...]     两个电脑指挥官按同一套规则打整局，看蓝方胜率
//       map=classic|river|plain|zigzag|all   heroA=knight heroB=ruler   biasA=tank:0.6（蓝方多出某个兵种）
//       diff=easy|normal|hard  tier=军衔  lvl=英雄等级
//   node tools/sim.mjs heroes [每组几场]          每位英雄轮流对其他英雄，看英雄强弱
//   node tools/sim.mjs units [每组几场]           蓝方偏科多出某个兵种，对标准出兵，看哪个兵种过强 / 过弱
//   node tools/sim.mjs ladder [每格几场]        电脑玩家打单机三个难度 × 三档军衔，看难度曲线
//   node tools/sim.mjs herovs [每格几场]        一位英雄对 INK（默认 220）墨水的兵 —— 看小兵打不打得动英雄
//   node tools/sim.mjs decks [局数]             两边各随机带 5 个兵种，看哪个兵种非带不可 / 带了就亏
//   node tools/sim.mjs merge [每格几场]         合成值不值：一队 k 星对 k 队一星
//   node tools/sim.mjs lane [每格几场]          只出兵、不指挥的玩家（分路自动打）对单机三个难度
//   node tools/sim.mjs cap [每种几场]           部队数量上限的几种方案对比
//   node tools/sim.mjs styles [每格几场]        快攻 / 后期 / 龟缩 / 均衡 四种流派互打
//   node tools/sim.mjs snowball [每图几场]      90 秒时收入领先的一方最后赢了多少 —— 看先占营地是不是就赢定了
//   node tools/sim.mjs maps [每图几场]            每张地图蓝红胜率（应该接近 50%）和平均时长
//   node tools/sim.mjs campaign [每关几场]      闯关：只出兵的笨玩家打每一关，看难度曲线
//   node tools/sim.mjs check                      冒烟检查：每张地图、每位英雄都能把一局打完，不报错
import { makeGame, Commander, config, maps } from './headless.mjs';

const FIGHTERS = config.UNIT_TYPES.filter(k => !config.UNITS[k].spell && !config.UNITS[k].building && k !== 'balloon'); // 对冲只看会打架的兵
const { UNITS, UNIT_TYPES, HERO_IDS, HEROES, HERO_UP, DIFFICULTY, aiParamsForRank } = config;
const { MAPS, MAP_IDS } = maps;
const { game } = makeGame();
const DT = 1 / 30;
if (process.env.RUSH === '0') config.ECON.rushBonus = 0; // RUSH=0：关掉“最后一分钟加墨水”，做对照
const errors = [];
const origErr = console.error;
console.error = (...a) => { errors.push(a.map(String).join(' ')); };

// 一块什么都没有的空地，专门用来对冲
MAPS.arena = { key: 'arena', name: '空地', pots: [], peaks: [], blots: [], walls: [], rivers: [], bridges: [], trees: 0, rocks: 0, lanes: [0], stageZ: 3 };

const value = team => game.units.reduce((n, u) => n + (u.alive && u.team === team && UNITS[u.type] ? UNITS[u.type].cost / UNITS[u.type].count * Math.max(0, u.hp) / u.maxHp : 0), 0);

function duel(a, b, ink = 600) {
  game.reset({ map: 'arena' });
  const put = (team, type, z) => {
    const n = Math.max(1, Math.round(ink / UNITS[type].cost)), list = [];
    for (let i = 0; i < n; i++) list.push(game.summon(team, type, UNITS[type].count, (i - (n - 1) / 2) * 3.4, z + (i % 2) * 1.5 * Math.sign(z)));
    return { list, v: n * UNITS[type].cost };
  };
  const A = put(0, a, 6.5), B = put(1, b, -6.5);
  game.orderMove(A.list, 0, 1.5);
  game.orderMove(B.list, 0, -1.5);
  let idle = 0;
  while (game.time < 80) {
    game.update(DT);
    const va = value(0), vb = value(1);
    if (va <= 0 || vb <= 0) break;
    // 两边都站住不打了（比如医疗兵对医疗兵）：再推一把
    if (++idle % 300 === 0) { game.orderMove(game.squads.filter(s => s.team === 0), 0, -1); game.orderMove(game.squads.filter(s => s.team === 1), 0, 1); }
  }
  return value(0) / A.v - value(1) / B.v; // >0 蓝方（a）赢，数值是剩下多少比例
}

function upFor(id) {
  const o = {};
  for (const k of Object.keys(HERO_UP[id])) o[k] = 1;
  return o;
}

function match(o = {}) {
  const diff = DIFFICULTY[o.diff || 'hard'], tier = o.tier === undefined ? 3 : +o.tier, lvl = +(o.lvl || 4);
  const mk = () => ({ ...aiParamsForRank(tier, diff), hero: o.hero !== '0', focusHero: false });
  const pa = { ...mk(), bias: o.biasA || null }, pb = { ...mk(), bias: o.biasB || null };
  if (o.maxSquads) pa.maxSquads = pb.maxSquads = o.maxSquads;
  const heroA = o.heroA || HERO_IDS[Math.floor(Math.random() * HERO_IDS.length)], heroB = o.heroB || HERO_IDS[Math.floor(Math.random() * HERO_IDS.length)];
  // o.decks：两边各随机配一副卡组（不给就是全部兵种都能出）
  // CORE=0：试验“剑士不是必带”——纯随机 6 张，只要求至少两种能在地上打架的兵
  const freeDeck = () => { for (;;) { const d = UNIT_TYPES.slice().sort(() => Math.random() - 0.5).slice(0, config.DECK_SIZE); if (d.filter(k => !UNITS[k].spell && !UNITS[k].building && !UNITS[k].fly && k !== 'medic' && k !== 'catapult').length >= 2) return d; } };
  const mkDeck = process.env.CORE === '0' ? freeDeck : config.randomDeck;
  // o.styleA / o.styleB：指定流派（快攻 rush / 后期 late / 龟缩 turtle / 均衡 mid），卡组和打法都按它来
  const deckA = o.styleA ? config.randomDeck(Math.random, o.styleA) : o.decks ? mkDeck() : undefined, deckB = o.styleB ? config.randomDeck(Math.random, o.styleB) : o.decks ? mkDeck() : undefined;
  if (deckA) config.applyStyle(pa, config.deckStyle(deckA).key);
  if (deckB) config.applyStyle(pb, config.deckStyle(deckB).key);
  game.reset({ map: o.map || 'classic', heroId: heroA, heroUp: upFor(heroA), heroLevel: lvl, aiParams: pb, deck: deckA, mp: { role: 'host', map: o.map || 'classic', foe: { id: heroB, up: upFor(heroB), level: lvl, deck: deckB } } });
  const ca = new Commander(game, pa, 0), cb = new Commander(game, pb, 1);
  // lead：开局 90 秒时谁的墨水收入高（抢到了更多的墨水瓶）；用来看“先占营地的一方”最后赢了多少
  let lead = -1, peakSq = 0, peakU = 0, capT = 0;
  while (game.state === 'playing' && game.time < 900) {
    game.update(DT); ca.update(DT); cb.update(DT);
    // 兵力规模：两边各自的队数峰值、场上单位总数峰值、顶着上限的时间占比
    if (Math.round(game.time / DT) % 30 === 0) { const a0 = game.squadUsed(0), b0 = game.squadUsed(1); peakSq = Math.max(peakSq, a0, b0); peakU = Math.max(peakU, game.units.length); if (game.atCap(0)) capT++; if (game.atCap(1)) capT++; }
    if (lead === -1 && game.time >= 90) lead = game.income[0] > game.income[1] + 0.1 ? 0 : game.income[1] > game.income[0] + 0.1 ? 1 : -2;
  }
  const b = game.world.bases, left = t => Math.max(0, b[t].shell) + Math.max(0, b[t].hp);
  const win = game.state === 'over' ? (b[0].alive ? 0 : 1) : -1;
  return { win, time: game.time, peakSq, peakU, capFrac: capT / Math.max(1, 2 * game.time), heroA, heroB, deckA, deckB, left: [left(0), left(1)], sudden: game.suddenDeath, lead };
}

function series(n, o) {
  let w = 0, l = 0, t = 0, time = 0, sd = 0;
  for (let i = 0; i < n; i++) {
    const r = match(o);
    if (r.win === 0) w++; else if (r.win === 1) l++; else t++;
    time += r.time;
    if (r.sudden) sd++;
  }
  return { w, l, t, rate: w / Math.max(1, w + l), time: time / n, sd };
}
const pct = v => (v * 100).toFixed(0).padStart(3) + '%';
const parseKv = args => {
  const o = {};
  for (const a of args) {
    const [k, v] = a.split('=');
    if (k === 'biasA' || k === 'biasB') { const [u, w] = v.split(':'); o[k] = { [u]: +w }; } else o[k] = v;
  }
  return o;
};

const [mode = 'check', a1, ...rest] = process.argv.slice(2);
const N = +a1 || 0;
const t0 = performance.now();

if (mode === 'duel') {
  const n = N || 6;
  console.log(`同样 600 墨水对冲，每组 ${n} 场。格子里是「行」对「列」的平均剩余优势（+ 行赢，- 列赢）`);
  console.log('         ' + FIGHTERS.map(k => UNITS[k].name.padStart(5)).join(' '));
  for (const a of FIGHTERS) {
    const row = FIGHTERS.map(b => {
      let s = 0;
      for (let i = 0; i < n; i++) s += duel(a, b);
      return ((s / n) * 100).toFixed(0).padStart(6);
    });
    console.log(UNITS[a].name.padEnd(5, '　') + row.join(' '));
  }
} else if (mode === 'match') {
  const o = parseKv([a1, ...rest].filter(x => x && x.includes('=')));
  const list = o.map === 'all' ? MAP_IDS : [o.map || 'classic'];
  for (const m of list) {
    const r = series(N || 20, { ...o, map: m });
    console.log(`${MAPS[m].name}  蓝 ${r.w} 胜 ${r.l} 负 ${r.t} 超时  蓝方胜率 ${pct(r.rate)}  平均 ${(r.time / 60).toFixed(1)} 分钟  加时 ${r.sd}`);
  }
} else if (mode === 'heroes') {
  const n = N || 6;
  console.log(`每位英雄（蓝）对每位英雄（红），每组 ${n} 场，四张地图轮着打。最后一列是总胜率`);
  console.log('           ' + HERO_IDS.map(k => HEROES[k].name.slice(0, 2).padStart(4)).join(' ') + '   总');
  for (const a of HERO_IDS) {
    let w = 0, g = 0;
    const row = HERO_IDS.map(b => {
      let ww = 0, gg = 0;
      for (let i = 0; i < n; i++) {
        // 蓝红各打一半，抵消先后手 / 位置的影响
        const flip = i % 2 === 1, r = match({ map: MAP_IDS[i % MAP_IDS.length], heroA: flip ? b : a, heroB: flip ? a : b });
        if (r.win < 0) continue;
        gg++;
        if ((r.win === 0) !== flip) ww++;
      }
      w += ww; g += gg;
      return pct(ww / Math.max(1, gg)).padStart(5);
    });
    console.log(HEROES[a].name.padEnd(5, '　') + row.join(' ') + '  ' + pct(w / Math.max(1, g)));
  }
} else if (mode === 'units') {
  const n = N || 16;
  console.log(`一方偏科（出兵权重 +0.6）对标准出兵，每个兵种 ${n} 场，四张地图轮着打。50% 上下算正常`);
  for (const k of UNIT_TYPES) {
    let w = 0, g = 0, time = 0;
    for (let i = 0; i < n; i++) {
      const flip = i % 2 === 1, bias = { [k]: 0.6 };
      const r = match({ map: MAP_IDS[i % MAP_IDS.length], [flip ? 'biasB' : 'biasA']: bias });
      time += r.time;
      if (r.win < 0) continue;
      g++;
      if ((r.win === 0) !== flip) w++;
    }
    console.log(`${UNITS[k].name.padEnd(4, '　')} 偏科方胜率 ${pct(w / Math.max(1, g))}（${w}/${g}）  平均 ${(time / n / 60).toFixed(1)} 分钟`);
  }
} else if (mode === 'merge') {
  // 合成值不值：一队 k 星的兵，对 k 队同兵种的一星兵（花的墨水一样）。0 上下 = 合成和多出一队差不多
  const n = N || 10;
  config.STAR.lucky = 0;
  console.log(`一队 k 星 对 k 队一星（同兵种、同样墨水），每格 ${n} 场。格子里：打完之后合成那一方多剩百分之几的兵力（正 = 合成划算，负 = 多出一队划算）`);
  for (const type of FIGHTERS.filter(k => config.EVO[k] && !UNITS[k].siege)) {
    const row = [];
    for (const k of [2, 3]) {
      let w = 0;
      for (let i = 0; i < n; i++) {
        game.reset({ map: 'arena' });
        for (const u of game.units.slice()) if (u.isHero) game.kill(u);
        const a = game.summon(0, type, UNITS[type].count, 0, 6.5);
        while (a.star < k) game.evolve(a);
        const bs = [];
        for (let j = 0; j < k; j++) bs.push(game.summon(1, type, UNITS[type].count, (j - (k - 1) / 2) * 3.4, -6.5));
        game.orderMove([a], 0, 1.5, true); game.orderMove(bs, 0, -1.5, true);
        let t = 0;
        while (game.time < 90) {
          game.update(DT);
          if (!a.units.length || !bs.some(b => b.units.length)) break;
          if (++t % 300 === 0) { game.orderMove([a], 0, -1, true); game.orderMove(bs, 0, 1, true); }
        }
        const va = value(0), vb = value(1);
        w += va / UNITS[type].cost - vb / (k * UNITS[type].cost); // 剩下的兵力（按各自开局的份额算）
      }
      row.push(`${k} 星 ${(w / n >= 0 ? '+' : '') + Math.round(w / n * 100)}%`.padEnd(10));
    }
    console.log(`${UNITS[type].name.padEnd(4, '　')} ${row.join('   ')}`);
  }
} else if (mode === 'lane') {
  // 「放下就自己打」好不好使：蓝方是一个只会出兵的笨玩家（随机认准手里一张牌攒钱出、六成放中路，三成的时候拿去合成），
  // 部队全交给分路自动指挥；红方是真正的单机敌军
  const { AutoPilot } = await import('../src/auto.js');
  const n = N || 20, deck = config.DEFAULT_DECK.filter(k => !UNITS[k].spell);
  console.log(`蓝方 = 只出兵、不指挥的玩家（基础卡组），红方 = 单机敌军。每格 ${n} 场，四张地图轮着打`);
  for (const dk of (process.env.DIFF ? [process.env.DIFF] : ['easy', 'normal', 'hard'])) {
    let w = 0, g = 0, time = 0, merges = 0;
    for (let i = 0; i < n; i++) {
      const foe = aiParamsForRank(0, DIFFICULTY[dk]);
      const nh = process.env.HEROES === undefined ? 2 : +process.env.HEROES, heroes = [0, 1].slice(0, nh).map(k => HERO_IDS[(i + k * 3) % HERO_IDS.length]);
      game.reset({ map: MAP_IDS[i % MAP_IDS.length], heroes, heroUps: {}, heroLevel: 1, aiParams: foe, deck: config.DEFAULT_DECK, aiDeck: config.randomDeck() }); // 和游戏里一样：电脑每局随机配一副
      const auto = new AutoPilot({ game }); auto.setMode('lane');
      const cb = new Commander(game, foe, 1), base = game.world.bases[0];
      let t = 0, want = null;
      while (game.state === 'playing' && game.time < 900) {
        game.update(DT); cb.update(DT); auto.update(DT);
        if ((t += DT) < 0.5) continue;
        t = 0;
        const x = base.x + [-4.5, 0, 0, 0, 4.5][Math.floor(Math.random() * 5)], z = base.z - 5; // 六成放中路，两边各两成
        // 随便认准手里一张牌，攒到出得起为止（不然永远只出最便宜的那张，贵的牌把手牌卡死）；法术不会用，抽到就转运
        const hand = game.hands[0].hand;
        if (!hand.includes(want)) want = hand[Math.floor(Math.random() * hand.length)];
        const card = want, hid = config.cardHero(card);
        if (hid) { if (game.canSummonHero(0, hid)) { const h = game.spawnHero(0, x, z, hid); if (h) auto.placed(h.squad, x, z); } continue; }
        const type = card;
        if (UNITS[type].spell) { want = null; if (hand.every(k => UNITS[k] && UNITS[k].spell)) game.reroll(0); continue; }
        if (!game.canBuy(0, type)) continue;
        const same = game.squads.find(q => q.team === 0 && q.type === type && q.units.length && q.star < 3);
        if (same && Math.random() < 0.3) { game.spawnSquad(0, type, same.units[0].x, same.units[0].z); merges++; continue; }
        const sq = game.spawnSquad(0, type, x, z);
        if (sq) auto.placed(sq, x, z);
      }
      time += game.time;
      if (game.state !== 'over') continue;
      g++;
      if (game.world.bases[0].alive) w++;
    }
    console.log(`${DIFFICULTY[dk].name}  玩家方胜率 ${pct(w / Math.max(1, g))}（${w}/${g}）  平均 ${(time / n / 60).toFixed(1)} 分钟  每局合成 ${(merges / n).toFixed(1)} 次`);
  }
} else if (mode === 'ladder') {
  // 单机的难度曲线：蓝方用一个固定水平的指挥官（普通难度的打法；PLAYER=hard 换成困难的打法）充当玩家，红方是真正的单机敌军（规则和游戏里一样）
  const n = N || 30;
  console.log(`蓝方 = 固定水平的电脑玩家，红方 = 单机敌军。每格 ${n} 场，四张地图轮着打`);
  for (const dk of ['easy', 'normal', 'hard']) {
    for (const tier of [0, 4, 8]) {
      let w = 0, g = 0, time = 0;
      for (let i = 0; i < n; i++) {
        const foe = aiParamsForRank(tier, DIFFICULTY[dk]), me = { ...aiParamsForRank(0, DIFFICULTY[process.env.PLAYER || 'normal']), hero: true, focusHero: false };
        const hero = HERO_IDS[i % HERO_IDS.length];
        // 和游戏里一样：敌方英雄比玩家低几级（HERO_GROW.foeLag）；玩家的英雄等级大致跟着军衔涨，天赋只点了每样一级
        const lvl = process.env.FLAT ? 1 : 1 + tier; // FLAT=1：玩家的英雄不成长，单看军衔让敌军强了多少
        foe.heroLevel = Math.max(foe.heroLevel, lvl - config.HERO_GROW.foeLag);
        const pool = foe.heroPool || ['knight'];
        game.reset({ map: MAP_IDS[i % MAP_IDS.length], heroId: hero, heroUp: tier && !process.env.FLAT ? upFor(hero) : {}, heroLevel: lvl, aiParams: foe, aiHeroId: pool[i % pool.length] });
        const ca = new Commander(game, me, 0), cb = new Commander(game, foe, 1);
        while (game.state === 'playing' && game.time < 900) { game.update(DT); ca.update(DT); cb.update(DT); }
        time += game.time;
        if (game.state !== 'over') continue;
        g++;
        if (game.world.bases[0].alive) w++;
      }
      console.log(`${DIFFICULTY[dk].name} · 军衔 ${String(tier).padStart(2)} 级  玩家方胜率 ${pct(w / Math.max(1, g))}（${w}/${g}）  平均 ${(time / n / 60).toFixed(1)} 分钟`);
    }
  }
} else if (mode === 'herovs') {
  // 小兵打英雄：一位 1 级、没点天赋的英雄（会放技能）对 INK 墨水的某个兵种，看英雄赢了几成、赢的时候还剩多少血
  const n = N || 10, ink = +(process.env.INK || 220);
  console.log(`英雄（1 级、没有天赋、召唤价 110～120）对 ${ink} 墨水的兵，每格 ${n} 场。格子里：英雄胜率 / 赢的时候平均剩余生命`);
  console.log('           ' + FIGHTERS.filter(k => k !== 'medic').map(k => UNITS[k].name.padStart(8)).join(''));
  for (const h of HERO_IDS) {
    const row = FIGHTERS.filter(k => k !== 'medic').map(k => {
      let w = 0, hp = 0;
      for (let i = 0; i < n; i++) {
        game.reset({ map: 'arena', heroId: h, heroUp: {}, heroLevel: 1 });
        game.ink[0] = 999;
        const hero = game.spawnHero(0, 0, 6);
        const cnt = Math.max(1, Math.round(ink / UNITS[k].cost)), foes = [];
        for (let j = 0; j < cnt; j++) foes.push(game.summon(1, k, UNITS[k].count, (j - (cnt - 1) / 2) * 3.4, -6));
        game.orderMove(foes, 0, 4, true);
        game.orderMove([hero.squad], 0, 1, true);
        const c = new Commander(game, { hero: false }, 0);
        while (game.time < 90 && hero.alive && game.units.some(u => u.team === 1)) { game.update(DT); if (Math.round(game.time / DT) % 15 === 0) c.heroSkills(); }
        if (hero.alive) { w++; hp += hero.hp / hero.maxHp; }
      }
      return `${pct(w / n)}/${w ? pct(hp / w) : '  - '}`.padStart(9);
    });
    console.log(HEROES[h].name.padEnd(5, '　') + row.join(''));
  }
} else if (mode === 'decks') {
  // 卡组：两边各随机带 5 个兵种。看“带了某个兵种、对面没带”的一方赢了多少 —— 有没有非带不可 / 带了就亏的兵
  const n = N || 300, st = {};
  for (const k of UNIT_TYPES) st[k] = [0, 0];
  for (let i = 0; i < n; i++) {
    const r = match({ map: MAP_IDS[i % MAP_IDS.length], decks: true });
    if (r.win < 0) continue;
    for (const k of UNIT_TYPES) {
      const a = r.deckA.includes(k), b = r.deckB.includes(k);
      if (a === b) continue;
      st[k][1]++;
      if ((r.win === 0) === a) st[k][0]++;
    }
  }
  console.log(`两边各随机带 ${config.DECK_SIZE} 个兵种，共 ${n} 局。带了它、对面没带的一方的胜率：`);
  for (const k of UNIT_TYPES) console.log(`${UNITS[k].name.padEnd(4, '　')} ${pct(st[k][0] / Math.max(1, st[k][1]))}（${st[k][0]}/${st[k][1]}）`);
} else if (mode === 'cap') {
  // 部队数量上限的几种方案对比：时长、拖进加时的比例、先占瓶子的一方最后赢了多少、兵力规模
  const n = N || 80, variants = [['不限', 0, 0], ['8 + 2/瓶', 8, 2], ['10 + 2/瓶', 10, 2], ['12 + 2/瓶', 12, 2], ['固定 12', 12, 0], ['固定 16', 16, 0]];
  console.log(`每种方案 ${n} 局（随机卡组，四张地图轮着打）。电脑自己的上限放开到 40 队，只看这条规则的效果`);
  console.log('方案          平均时长  进加时  领先方胜率  队数峰值  单位峰值  顶着上限的时间');
  for (const [name, base, per] of variants) {
    config.ECON.capBase = base; config.ECON.capPerPot = per;
    let t = 0, sd = 0, lw = 0, lg = 0, ps = 0, pu = 0, cf = 0, puMax = 0;
    for (let i = 0; i < n; i++) {
      const r = match({ map: MAP_IDS[i % MAP_IDS.length], decks: true, maxSquads: 40 });
      t += r.time; if (r.sudden) sd++; ps += r.peakSq; pu += r.peakU; cf += r.capFrac; puMax = Math.max(puMax, r.peakU);
      if (r.lead >= 0 && r.win >= 0) { lg++; if (r.win === r.lead) lw++; }
    }
    console.log(`${name.padEnd(10, '　')} ${(t / n / 60).toFixed(1).padStart(5)} 分  ${pct(sd / n)}    ${pct(lw / Math.max(1, lg))}      ${(ps / n).toFixed(1).padStart(5)}    ${(pu / n).toFixed(0).padStart(4)}（最多 ${puMax}）  ${pct(cf / n)}`);
  }
} else if (mode === 'styles') {
  // 流派对流派：行（蓝）对列（红）的胜率 / 平均时长。看快攻、后期、龟缩有没有谁通吃
  const n = N || 30, ST = ['rush', 'late', 'turtle', 'mid'];
  console.log(`流派对流派，每格 ${n} 场（蓝红各半），四张地图轮着打。格子里：行的胜率 / 平均分钟`);
  console.log('        ' + ST.map(k => config.DECK_STYLES[k].padStart(9)).join(''));
  for (const a of ST) {
    let tw = 0, tg = 0;
    const row = ST.map(b => {
      let w = 0, g = 0, t = 0;
      for (let i = 0; i < n; i++) {
        const flip = i % 2 === 1, r = match({ map: MAP_IDS[i % MAP_IDS.length], styleA: flip ? b : a, styleB: flip ? a : b });
        t += r.time;
        if (r.win < 0) continue;
        g++;
        if ((r.win === 0) !== flip) w++;
      }
      if (a !== b) { tw += w; tg += g; }
      return `${pct(w / Math.max(1, g))}/${(t / n / 60).toFixed(1)}`.padStart(10);
    });
    console.log(config.DECK_STYLES[a].padEnd(4, '　') + row.join('') + '   对其它流派合计 ' + pct(tw / Math.max(1, tg)));
  }
} else if (mode === 'snowball') {
  // 滚雪球有多严重：90 秒时收入领先的一方，最后赢了多少（50% = 领先没用，100% = 先占营地就赢定了）
  const n = N || 60;
  let all = 0, allW = 0;
  for (const m of MAP_IDS) {
    let g = 0, w = 0;
    for (let i = 0; i < n; i++) { const r = match({ map: m }); if (r.lead < 0 || r.win < 0) continue; g++; if (r.win === r.lead) w++; }
    all += g; allW += w;
    console.log(`${MAPS[m].name.padEnd(5, '　')} 90 秒时收入领先的一方最后赢了 ${pct(w / Math.max(1, g))}（${w}/${g}）`);
  }
  console.log(`合计 ${pct(allW / Math.max(1, all))}（${allW}/${all}）`);
} else if (mode === 'maps') {
  for (const m of MAP_IDS) {
    const r = series(N || 20, { map: m });
    console.log(`${MAPS[m].name.padEnd(5, '　')} 蓝 ${r.w} : 红 ${r.l}  超时 ${r.t}  蓝方胜率 ${pct(r.rate)}  平均 ${(r.time / 60).toFixed(1)} 分钟  打到加时 ${r.sd}`);
  }
} else if (mode === 'campaign') {
  // 闯关的难度曲线：蓝方是「lane」里那个只会出兵的笨玩家（基础卡组、带两位英雄、不合成），打每一关
  const { AutoPilot } = await import('../src/auto.js');
  const { STAGES, BossFight } = await import('../src/campaign.js');
  const n = N || 20;
  console.log(`蓝方 = 只出兵、不指挥的玩家（基础卡组）。每关 ${n} 场`);
  STAGES.forEach((S, si) => {
    let w = 0, time = 0, bossDead = 0, seen = 0;
    for (let i = 0; i < n; i++) {
      const foe = aiParamsForRank(S.tier, DIFFICULTY[S.diff]);
      game.reset({ map: S.map, heroes: [HERO_IDS[i % HERO_IDS.length], HERO_IDS[(i + 3) % HERO_IDS.length]], heroUps: {}, heroLevel: 1, aiParams: foe, deck: config.DEFAULT_DECK, aiDeck: S.deck });
      const auto = new AutoPilot({ game }); auto.setMode('lane');
      const cb = new Commander(game, foe, 1), boss = new BossFight(game, S), base = game.world.bases[0];
      let t = 0, want = null;
      while (game.state === 'playing' && game.time < 900) {
        game.update(DT); cb.update(DT); auto.update(DT); boss.update(DT);
        if ((t += DT) < 0.5) continue;
        t = 0;
        const x = base.x + [-4.5, 0, 0, 0, 4.5][Math.floor(Math.random() * 5)], z = base.z - 5;
        const hand = game.hands[0].hand;
        if (!hand.includes(want)) want = hand[Math.floor(Math.random() * hand.length)];
        const hid = config.cardHero(want);
        if (hid) { if (game.canSummonHero(0, hid)) { const h = game.spawnHero(0, x, z, hid); if (h) auto.placed(h.squad, x, z); } continue; }
        if (!game.canBuy(0, want)) continue;
        const sq = game.spawnSquad(0, want, x, z);
        if (sq) auto.placed(sq, x, z);
      }
      if (game.world.bases[0].alive && game.state === 'over') w++;
      if (boss.unit) seen++;
      if (boss.done) bossDead++;
      time += game.time;
    }
    console.log(`  第 ${si + 1} 关 ${S.name.padEnd(6, '　')} 过关 ${pct(w / n)}   其中打倒 Boss ${bossDead} 场 / Boss 登场 ${seen} 场   平均 ${(time / n).toFixed(0)} 秒`);
  });
} else {
  // 冒烟检查
  let bad = 0;
  const ok = (cond, msg) => { if (!cond) { bad++; console.log('  ✗ ' + msg); } };
  // 闯关：每一关的 Boss 都能登场、放招不报错，打倒它就算蓝方赢
  {
    const { STAGES, BossFight } = await import('../src/campaign.js');
    for (const S of STAGES) {
      game.reset({ map: S.map, aiDeck: S.deck });
      const boss = new BossFight(game, S), step = sec => { for (let t = 0; t < sec; t += DT) { game.update(DT); boss.update(DT); } };
      ok(MAPS[S.map] && DIFFICULTY[S.diff] && config.validDeck(S.deck) && UNITS[S.boss.type], `闯关「${S.name}」：地图 / 难度 / 卡组 / Boss 兵种写错了`);
      step(S.boss.at + 1);
      const u = boss.unit;
      ok(u && u.alive && u.maxHp === S.boss.hp, `闯关「${S.name}」：Boss 没按时登场`);
      if (!u) continue;
      game.summon(0, 'sword', 5, u.x, u.z + 1); // 贴脸放一队兵，让跺脚之类的招式有人可打
      step(25);
      ok(game.state === 'playing' && isFinite(u.x) && isFinite(u.hp), `闯关「${S.name}」：Boss 放招时出了问题`);
      if (u.alive) game.kill(u, { team: 0 });
      step(0.1);
      ok(game.state === 'over' && game.world.bases[0].alive && boss.done, `闯关「${S.name}」：打倒 Boss 没有判过关`);
    }
  }
  for (const m of MAP_IDS) {
    for (const h of HERO_IDS) {
      const r = match({ map: m, heroA: h, heroB: HERO_IDS[(HERO_IDS.indexOf(h) + 3) % HERO_IDS.length] });
      ok(r.win >= 0, `${MAPS[m].name} / ${HEROES[h].name}：15 分钟没打完`);
      ok(game.units.every(u => isFinite(u.x) && isFinite(u.z) && isFinite(u.hp)), `${MAPS[m].name} / ${HEROES[h].name}：出现了 NaN`);
    }
    // 箭塔够不着任何墨水瓶的营地；营地里的坦克也够不着城堡
    game.reset({ map: m });
    for (const b of game.world.bases) {
      for (const p of game.world.pots) {
        const d = Math.hypot(p.x - b.towerX, p.z - b.towerZ) - config.WORLD.potDeployRadius;
        ok(d > config.BASE.towerRange + 1, `${MAPS[m].name}：箭塔离墨水瓶营地只有 ${d.toFixed(1)} 格`);
        const e = Math.hypot(p.x - b.x, p.z - b.z) - config.WORLD.potDeployRadius - b.radius;
        ok(e > UNITS.tank.range, `${MAPS[m].name}：营地边上的坦克够得着城堡（${e.toFixed(1)} 格）`);
      }
    }
  }
  // 联机快照：房主把每个兵种、两位新英雄打包发出去，加入者照着还原出来的应该一个不差
  {
    const host = game, guest = makeGame().game;
    host.reset({ map: 'river', heroId: 'compass', mp: { role: 'host', map: 'river', foe: { id: 'origami', up: {}, level: 1 } } });
    host.startMpHost(() => {});
    guest.world.mirror = true;
    guest.reset({ heroId: 'origami', mp: { role: 'guest', map: 'river', foe: { id: 'compass', up: {}, level: 1 } } });
    guest.startMpGuest(() => {});
    UNIT_TYPES.forEach((t, i) => { host.summon(i % 2, t, UNITS[t].count, -9 + i * 3, i % 2 ? -9 : 9); });
    host.ink = [999, 999];
    host.spawnHero(0, 0, 13);
    host.spawnHero(1, 0, -13);
    host.update(DT);
    guest.applySnapshot(host.encodeSnapshot());
    const sig = (g, flip) => g.units.map(u => `${u.id}:${flip ? 1 - u.team : u.team}:${u.type}:${u.heroId || ''}`).sort().join(',');
    ok(sig(host, false) === sig(guest, true), '联机快照：加入者还原出来的单位和房主的对不上');
    ok(guest.world.pots.length === 4, '联机快照：加入者的地图不是房主选的那张');
    host.stopMp();
    host.mp = null;
  }
  ok(!errors.length, `运行中有 ${errors.length} 条报错：${errors.slice(0, 3).join(' | ')}`);
  console.log(bad ? `有 ${bad} 项没通过` : '全部通过');
  process.exitCode = bad ? 1 : 0;
}
if (errors.length && mode !== 'check') origErr(`运行中有 ${errors.length} 条报错，例如：${errors[0]}`);
console.log(`（用时 ${((performance.now() - t0) / 1000).toFixed(1)} 秒）`);
