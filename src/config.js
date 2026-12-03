// 纸上战争 3D —— 全局配置。数值平衡都在这里调。

export const TEAM = { PLAYER: 0, ENEMY: 1 };

export const TEAM_INFO = [
  { name: '蓝军', main: '#3f7df2', dark: '#2557b9', light: '#a9c6ff', ink: '#1b3d8c', roof: '#2f62d6', horse: '#b07a48' },
  { name: '红军', main: '#ee574c', dark: '#b1342c', light: '#ffb6ad', ink: '#8c1d18', roof: '#c93d35', horse: '#8f5a36' },
];

// 铅笔/墨水的线稿色
export const INK = '#2b2521';

export const HAND_FONT =
  '"Hannotate SC", "HanziPen SC", "Wawati SC", "Xingkai SC", "YouYuan", "Comic Sans MS", "Chalkboard SE", "Marker Felt", "PingFang SC", "Microsoft YaHei", sans-serif';

export const WORLD = {
  playW: 48, // 战场（可通行区域）宽，x ∈ [-24, 24]
  playH: 44, // 战场深，z ∈ [-22, 22]
  paperW: 58,
  paperH: 52,
  // 城堡离中线 17.5 格：箭塔（射程 7.5）够不着任何墨水瓶的营地，营地里的坦克和弓手也够不着城堡。
  // 墨水瓶的位置、地形都跟着地图走（见 maps.js）
  basePos: [{ x: 0, z: 17.5 }, { x: 0, z: -17.5 }],
  deployRadius: 6.8, // 城堡周围可部署半径
  potDeployRadius: 4.0, // 己方墨水瓶周围可部署半径
};

export const UNIT_TYPES = ['sword', 'archer', 'cavalry', 'tank', 'guard', 'catapult', 'medic', 'mage', 'bomber', 'plane', 'balloon', 'tower', 'hut', 'eraser', 'glue', 'scout', 'giant'];
// 兵种分类（卡片上的小标签）
export const UNIT_CATS = { melee: '近战', ranged: '远程', air: '空军', siege: '攻城', support: '支援', building: '建筑', spell: '法术' };
// 克制关系（界面上显示用，和模拟里“同样墨水对冲谁赢”的结果一致）：谁克谁。被谁克由它反推
export const BEATS = {
  sword: ['archer', 'cavalry', 'catapult', 'hut', 'giant', 'scout'],
  archer: ['tank', 'plane', 'balloon'],
  cavalry: ['archer', 'catapult', 'medic', 'mage'],
  tank: ['sword', 'cavalry', 'guard', 'bomber', 'mage', 'tower', 'hut'],
  guard: ['archer', 'cavalry', 'sword', 'tower'],
  catapult: ['tower', 'hut'],
  medic: [],
  mage: ['sword', 'guard', 'archer', 'plane'],
  bomber: ['sword', 'archer', 'mage'],
  plane: ['sword', 'cavalry', 'tank', 'guard', 'catapult', 'bomber', 'giant'],
  balloon: ['hut'],
  tower: ['plane', 'balloon', 'bomber'],
  hut: [],
  eraser: ['archer', 'bomber', 'scout'],
  scout: [],
  giant: ['tower', 'hut'],
  glue: ['cavalry', 'bomber'],
};


export const beats = (a, b) => !!BEATS[a] && BEATS[a].includes(b);
export const fearedBy = t => Object.keys(BEATS).filter(k => BEATS[k].includes(t));
// 出战卡组：开局前挑 DECK_SIZE 个兵种带上场，这一局只能出这几种。
// 剑士是基础兵，必带（模拟里不带剑士的一方胜率只有一成：它是唯一便宜的主力），其余 6 个里挑 4 个
export const DECK_CORE = 'sword';
export const DECK_SIZE = 6;
export const DEFAULT_DECK = ['sword', 'archer', 'cavalry', 'tank', 'mage', 'tower'];
// 一副能用的卡组：兵种不重复、数量对、带着剑士
export function validDeck(d) {
  return Array.isArray(d) && d.length === DECK_SIZE && new Set(d).size === DECK_SIZE && d.includes(DECK_CORE) && d.every(k => UNIT_TYPES.includes(k));
}
// 卡组的流派：看带了什么、平均多少墨水。界面上显示出来，电脑也按自己卡组的流派打
//   快攻：卡便宜、出得快，前期抢瓶子、不停地压；拖到下半场就吃亏
//   后期：带着巨人、坦克这些大件，前期守着攒墨水，下半场一波推平
//   龟缩：图钉塔、折纸屋、盾兵、医疗兵，先守住再说
export const DECK_STYLES = { rush: '快攻', late: '后期', turtle: '龟缩', mid: '均衡' };
export function deckStyle(deck) {
  const d = (deck || []).filter(k => UNITS[k]);
  const avg = d.length ? d.reduce((n, k) => n + UNITS[k].cost, 0) / d.length : 0;
  const has = list => list.filter(k => d.includes(k)).length;
  const key = has(['tower', 'hut', 'guard', 'medic']) >= 3 ? 'turtle' : has(['giant', 'tank', 'balloon', 'catapult']) >= 2 && avg >= 92 ? 'late' : avg <= 76 || has(['scout', 'bomber', 'cavalry', 'plane']) >= 3 ? 'rush' : 'mid';
  return { key, name: DECK_STYLES[key], avg: Math.round(avg) };
}
// 电脑按卡组的流派调整打法（改的是敌军参数：多久来第一波、多久来一次、带多少人）
export function applyStyle(p, style) {
  p.style = style;
  if (style === 'rush') { p.firstAttack *= 0.75; p.attackInterval *= 0.8; p.attackStrength *= 0.9; p.patience *= 0.7; } // 快攻：来得早、来得勤，不等人齐
  if (style === 'late') { p.firstAttack = Math.max(p.firstAttack, ECON.doubleAt * 0.6); p.attackStrength *= 1.35; p.minAttack += 2; p.keepDefender = true; } // 后期：前面守着攒，下半场一大波
  if (style === 'turtle') { p.firstAttack *= 1.3; p.attackInterval *= 1.25; p.keepDefender = true; } // 龟缩：先守稳，出击也留人看家
  return p;
}
// 每个流派偏爱哪些卡（配卡组时的权重，没写的是 1）
const STYLE_PICK = {
  rush: { scout: 6, bomber: 4, cavalry: 4, plane: 3, glue: 2, archer: 2, giant: 0.1, tank: 0.3, catapult: 0.3, hut: 0.4 },
  late: { giant: 7, tank: 4, balloon: 3, catapult: 2, medic: 2, mage: 2, scout: 0.3, bomber: 0.4 },
  turtle: { tower: 7, hut: 5, guard: 4, medic: 4, archer: 2, catapult: 2, scout: 0.4, cavalry: 0.5 },
  mid: {},
};
// 电脑随机配一副卡组：先定流派，再按流派的偏好抽；一定带剑士和至少一个打得到空军的远程
export function randomDeck(rnd = Math.random, style = null) {
  const st = style || ['rush', 'late', 'turtle', 'mid'][Math.floor(rnd() * 4)], W = STYLE_PICK[st] || {};
  for (let tries = 0; ; tries++) {
    const pool = UNIT_TYPES.filter(k => k !== DECK_CORE), d = [DECK_CORE];
    while (d.length < DECK_SIZE) {
      let sum = 0;
      for (const k of pool) sum += W[k] === undefined ? 1 : W[k];
      let r = rnd() * sum, pick = pool[pool.length - 1];
      for (const k of pool) { r -= W[k] === undefined ? 1 : W[k]; if (r <= 0) { pick = k; break; } }
      d.push(pick);
      pool.splice(pool.indexOf(pick), 1);
    }
    const antiAir = d.includes('archer') || d.includes('mage') || d.includes('tower');
    if (antiAir && (tries > 30 || st === 'mid' || deckStyle(d).key === st)) return UNIT_TYPES.filter(k => d.includes(k));
  }
}
// 出兵快捷键（5 留给英雄）
export const UNIT_KEYS = ['1', '2', '3', '4', '6', '7', '8', '9'];

