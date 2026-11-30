// 索敌回归检查：node tools/aggro.mjs
//   1 两边隔着墨水瓶站在同一个营地里，必须打起来
//   2 弓手跟着剑士去打架，不能跑到剑士前面去
import { makeGame, config } from './headless.mjs';
const { game } = makeGame();
const DT = 1 / 30;
const hpOf = team => game.units.reduce((n, u) => n + (u.alive && u.team === team && !u.isHero ? u.hp : 0), 0);
const run = (sec, each) => { for (let t = 0; t < sec; t += DT) { game.update(DT); if (each) each(); } };
const noHero = () => { for (const u of game.units) if (u.isHero) game.kill(u); };
let bad = 0;
const check = (ok, text) => { console.log((ok ? 'ok   ' : 'FAIL ') + text); if (!ok) bad++; };

for (const [type, keep] of [['sword', true], ['sword', false], ['guard', true], ['archer', true], ['cavalry', true]]) {
  for (const [px, label] of [[0, '大瓶'], [-19.5, '小瓶']]) {
    game.reset({ map: 'classic' }); noHero();
    const a = game.summon(0, type, config.UNITS[type].count, px, 8), b = game.summon(1, type, config.UNITS[type].count, px, -8);
    game.orderMove([a], px, 1.6, keep); game.orderMove([b], px, -1.6, true);
    const h0 = hpOf(0) + hpOf(1);
    run(20);
    check(hpOf(0) + hpOf(1) < h0 * 0.8, `${type} 隔着${label}对站（${keep ? '自动' : '手动走过去'}）：20 秒后总血量 ${Math.round((hpOf(0) + hpOf(1)) / h0 * 100)}%`);
  }
}

// 弓手和剑士一起去中间的瓶子，对面是一队剑士加一队弓手
game.reset({ map: 'classic' }); noHero();
const sw = game.summon(0, 'sword', config.UNITS.sword.count, -1, 9), ar = game.summon(0, 'archer', config.UNITS.archer.count, 1, 10);
const es = game.summon(1, 'sword', config.UNITS.sword.count, -1, -9), ea = game.summon(1, 'archer', config.UNITS.archer.count, 1, -10);
game.orderMove([sw, ar], 0, 1.6, true); game.orderMove([es, ea], 0, -1.6, true);
let minZ = 99, lead = 0, n = 0;
run(25, () => {
  const A = ar.units.filter(u => u.alive), S = sw.units.filter(u => u.alive);
  if (!A.length) return;
  const az = Math.min(...A.map(u => u.z));
  minZ = Math.min(minZ, az);
  if (S.length) { n++; if (az < Math.min(...S.map(u => u.z)) - 0.5) lead++; }
});
check(minZ > -3, `弓手最靠前到过 z=${minZ.toFixed(1)}（自己这边是 z>0，瓶子在 0）`);
check(lead / Math.max(1, n) < 0.15, `弓手跑到剑士前面的时间占 ${Math.round(lead / Math.max(1, n) * 100)}%`);

// 弓手被派到敌人脚下（那里有一座不会动的箭塔）：应该在射程边上停下来打，而不是走到跟前
game.reset({ map: 'plain' }); noHero();
const tw = game.summon(1, 'tower', 1, 4, -8), ar2 = game.summon(0, 'archer', config.UNITS.archer.count, 4, 6);
game.orderMove([ar2], 4, -7, true);
let near = 99;
run(14, () => { for (const u of ar2.units) if (u.alive && tw.units[0].alive) near = Math.min(near, game.edgeDist(u, tw.units[0])); });
check(near > config.UNITS.archer.range * 0.5, `弓手打箭塔时最近贴到 ${near.toFixed(1)} 格（射程 ${config.UNITS.archer.range}）`);
process.exit(bad ? 1 : 0);
