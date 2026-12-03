// 存档与成长数值：军衔、英雄经验，都放在浏览器 localStorage 里。
import { RANKS, HERO_UP, HERO_IDS, DEFAULT_DECK, validDeck, UNIT_TYPES } from './config.js';
import { MAPS } from './maps.js';

const KEY = 'paper-war-3d-save';
export const HERO_MAX_LEVEL = 20;

const blankUp = () => {
  const o = {};
  for (const id of HERO_IDS) {
    o[id] = {};
    for (const k of Object.keys(HERO_UP[id])) o[id][k] = 0;
  }
  return o;
};

const defaults = () => ({
  v: 3,
  rank: 0, // 军衔积分
  heroXp: 0, // 英雄累计经验（所有英雄共用）
  up: blankUp(), // 天赋：每个英雄一份
  hero: 'knight', // 出战英雄（带了两位时是第一位）
  heroes: ['knight'], // 这一局带的英雄卡：0～2 位
  played: Object.fromEntries(HERO_IDS.map(id => [id, 0])), // 每个英雄打了几局
  deck: DEFAULT_DECK.slice(), // 出战卡组
  map: 'classic', // 上次选的地图（'random' = 每局随机）
  games: 0,
  wins: 0,
  mgPlayed: 0,
  sfx: true,
  music: true,
  shake: true,
  hints: true,
  stage: 0, // 闯关：已经打过了几关
  manual: false, // 手动指挥（关 = 兵放下去就自己打）
});

// 一份全新的存档（设置里「清空存档」用）
export function freshSave() { return defaults(); }

export function loadSave() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaults();
    const d = JSON.parse(raw);
    const s = defaults();
    if (Number.isFinite(d.rank)) s.rank = Math.max(0, d.rank);
    if (Number.isFinite(d.heroXp)) s.heroXp = Math.max(0, d.heroXp);
    // v2 及更早只有铅笔骑士，天赋是平铺的；按英雄分开放之后老进度原样算在铅笔骑士名下
    const src = d.up && d.up.knight && typeof d.up.knight === 'object' ? d.up : { knight: d.up || {} };
    for (const id of HERO_IDS) {
      const from = src[id] || {};
      for (const k of Object.keys(HERO_UP[id])) {
        if (Number.isFinite(from[k])) s.up[id][k] = Math.min(HERO_UP[id][k].max, Math.max(0, from[k] | 0));
      }
    }
    if (HERO_IDS.includes(d.hero)) s.hero = d.hero;
    // 老存档没有 heroes：就带原来出战的那一位
    s.heroes = Array.isArray(d.heroes) ? [...new Set(d.heroes.filter(id => HERO_IDS.includes(id)))].slice(0, 2) : [s.hero];
    if (s.heroes.length) s.hero = s.heroes[0];
    if (MAPS[d.map] || d.map === 'random') s.map = d.map;
    if (validDeck(d.deck)) s.deck = UNIT_TYPES.filter(k => d.deck.includes(k));
    if (d.played) for (const id of HERO_IDS) if (Number.isFinite(d.played[id])) s.played[id] = d.played[id];
    if (Number.isFinite(d.stage)) s.stage = Math.max(0, d.stage | 0);
    if (Number.isFinite(d.games)) s.games = d.games;
    if (Number.isFinite(d.wins)) s.wins = d.wins;
    if (Number.isFinite(d.mgPlayed)) s.mgPlayed = d.mgPlayed;
    for (const k of ['sfx', 'music', 'shake', 'hints', 'manual']) if (typeof d[k] === 'boolean') s[k] = d[k];
    return s;
  } catch (e) {
    return defaults();
  }
}

export function writeSave(s) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { /* 隐私模式下存不了就算了 */ }
}

// 积分 → 军衔
export function rankOf(pts) {
  let tier = 0;
  for (let i = 0; i < RANKS.length; i++) if (pts >= RANKS[i].pts) tier = i;
  const cur = RANKS[tier].pts;
  const next = tier + 1 < RANKS.length ? RANKS[tier + 1].pts : null;
  return {
    tier,
    name: RANKS[tier].name,
    cur,
    next,
    frac: next === null ? 1 : (pts - cur) / (next - cur),
    max: next === null,
  };
}

// 达到 level 级所需的累计经验：2 级 60，3 级 180，4 级 360，5 级 600 …
export function heroXpFor(level) { return 30 * level * (level - 1); }

export function heroLevel(xp) {
  let l = 1;
  while (l < HERO_MAX_LEVEL && xp >= heroXpFor(l + 1)) l++;
  return l;
}

// 某个英雄已经点掉的天赋点数；不传 id 就是全部英雄
export function talentSpent(save, id) {
  let spent = 0;
  for (const h of id ? [id] : HERO_IDS) for (const k of Object.keys(save.up[h])) spent += save.up[h][k];
  return spent;
}

// 可用技能点：每升 1 级 +1，开局送 1 点
export function heroPoints(save) {
  return heroLevel(save.heroXp) + 1 - talentSpent(save);
}