export const UNITS = {
  sword: {
    key: 'sword', cat: 'melee', name: '剑士', squadName: '剑士小队', count: 5, cost: 55, cooldown: 6, strength: 5,
    hp: 58, dmg: 10, atkInterval: 0.8, atkAnim: 0.42, hitAt: 0.5,
    range: 1.0, speed: 3.6, radius: 0.36, acquire: 6.0, spacing: 1.15,
    counters: 'archer', hint: '近战 · 克制弓手、骑兵', tip: '便宜又快，贴身冲垮弓手，也能把骑兵拽下马',
  },
  archer: {
    key: 'archer', cat: 'ranged', name: '弓手', squadName: '弓手小队', count: 4, cost: 75, cooldown: 7, strength: 5,
    hp: 42, dmg: 10, atkInterval: 1.25, atkAnim: 0.6, hitAt: 0.55,
    range: 7.5, speed: 3.1, radius: 0.34, acquire: 8.0, spacing: 1.5, projectile: 'arrow',
    counters: 'tank', hint: '远程 · 克制坦克', tip: '射程远，站定以后只在射程内开火；被近身就危险',
  },
  cavalry: {
    key: 'cavalry', cat: 'melee', name: '骑兵', squadName: '骑兵小队', count: 3, cost: 100, cooldown: 9, strength: 6,
    hp: 115, dmg: 17, atkInterval: 0.9, atkAnim: 0.45, hitAt: 0.45,
    range: 1.15, speed: 6.2, radius: 0.45, acquire: 7.0, spacing: 2.0, charge: 2.5,
    counters: 'archer', hint: '快速冲锋 · 克制弓手', tip: '跑得飞快，冲刺后的第一击伤害×2.5；怕剑士和坦克',
  },
  tank: {
    key: 'tank', cat: 'ranged', name: '纸坦克', squadName: '坦克', count: 1, cost: 125, cooldown: 16, strength: 7,
    hp: 480, dmg: 30, atkInterval: 2.4, atkAnim: 0.55, hitAt: 0.35,
    range: 8.5, speed: 1.9, radius: 0.95, acquire: 9.0, spacing: 3.2,
    projectile: 'shell', splash: 1.5, counters: 'sword', hint: '重甲溅射 · 克制剑士、骑兵', tip: '溅射炮弹，但走得慢',
  },
  // 盾兵：扛线的。弓箭、箭塔、骑兵冲锋打在盾上都要打折，自己的输出很低；怕坦克的溅射
  guard: {
    key: 'guard', cat: 'melee', name: '盾兵', squadName: '盾兵小队', count: 3, cost: 85, cooldown: 8, strength: 6,
    hp: 190, dmg: 11, atkInterval: 1.0, atkAnim: 0.45, hitAt: 0.5,
    range: 1.2, speed: 3.0, radius: 0.42, acquire: 6.0, spacing: 1.3,
    counters: 'archer', hint: '举盾扛线 · 克制弓手、骑兵，不怕箭塔', tip: '弓箭和箭塔打在盾上只有一半伤害，骑兵冲不动它；输出很低，怕坦克的溅射',
  },
  // 投石车：攻城用。射程比箭塔远、拆城堡特别快，但打不准会动的兵，被近身就完了
  catapult: {
    key: 'catapult', cat: 'siege', name: '投石车', squadName: '投石车', count: 1, cost: 130, cooldown: 18, strength: 5,
    hp: 170, dmg: 44, atkInterval: 3.6, atkAnim: 0.7, hitAt: 0.45,
    range: 10.5, speed: 1.7, radius: 0.85, acquire: 11.0, spacing: 3.0,
    projectile: 'shell', splash: 1.3, shellSpeed: 7.5, counters: 'base', hint: '攻城 · 射程比箭塔远', tip: '站在箭塔够不着的地方拆城堡；纸团飞得慢，打不中会动的兵，被骑兵近身就完了',
  },
  // 医疗兵：身边的友军持续回血（多个医疗兵不叠加），自己几乎不会打架
  medic: {
    key: 'medic', cat: 'support', name: '医疗兵', squadName: '医疗小队', count: 2, cost: 65, cooldown: 12, strength: 3,
    hp: 60, dmg: 6, atkInterval: 1.3, atkAnim: 0.5, hitAt: 0.4,
    range: 6.0, speed: 3.3, radius: 0.34, acquire: 7.0, spacing: 1.5, projectile: 'blob',
    heal: 6, healR: 3.6, counters: '', hint: '治疗 · 身边友军持续回血', tip: '跟在前排后面，3.6 格内的友军每秒回 6 点生命（不叠加）；自己很脆，要保护好',
  },
  // 钢笔法师：墨水弹落地炸一小片，专治扎堆的小兵；打得着天上的。很脆
  mage: {
    key: 'mage', cat: 'ranged', name: '法师', squadName: '钢笔法师', count: 2, cost: 95, cooldown: 11, strength: 5,
    hp: 58, dmg: 26, atkInterval: 1.8, atkAnim: 0.55, hitAt: 0.45,
    range: 6.5, speed: 3.0, radius: 0.34, acquire: 7.5, spacing: 1.6, projectile: 'blob', splash: 1.7,
    counters: 'sword', hint: '范围魔法 · 克制扎堆的小兵和空军', tip: '墨水弹落地溅一片，剑士、盾兵、爆竹兵挤在一起就一锅端，也打得着天上的；射程比弓手短，被骑兵近身就没了',
  },
  // 爆竹兵：冲进人堆把自己点了。便宜，一换多
  bomber: {
    key: 'bomber', cat: 'melee', name: '爆竹兵', squadName: '爆竹小队', count: 3, cost: 60, cooldown: 8, strength: 4,
    hp: 42, dmg: 46, atkInterval: 0.5, atkAnim: 0.3, hitAt: 0.6,
    range: 0.9, speed: 4.6, radius: 0.34, acquire: 6.5, spacing: 1.4, splash: 1.8, suicide: true,
    counters: 'sword', hint: '自爆 · 冲进人堆炸一片', tip: '贴到敌人身上就炸，一片都吃伤害，自己也没了；跑到一半被射死就白给，别往坦克和法师脸上送',
  },
  // 纸飞机：天上飞的。地面近战够不着它，山、墙、河都拦不住；只有远程、法师、图钉塔、英雄打得到
  plane: {
    key: 'plane', cat: 'air', name: '纸飞机', squadName: '纸飞机中队', count: 3, cost: 85, cooldown: 10, strength: 5,
    hp: 55, dmg: 9, atkInterval: 0.9, atkAnim: 0.4, hitAt: 0.5,
    range: 1.5, speed: 5.0, radius: 0.4, acquire: 7.0, spacing: 1.7, fly: true,
    counters: 'catapult', hint: '空军 · 地面近战打不到', tip: '直线飞过山、墙和河，俯冲啄地面上的兵；剑士、骑兵、盾兵、坦克都够不着它，但弓手、法师、图钉塔几下就能打下来。不能占墨水瓶',
  },
  // 墨水气球：慢吞吞飘向城堡和建筑，往下扔墨水弹。不理小兵
  balloon: {
    key: 'balloon', cat: 'air', name: '墨水气球', squadName: '墨水气球', count: 1, cost: 115, cooldown: 16, strength: 5,
    hp: 300, dmg: 62, atkInterval: 2.6, atkAnim: 0.6, hitAt: 0.5,
    range: 1.3, speed: 2.3, radius: 0.8, acquire: 8.0, spacing: 3.0, fly: true, siege: true,
    counters: 'base', hint: '空中攻城 · 只打城堡和建筑', tip: '飘过一切地形直奔城堡，不理会小兵，地面近战也够不着它；飞得慢，要靠弓手、法师、图钉塔或箭塔把它打下来。不能占墨水瓶',
  },
  // 图钉塔：摆在自己的部署圈里就不会动的炮台。过一阵子自己散架
  tower: {
    key: 'tower', cat: 'building', name: '图钉塔', squadName: '图钉塔', count: 1, cost: 80, cooldown: 14, strength: 5,
    hp: 440, dmg: 18, atkInterval: 1.0, atkAnim: 0.35, hitAt: 0.4,
    range: 6.5, speed: 0, radius: 0.9, acquire: 6.5, spacing: 0, projectile: 'blob', building: true, life: 60,
    counters: 'plane', hint: '建筑 · 自动开火的炮台', tip: '摆在城堡或自己的墨水瓶旁边守家，天上地下都打；不会动，60 秒后自己散架。怕投石车和坦克',
  },
  // 折纸屋：隔一会儿走出一个纸剑士
  hut: {
    key: 'hut', cat: 'building', name: '折纸屋', squadName: '折纸屋', count: 1, cost: 85, cooldown: 18, strength: 4,
    hp: 360, dmg: 0, atkInterval: 9, atkAnim: 0.3, hitAt: 0.5,
    range: 0, speed: 0, radius: 0.95, acquire: 0, spacing: 0, building: true, life: 50, spawnEvery: 6,
    counters: '', hint: '建筑 · 源源不断出纸剑士', tip: '每 6 秒走出一个剑士，自己去找最近的敌人；50 秒后散架。摆在前线的墨水瓶旁边最划算，怕投石车',
  },
  // 斥候：最便宜的一张卡。打不了架，但跑得快、出得快，开局抢瓶子、偷瓶子都靠它
  scout: {
    key: 'scout', cat: 'melee', name: '斥候', squadName: '斥候小队', count: 3, cost: 40, cooldown: 4, strength: 3,
    hp: 38, dmg: 6, atkInterval: 0.7, atkAnim: 0.36, hitAt: 0.5,
    range: 1.0, speed: 5.6, radius: 0.32, acquire: 5.0, spacing: 1.3,
    counters: '', hint: '超低费 · 跑得快，抢瓶子', tip: '40 墨水三个人，4 秒就能再出一队：开局抢瓶子、绕后偷瓶子（缴获里面攒的墨水）最划算。谁都打不过，别拿去硬拼',
  },
  // 订书机巨人：最贵的一张卡。不理小兵，一路走到敌方城堡开砸；皮极厚，要一群兵围着才啃得动
  giant: {
    key: 'giant', cat: 'siege', name: '巨人', squadName: '订书机巨人', count: 1, cost: 205, cooldown: 28, strength: 10,
    hp: 1300, dmg: 56, atkInterval: 1.6, atkAnim: 0.6, hitAt: 0.5,
    range: 1.4, speed: 1.8, radius: 0.95, acquire: 7.0, spacing: 3.2, siege: true,
    counters: 'base', hint: '大费 · 肉盾攻城，只打城堡和建筑', tip: '画出来就自己朝敌方城堡走，不理会小兵，路上有建筑就先砸建筑。皮极厚，替身后的兵挡枪；前期攒不出来，等「下半场」墨水多了再出。怕一大群剑士和纸飞机围殴',
  },
  // 法术：花墨水，点在战场上任何地方，立刻生效
  eraser: {
    key: 'eraser', cat: 'spell', name: '橡皮擦', squadName: '橡皮擦', count: 0, cost: 55, cooldown: 26, strength: 0, spell: true, icon: 'erase',
    r: 2.2, dmg: 50, maxHit: 6, hint: '法术 · 擦掉一小片', tip: '点哪擦哪：离落点最近的 6 个敌人各受 50 点伤害（对英雄和建筑减半，擦不动城堡）。弓手、爆竹兵一擦就没，法师、纸飞机和剑士能剩一口气。冷却 26 秒',
  },
  glue: {
    key: 'glue', cat: 'spell', name: '胶水', squadName: '胶水', count: 0, cost: 45, cooldown: 12, strength: 0, spell: true, icon: 'glue',
    r: 3.0, stun: 1.6, dur: 6, hint: '法术 · 粘住一片敌人', tip: '点哪粘哪：范围里的敌人先被粘住 1.6 秒，之后 6 秒走不快。拦冲锋的骑兵和爆竹兵、掩护撤退都好用；粘不住天上飞的',
  },
};

