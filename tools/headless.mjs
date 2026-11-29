// 无界面运行环境：在 Node 里加载游戏逻辑（不渲染），给数值模拟和回归检查用。
// 用法：import { makeGame } from './headless.mjs'
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === 'three') return { url: pathToFileURL(path.join(root, 'vendor/three.module.js')).href, shortCircuit: true };
    return next(spec, ctx);
  },
});

// 什么都不做、怎么调都不报错的替身（特效、音效、木偶、贴图）
const noop = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : noop()), apply: () => noop(), construct: () => noop() });
globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => noop(), toDataURL: () => '' }) };

const warn = console.warn;
console.warn = (...a) => { if (!String(a[0]).startsWith('THREE.Material')) warn(...a); }; // 贴图留空的提示不用看

const THREE = await import('three');
const { PaperWorld } = await import('../src/world.js');
const { Game } = await import('../src/game.js');
const { Commander } = await import('../src/ai.js');
const config = await import('../src/config.js');

const maps = await import('../src/maps.js');

export { THREE, Game, Commander, config, maps };

export function makeGame() {
  const scene = new THREE.Scene();
  // 贴图全部留空（材质的 map 是 null）：不渲染就没影响
  const T = new Proxy({}, { get: (t, k) => (k === 'flags' || k === 'splats' ? [] : k === 'papers' || k === 'desks' ? {} : null) });
  const world = new PaperWorld(scene, T, { headless: true });
  const fx = noop(), sound = noop();
  const vis = noop();
  const pool = { acquire: () => vis, release() {}, upload() {} };
  const game = new Game({ scene, nav: world.nav, world, fx, sound, pool, layers: noop(), view: { rightX: 1, rightZ: 0 } });
  return { game, world };
}