// 英雄名册。场上单位的 type 都是 'hero'，靠 heroId 区分是谁。
// 所有英雄共用「英雄经验 / 技能点」，天赋各点各的；一场只能派一位出战。
export const HERO_IDS = ['knight', 'ruler', 'tape', 'marker', 'compass', 'origami'];
export const HERO_BATTLE_XP = [0, 30, 80, 150, 240];
// 英雄成长：局外每级 +4%、战斗里每升一级 +6%；敌方英雄比玩家的低 foeLag 级。
// （原来是局外 +6%、低 4 级：英雄养起来以后三个难度都成了碾压）
// 敌方英雄没有天赋，用每级 foeHp / foeDmg 的加成顶替；它在战斗里同样吃经验、同样升级。
export const HERO_GROW = { level: 0.04, battle: 0.06, foeLag: 2, foeHp: 0.07, foeDmg: 0.06 };
// 折纸师折出来的纸兵过这么多秒就散架（免得越攒越多）
export const PAPER_LIFE = 45; // 一场战斗内升到 2/3/4/5 级所需经验

export const HEROES = {
  knight: {
    key: 'knight', name: '铅笔骑士', title: '横扫千军', role: '近战 · 范围伤害', color: '#3f7df2',
    cost: 110, strength: 10, count: 1, // 首次召唤要花墨水，阵亡后复活免费
    hp: 540, dmg: 28, atkInterval: 0.95, atkAnim: 0.5, hitAt: 0.5,
    range: 1.7, cleave: 1.8, cleaveMul: 0.32, speed: 4.0, radius: 0.62, acquire: 6.5, spacing: 0, respawn: 36,
    skills: ['erase', 'dash', 'staple'], talents: ['atk', 'hp', 'erase', 'dash', 'aura', 'reborn', 'staple'],
    passive: '横扫：普攻同时命中身前的其他敌人（38% 伤害）',
    hint: '近战英雄 · 巨型铅笔横扫',
    tip: '一次能扫到身前好几个敌人，适合带头冲锋；阵亡后过一会儿能在城堡重新召唤',
  },
  ruler: {
    key: 'ruler', name: '直尺射手', title: '百步穿杨', role: '远程 · 单体点杀', color: '#e9a21b',
    cost: 110, strength: 9, count: 1,
    hp: 340, dmg: 38, atkInterval: 1.15, atkAnim: 0.55, hitAt: 0.5,
    range: 9.0, speed: 3.9, radius: 0.5, acquire: 10.0, spacing: 0, respawn: 36, projectile: 'arrow',
    skills: ['triple', 'hop', 'rain'], talents: ['atk', 'hp', 'triple', 'hop', 'eagle', 'reborn', 'rain'],
    passive: '远程：射程 9.0，比坦克和箭塔还远，但很脆',
    hint: '远程英雄 · 射程最远',
    tip: '站在后排点杀高价值目标；被近身就用折尺跃拉开距离',
  },
  tape: {
    key: 'tape', name: '胶带盾卫', title: '纹丝不动', role: '重甲 · 护盾', color: '#7f8a99',
    cost: 120, strength: 10, count: 1,
    hp: 1000, dmg: 23, atkInterval: 1.2, atkAnim: 0.5, hitAt: 0.5,
    range: 1.6, cleave: 1.7, cleaveMul: 0.5, speed: 3.2, radius: 0.72, acquire: 6.5, spacing: 0, respawn: 38,
    skills: ['shield', 'glue', 'fortress'], talents: ['atk', 'hp', 'shield', 'glue', 'guard', 'reborn', 'fortress'],
    passive: '重甲：生命值最高的英雄，攻击很低',
    hint: '重甲英雄 · 给友军套护盾',
    tip: '顶在最前面给部队套护盾、用胶带把敌人粘在原地；自己几乎打不出伤害',
  },
  marker: {
    key: 'marker', name: '荧光军医', title: '妙笔回春', role: '治疗 · 增益', color: '#9fd43a',
    cost: 110, strength: 8, count: 1,
    hp: 400, dmg: 20, atkInterval: 0.9, atkAnim: 0.4, hitAt: 0.35,
    range: 8, speed: 3.8, radius: 0.5, acquire: 9, spacing: 0, respawn: 36, projectile: 'blob',
    skills: ['mend', 'lane', 'revive'], talents: ['atk', 'hp', 'mend', 'lane', 'regen', 'reborn', 'revive'],
    passive: '划重点：墨水弹溅到一片敌人，被划重点的敌人 4 秒内受到的伤害 +30%；激励光环：她自己每秒回 5 点生命，身边友军每秒回 4.5 点、攻速 +10%',
    hint: '治疗英雄 · 回血、加速、给敌人划重点',
    tip: '站在后排（射程 8，比弓手远）给前排放治疗、铺加速跑道；血少时把治疗放在自己脚下',
  },
  compass: {
    key: 'compass', name: '圆规游侠', title: '一针见血', role: '近战 · 单体爆发', color: '#8e6fd8',
    cost: 110, strength: 9, count: 1,
    hp: 470, dmg: 31, atkInterval: 0.8, atkAnim: 0.42, hitAt: 0.5,
    range: 1.6, cleave: 1.5, cleaveMul: 0.2, crit: 3, critMul: 2.0, speed: 4.6, radius: 0.55, acquire: 7, spacing: 0, respawn: 34,
    skills: ['spin', 'lunge', 'rings'], talents: ['atk', 'hp', 'spin', 'lunge', 'crit', 'reborn', 'rings'],
    passive: '针尖：每第 3 次普攻必定暴击（200% 伤害）；跑得最快的英雄',
    hint: '刺客英雄 · 突进点杀',
    tip: '绕开前排，用突刺扎进后排点掉弓手、投石车和敌方英雄；被围住就画个圆脱身。很脆，别顶在最前面',
  },
  origami: {
    key: 'origami', name: '折纸师', title: '撒纸成兵', role: '远程 · 召唤', color: '#f08a4b',
    cost: 115, strength: 9, count: 1,
    hp: 350, dmg: 22, atkInterval: 1.05, atkAnim: 0.5, hitAt: 0.45,
    range: 7.5, speed: 3.7, radius: 0.5, acquire: 9, spacing: 0, respawn: 36, projectile: 'plane',
    skills: ['fold', 'dart', 'cranes'], talents: ['atk', 'hp', 'fold', 'dart', 'paper', 'reborn', 'cranes'],
    passive: '折纸：普攻是飞出去的纸飞机；折出来的纸兵不花墨水，和普通剑士一样听指挥，45 秒后散架',
    hint: '召唤英雄 · 折纸兵、扔纸飞机',
    tip: '躲在后排不停地折纸兵，人越打越多；纸飞机能穿透一整排敌人。本人很脆',
  },
};

// 天赋表。atk / hp / reborn 三个英雄通用，其余是各自的技能强化、光环和大招解锁。
const T_ATK = { name: '利刃', max: 5, desc: '英雄攻击 +10%', req: 1 };
const T_HP = { name: '厚纸', max: 5, desc: '英雄生命 +12%', req: 1 };
const T_REBORN = { name: '不屈', max: 4, desc: '复活时间 -6 秒', req: 2 };
export const HERO_UP = {
  knight: {
    atk: T_ATK, hp: T_HP,
    erase: { name: '橡皮擦', max: 4, desc: '冷却 -3 秒，范围 +10%', req: 1 },
    dash: { name: '冲锋', max: 3, desc: '冲锋距离 +2', req: 1 },
    aura: { name: '鼓舞', max: 3, desc: '周围友军攻速 +6%', req: 2 },
    reborn: T_REBORN,
    staple: { name: '订书机', max: 1, desc: '解锁大招：钉住一片敌人', req: 3 },
  },
  ruler: {
    atk: T_ATK, hp: T_HP,
    triple: { name: '三连矢', max: 3, desc: '每次多射一支铅笔', req: 1 },
    hop: { name: '折尺跃', max: 3, desc: '跳跃距离 +2', req: 1 },
    eagle: { name: '鹰眼', max: 3, desc: '攻击射程 +0.5', req: 2 },
    reborn: T_REBORN,
    rain: { name: '墨雨', max: 1, desc: '解锁大招：一片铅笔雨', req: 3 },
  },
  tape: {
    atk: { ...T_ATK, max: 3 }, hp: T_HP,
    shield: { name: '胶带护盾', max: 4, desc: '护盾值 +30', req: 1 },
    glue: { name: '粘脚胶带', max: 3, desc: '胶带持续时间 +1 秒', req: 1 },
    guard: { name: '守护', max: 3, desc: '周围友军受到的伤害 -7%', req: 2 },
    reborn: T_REBORN,
    fortress: { name: '回形针要塞', max: 1, desc: '解锁大招：给周围友军套上厚护盾', req: 3 },
  },
  marker: {
    atk: { ...T_ATK, max: 3 }, hp: T_HP,
    mend: { name: '荧光标记', max: 4, desc: '治疗量 +20', req: 1 },
    lane: { name: '高亮跑道', max: 3, desc: '跑道持续时间 +1 秒', req: 1 },
    regen: { name: '医疗光环', max: 3, desc: '周围友军回血再 +1.5 / 秒', req: 2 },
    reborn: T_REBORN,
    revive: { name: '满页荧光', max: 1, desc: '解锁大招：大范围持续治疗，并给敌人划重点', req: 3 },
  },
  compass: {
    atk: T_ATK, hp: T_HP,
    spin: { name: '画圆', max: 4, desc: '冷却 -1 秒，范围 +8%', req: 1 },
    lunge: { name: '突刺', max: 3, desc: '突刺伤害 +30%', req: 1 },
    crit: { name: '针尖', max: 3, desc: '暴击伤害 +25%', req: 2 },
    reborn: T_REBORN,
    rings: { name: '同心圆', max: 1, desc: '解锁大招：三圈冲击波', req: 3 },
  },
  origami: {
    atk: { ...T_ATK, max: 3 }, hp: T_HP,
    fold: { name: '折纸兵', max: 2, desc: '每次多折一个纸兵', req: 1 },
    dart: { name: '纸飞机', max: 3, desc: '纸飞机伤害 +20%', req: 1 },
    paper: { name: '厚卡纸', max: 3, desc: '纸兵生命 +20%', req: 2 },
    reborn: T_REBORN,
    cranes: { name: '千纸鹤', max: 1, desc: '解锁大招：一群千纸鹤俯冲啄人', req: 3 },
  },
};

// 技能。r = 作用范围（瞄准圈半径）；cast = 最远施法距离（0 = 以自己为中心）；
// aim 是给敌方 AI 看的“该往哪放”。
export const SKILLS = {
  // 铅笔骑士
  erase: { name: '橡皮擦', key: 'Q', cd: 28, r: 1.9, cast: 7, aim: 'band', desc: '擦掉前方一条带子里的敌人（150% 攻击）' },
  dash: { name: '冲锋', key: 'E', cd: 13, r: 1.5, cast: 9, aim: 'charge', desc: '冲向目标点，撞开沿途的敌人并短暂眩晕' },
  staple: { name: '订书机', key: 'R', cd: 38, r: 2.6, cast: 8, aim: 'aoe', desc: '砸向目标区域（190% 攻击），把敌人钉在原地 3 秒' },
  // 直尺射手
  triple: { name: '三连矢', key: 'Q', cd: 9, r: 2.8, cast: 11, aim: 'volley', desc: '朝目标附近的敌人连射 3 支铅笔，每支 120% 攻击' },
  hop: { name: '折尺跃', key: 'E', cd: 11, r: 1.4, cast: 7, aim: 'leap', desc: '瞬间跳到目标点，3 秒内攻击速度 +60%' },
  rain: { name: '墨雨', key: 'R', cd: 28, r: 3.2, cast: 12, aim: 'aoe', desc: '目标区域下 6 秒铅笔雨：站在里面的敌人每 0.6 秒挨一下（合计 170% 攻击），走出去就不挨了' },
  // 胶带盾卫
  shield: { name: '胶带护盾', key: 'Q', cd: 12, r: 3.2, cast: 7, aim: 'mates', desc: '给目标附近的友军套上一层护盾，持续 6 秒' },
  glue: { name: '粘脚胶带', key: 'E', cd: 14, r: 2.5, cast: 8, aim: 'aoe', desc: '在目标区域贴一条胶带：上面的敌人被粘住 1 秒，之后移速减半' },
  fortress: { name: '回形针要塞', key: 'R', cd: 32, r: 5, cast: 0, aim: 'self', desc: '给自己和周围的友军套上厚护盾，持续 6 秒' },
  // 荧光军医
  mend: { name: '荧光标记', key: 'Q', cd: 8, r: 3.4, cast: 8, aim: 'mates', desc: '治疗目标附近的友军' },
  lane: { name: '高亮跑道', key: 'E', cd: 14, r: 2.2, cast: 9, aim: 'lane', desc: '画一条荧光跑道：友军踩上去移速 +35%，并持续回血' },
  revive: { name: '满页荧光', key: 'R', cd: 30, r: 5.2, cast: 9, aim: 'mates', desc: '大片荧光洒下：友军 3 秒内大量回血，敌人全部被划重点 6 秒（受伤 +30%）' },
  // 圆规游侠
  spin: { name: '画圆', key: 'Q', cd: 10, r: 2.8, cast: 0, aim: 'around', desc: '以自己为圆心转一圈，划伤周围所有敌人（150% 攻击）' },
  lunge: { name: '突刺', key: 'E', cd: 12, r: 2.0, cast: 8, aim: 'snipe', desc: '跳到目标点，扎向落点旁最近的一个敌人（240% 攻击）' },
  rings: { name: '同心圆', key: 'R', cd: 34, r: 5.4, cast: 0, aim: 'around', desc: '脚下连画三个越来越大的圆，每一圈都伤害并震晕碰到的敌人' },
  // 折纸师
  fold: { name: '折纸兵', key: 'Q', cd: 28, r: 1.6, cast: 6, aim: 'summon', desc: '在目标点折出 3 个纸剑士（不花墨水，比普通剑士薄一点，45 秒后散架）' },
  dart: { name: '纸飞机', key: 'E', cd: 10, r: 1.0, cast: 10, aim: 'band', desc: '朝目标方向掷出一架大纸飞机，穿透沿途所有敌人（170% 攻击）' },
  cranes: { name: '千纸鹤', key: 'R', cd: 30, r: 3.4, cast: 11, aim: 'aoe', desc: '一群千纸鹤俯冲 3 秒：先把范围内的敌人啄晕，再持续伤害' },
};
export const ULT_OF = id => HEROES[id].skills[2]; // 每个英雄的第三个技能是大招，要点天赋解锁

// 克制关系：剑士 > 弓手 > 坦克 > 剑士；骑兵 > 弓手，但怕剑士和坦克
// 英雄受到的伤害统一打折（0.65）——这是英雄“耐打”的主要来源
// 盾兵：弓箭和骑兵冲锋打在盾上打折，怕坦克；投石车打兵不行、谁近身都能拆了它；医疗兵谁都打不过
// 英雄受到小兵的伤害统一打折——这是英雄“耐打”的主要来源。原来是 0.65：一个英雄能单挑两倍于自己身价的兵，现在 0.8
const HERO_ARMOR = 0.8;
// 没写的格子就是 1。行 = 打人的，列 = 挨打的
export const DMG_MULT = {
  sword: { archer: 1.15, cavalry: 1.35, tank: 0.38, guard: 0.6, catapult: 1.3, medic: 1.15, mage: 1.15, giant: 1.3, hero: HERO_ARMOR },
  archer: { cavalry: 0.9, tank: 2.5, guard: 0.45, catapult: 1.2, plane: 1.5, balloon: 1.6, tower: 0.5, hut: 0.5, hero: HERO_ARMOR },
  cavalry: { sword: 0.8, archer: 1.6, tank: 0.35, guard: 0.55, catapult: 1.8, medic: 1.6, mage: 1.6, tower: 0.7, hero: HERO_ARMOR },
  tank: { sword: 1.5, cavalry: 1.35, guard: 1.5, catapult: 1.2, bomber: 1.5, tower: 1.4, hut: 1.4, hero: HERO_ARMOR }, // 溅射对挤成一团的弓手已经很疼，不再加成
  guard: { sword: 1.1, archer: 1.3, cavalry: 1.5, tank: 0.5, catapult: 1.3, medic: 1.2, tower: 1.2, hero: HERO_ARMOR },
  catapult: { sword: 0.8, archer: 0.8, cavalry: 0.6, tank: 1.3, guard: 0.7, medic: 0.8, tower: 2.6, hut: 2.6, hero: 0.6 },
  medic: { tank: 0.5, guard: 0.6, tower: 0.5, hut: 0.5, hero: HERO_ARMOR },
  scout: { tank: 0.4, guard: 0.5, giant: 0.5, hero: HERO_ARMOR },
  giant: { tower: 1.6, hut: 1.6 },
  mage: { giant: 0.6, sword: 1.3, guard: 1.4, bomber: 1.5, plane: 1.4, archer: 0.75, tank: 0.5, tower: 0.6, hut: 0.6, hero: HERO_ARMOR },
  bomber: { tank: 0.5, cavalry: 0.8, guard: 1.2, mage: 0.8, tower: 0.7, hut: 0.7, hero: 0.6 },
  plane: { giant: 1.3, tank: 1.3, catapult: 1.6, medic: 1.3, guard: 0.7, tower: 0.6, hut: 0.8, hero: HERO_ARMOR },
  balloon: { tower: 1.6, hut: 1.6 },
  tower: { tank: 0.5, guard: 0.6, plane: 1.6, balloon: 1.5, hero: HERO_ARMOR },
  hut: {},
  eraser: { giant: 0.3, tank: 0.6, guard: 0.8, tower: 0.5, hut: 0.5, hero: 0.5 },
  hero: { tank: 0.8, guard: 0.9, catapult: 1.2 },
};
export const dmgMult = (a, b) => { const r = DMG_MULT[a]; return r && r[b] !== undefined ? r[b] : 1; };

// 英雄拆城堡很慢（拆家要靠部队）：否则一个英雄单挑箭塔就能把城堡拆了
export const DMG_VS_BASE = { sword: 1, archer: 0.45, cavalry: 0.8, tank: 1.2, guard: 0.8, catapult: 2.6, medic: 0.3, mage: 0.5, bomber: 1, plane: 0.6, balloon: 2.2, tower: 0, hut: 0, eraser: 0, scout: 0.6, giant: 1.7, hero: 0.5 };

export const BASE = {
  hp: 1500, // 本体血量。总血量 = 外壳 + 本体 = 2500（和以前一样）
  shell: 1000, // 外壳（城墙 + 角楼 + 箭塔）血量：先打破外壳，本体才会掉血；外壳一破箭塔就没了
  radius: 4.3,
  towerDmg: 30,
  towerRange: 7.5, // 以箭塔自己（某座角楼）的位置算：离它远的那一侧就是突破口（对角离它 9 格，够不着）
  returnRange: 9, // 还击：正在打城堡的敌人，离城墙这么近以内箭塔一定够得着（弓手 7.5、坦克 8.5；投石车 10.5 在外面）
  towerInterval: 1.2,
  towerVsGuard: 0.5, // 盾兵举着盾，箭塔打它只有一半伤害
  towerVsHero: 1.8, // 箭塔优先射英雄，而且对英雄更疼：近战英雄在塔下硬扛二十来秒就得撤
  lastStand: 0.35, // 城堡血量低于这个比例时箭塔射速加快
};

// 手牌和运气：卡组里的卡（6 张兵种卡 + 最多 2 张英雄卡）洗成一摞，手里一次只有 hand 张，出一张补一张。
//   gold：补进来的兵种卡有这么大概率是金卡——打出来直接是二星（拿去合成就多升一星）
//   reroll：「转运」花这么多墨水，把手牌全部换掉重抽
//   heroes：一局最多带几位英雄（同一时刻场上只有一位；这位倒下了，另一位的卡马上就能抽到）
export const LUCK = { hand: 4, gold: 0.12, reroll: 20, heroes: 2 };
export const heroCard = id => 'hero:' + id;
export const cardHero = card => (typeof card === 'string' && card.startsWith('hero:') ? card.slice(5) : null);

// 合成：把一张卡拖到场上同兵种的队伍身上（在哪都行，不用在部署圈里），不新出一队，而是让那一队升一星。
// 升星不只是加数值：每个兵种会「进化」出一个新本事（mods），二星学会、三星更强。
// hp / dmg：各星级的生命、攻击倍数；size：个头；lucky：好运——有这么大概率一次连升两星
export const STAR_MAX = 3;
export const STAR = { hp: [1, 1.75, 2.4], dmg: [1, 1.55, 2.0], size: [1, 1.3, 1.6], lucky: 0.15 };
export const EVO = {
  sword: { name: '双刀客', desc: '每一刀横扫目标身边的敌人', mods: () => [{ sweep: 0.9 }, { sweep: 1.4 }] },
  archer: { name: '连弩手', desc: '每次多射一个目标（半伤，三星多射两个）', mods: () => [{ multi: 2 }, { multi: 3 }] },
  cavalry: { name: '重骑兵', desc: '冲锋更狠，还会把目标撞晕', mods: T => [{ chargeStun: 0.8, charge: T.charge * 1.3, dmg: T.dmg * 1.9 }, { chargeStun: 1.3, charge: T.charge * 1.6, dmg: T.dmg * 2.6 }] },
  tank: { name: '重型坦克', desc: '炮弹炸开的范围更大', mods: T => [{ splash: T.splash * 1.35 }, { splash: T.splash * 1.7 }] },
  guard: { name: '铁壁', desc: '近身打它的敌人会被反伤', mods: () => [{ thorns: 0.35 }, { thorns: 0.55 }] },
  catapult: { name: '巨型投石车', desc: '射程更远、砸得更开', mods: T => [{ range: T.range + 1.5, acquire: T.acquire + 1.5, splash: T.splash * 1.3 }, { range: T.range + 3, acquire: T.acquire + 3, splash: T.splash * 1.5 }] },
  medic: { name: '军医长', desc: '治疗更快、范围更大', mods: T => [{ heal: T.heal * 1.7, healR: T.healR + 1 }, { heal: T.heal * 2.0, healR: T.healR + 2 }] },
  mage: { name: '大法师', desc: '被墨水弹溅到的敌人几秒内更挨打', mods: T => [{ mark: 2.5 }, { mark: 4, splash: T.splash * 1.4 }] },
  bomber: { name: '大爆竹', desc: '炸得更开', mods: T => [{ splash: T.splash * 1.4 }, { splash: T.splash * 1.8 }] },
  plane: { name: '王牌机', desc: '每第二下暴击（三星暴击更狠）', mods: () => [{ crit: 2, critMul: 2.0 }, { crit: 2, critMul: 2.3 }] },
  balloon: { name: '炸弹气球', desc: '被打下来时在地上炸一片', mods: T => [{ deathBoom: { r: 2.6, dmg: T.dmg } }, { deathBoom: { r: 3.2, dmg: T.dmg * 1.8 } }] },
  tower: { name: '连发塔', desc: '同时多打一个目标（半伤，三星多打两个），合成时重新计时', mods: () => [{ multi: 2 }, { multi: 3 }] },
  hut: { name: '兵营', desc: '出纸剑士更快，合成时重新计时', mods: () => [{ spawnEvery: 4 }, { spawnEvery: 3 }] },
  scout: { name: '游骑兵', desc: '有一定几率闪开攻击', mods: () => [{ dodge: 0.35 }, { dodge: 0.45 }] },
  giant: { name: '震地巨人', desc: '每一锤震晕身边的敌人', mods: () => [{ sweep: 2.2, sweepStun: 0.4 }, { sweep: 2.8, sweepStun: 0.7 }] },
};
// 某个兵种升到 star 星时的数值表
export function evoStats(type, star) {
  const T = UNITS[type];
  if (star <= 1 || !EVO[type]) return T;
  return { ...T, dmg: T.dmg * STAR.dmg[star - 1], ...EVO[type].mods(T)[star - 2] };
}

// 潜行 / 偷袭：选中部队按 T 开关。潜行的人移动变慢，敌人要贴得很近才发现得了，箭塔看不见；
// 从隐匿中打出的第一击伤害翻倍（偷袭），出手或挨打后暴露一段时间，之后自动重新隐匿
export const SNEAK = {
  speed: 0.8, // 潜行时的移动速度
  reveal: 2.2, // 敌人贴到这个距离（边缘到边缘）才会发现潜行的人
  bonus: 2, // 偷袭第一击的伤害倍数
  expose: 6, // 出手或挨打后暴露多少秒；过了自动重新隐匿
  window: 0.45, // 第一击之后这么久以内，同队跟上的几击也算偷袭（一轮齐射都翻倍）
};

export const ECON = {
  startInk: 100,
  baseIncome: 3,
  potIncome: 1.6,
  richIncome: 2.6, // 大墨水瓶（地图正中间那个）：收入更高，值得抢
  // 部队数量上限（两边一样）：最多 capBase 队，每占一个墨水瓶 +capPerPot 队。capBase = 0 表示不限。
  // 建筑、英雄、法术、限时的纸兵不占名额
  capBase: 0,
  capPerPot: 2,
  // 翻盘用的两条规则（两边一样）：
  // 1) 瓶子越多，每个给得越少：手里收入最高的瓶子按 100% 算，第二个 80%，第三个 60%……先占满的一方领先不了那么多
  potFalloff: [1, 0.8, 0.6, 0.45, 0.35],
  // 2) 瓶子被占着的时候会慢慢攒下一笔墨水（每秒 stashRate，最多 stashMax）；对手把它抢过去，这笔墨水归对手。
  //    落后的一方偷一个瓶子就能回一大口血，占得越久的瓶子越值得偷
  stashRate: 0.6,
  stashMax: 70,
  capRadius: 3.4,
  capTime: 4,
  // 最后一分钟：加时赛前的 60 秒起，双方每秒各多 rushBonus 墨水——收尾阶段兵出得飞快。
  // 是“各加一样多”而不是“各自翻倍”：模拟里按比例翻倍会把领先方的优势也翻倍（领先方最终胜率 58% → 64%），
  // 各加一样多则两边差距不变、落后方相对追近
  // 4:00 开始（「下半场」）：前期快攻的卡组要在这之前打出优势，大费的卡组熬到这里才出得动巨人和坦克
  doubleAt: 240,
  rushBonus: 4,
  // 加时赛：对局超过这个秒数后墨水开始干涸，双方城堡每秒失去最大生命的 suddenDps（避免无限僵局）
  suddenDeath: 420,
  homeR: 10, homeBonus: 1.2, // 守方优势：离自己城堡这么近的部队，伤害乘这么多（领先的一方推过来要付出代价）
  suddenDps: 0.006,
};

// 战斗内科技（用墨水买，双方都能买）
export const TECHS = {
  atk: { name: '磨尖铅笔', desc: '全军攻击', per: '+15%', costs: [150, 280], icon: 'atk' },
  hp: { name: '加厚卡纸', desc: '全军生命', per: '+15%', costs: [150, 280], icon: 'hp' },
  spd: { name: '行军鼓', desc: '全军移速', per: '+12%', costs: [120, 220], icon: 'spd' },
};

// 难度。墨水规则两边完全一样（收入、墨水瓶、英雄和科技的价钱都相同），
// 难度只改变敌军的打法：决策多快、第一次多久来、多久来一次、带多少人、多会针对你的兵种。
export const DIFFICULTY = {
  easy: {
    name: '简单', theme: 'easy', think: 3.2, attackStrength: 13, minAttack: 5,
    attackInterval: 160, relaunch: 40, firstAttack: 190, maxSquads: 5, counter: 0.2, keepDefender: true, patience: 0, homeGuard: 0, heroAfter: 150,
    rankWin: 10, rankLoss: 10, heroXp: 1,
  },
  normal: {
    name: '普通', theme: 'normal', think: 1.5, attackStrength: 11, minAttack: 6,
    attackInterval: 100, relaunch: 26, firstAttack: 115, maxSquads: 10, counter: 0.6, keepDefender: true, patience: 0.45, homeGuard: 0, heroAfter: 70,
    rankWin: 18, rankLoss: 6, heroXp: 1.5,
  },
  hard: {
    name: '困难', theme: 'hard', think: 0.9, attackStrength: 10, minAttack: 8,
    attackInterval: 50, relaunch: 14, firstAttack: 55, maxSquads: 18, counter: 1.0, keepDefender: false, hero: true, patience: 0.7, homeGuard: 0,
    rankWin: 30, rankLoss: 2, heroXp: 2,
  },
};

// 每个难度一套战场背景：纸张 + 桌面 + 灯光
export const THEMES = {
  easy: {
    key: 'easy', title: '课堂草稿纸 · 木桌', paper: 'grid', desk: 'wood',
    bg: '#2a1c11', hemi: ['#fff4e0', '#b9a68a', 1.9], sun: ['#fff1d6', 1.55],
  },
  normal: {
    key: 'normal', title: '横线作业本 · 绿色切割垫', paper: 'ruled', desk: 'mat',
    bg: '#14302a', hemi: ['#f4f8ff', '#7fae9c', 1.95], sun: ['#fff7ea', 1.5],
  },
  hard: {
    key: 'hard', title: '牛皮作战图 · 深色书桌', paper: 'kraft', desk: 'dark',
    bg: '#111317', hemi: ['#d6dded', '#4b4c56', 1.8], sun: ['#ffd6a0', 1.75],
  },
};

// 军衔：积分门槛。军衔越高，敌军越强
export const RANKS = [
  ['列兵', 0], ['上等兵', 30], ['下士', 80], ['中士', 150], ['上士', 240],
  ['少尉', 350], ['中尉', 480], ['上尉', 630], ['少校', 800], ['中校', 1000],
  ['上校', 1250], ['大校', 1550], ['少将', 1900], ['中将', 2300], ['上将', 2800],
].map(([name, pts]) => ({ name, pts }));

// 军衔徽章画法：士兵/军士用 V 形臂章，尉官用横杠，校官/将官用星
export function rankInsignia(tier) {
  if (tier <= 1) return { kind: 'chevron', n: tier + 1 };
  if (tier <= 4) return { kind: 'chevron', n: tier + 1, rocker: true };
  if (tier <= 7) return { kind: 'bar', n: tier - 4 };
  if (tier <= 11) return { kind: 'star', n: tier - 7 };
  return { kind: 'star', n: tier - 11, big: true };
}

// 敌军打法 = 难度 + 军衔。军衔只让敌军打得更勤、更准、更会出克制你的兵，
// 以及到了高军衔买科技、派英雄 —— 不给它多一分墨水。
export function aiParamsForRank(tier, diff) {
  const t = Math.max(0, tier || 0);
  // 困难难度和上士以上：每次出击派一队潜行绕到侧翼偷袭
  const sneak = !!diff.hero || t >= 4;
  return {
    diffKey: diff.theme,
    name: diff.name,
    think: diff.think * (1 - 0.02 * t),
    attackStrength: diff.attackStrength * (1 - 0.03 * t),
    // 老家常驻的守军数量（出去占墨水瓶的兵至少留几队在家）。
    // 实测这条帮倒忙：敌军晚一步占瓶，瓶子就全让给玩家，经济直接落后 —— 所以各难度都是 0
    homeGuard: diff.homeGuard,
    minAttack: diff.minAttack,
    attackInterval: diff.attackInterval * (1 - 0.025 * t),
    relaunch: diff.relaunch * (1 - 0.03 * t),
    firstAttack: diff.firstAttack * (1 - 0.03 * t),
    maxSquads: diff.maxSquads + Math.floor(t / 2),
    counter: Math.min(1.4, diff.counter + 0.06 * t),
    keepDefender: diff.keepDefender && t < 8,
    // 定时进攻也要看对面的家底：自己的兵力不到对方的这个比例就先忍着（简单难度不管这个）
    patience: Math.min(0.9, diff.patience + 0.02 * t),
    tech: diff.hero || t >= 5, // 困难难度和少尉以上会买科技（花它自己的墨水）
    hero: true, // 每个难度的敌军都会派英雄（花它自己的墨水）
    heroAfter: (diff.heroAfter || 0) * Math.max(0.3, 1 - 0.08 * t), // 开局多少秒以后才开始攒钱召唤：简单 150 秒、普通 70 秒、困难一开局就攒
    heroLevel: Math.max(0, t - 5),
    focusHero: !!diff.hero || t >= 6, // 会集火玩家的英雄
    sneak,
    heroPool: t >= 6 ? HERO_IDS : t >= 3 ? ['knight', 'ruler', 'tape', 'marker'] : ['knight', 'ruler'], // 军衔越高，敌方换的英雄越多
  };
}

// 小游戏奖励冷却、首次出现时间
export const MINI = { firstAt: 30, cooldown: 50, buffs: { ranged: 45 } };
