// 入口：搭好渲染器、灯光和各个模块，然后跑主循环。
// 这里还负责：主题（难度 → 背景）、存档结算（军衔 / 英雄经验）、小游戏奖励。
import * as THREE from 'three';
import { makeTextures } from './art.js';
import { PaperWorld } from './world.js';
import { Game } from './game.js';
import { Commander } from './ai.js';
import { FX } from './fx.js';
import { Sound } from './audio.js';
import { InputController, HOME_Z } from './input.js';
import { UI } from './ui.js';
import { Screens } from './screens.js';
import { Mp } from './mp.js';
import { AutoPilot } from './auto.js';
import { UnitRenderer, UnitLayers, setUnitScale } from './units.js';
import { DIFFICULTY, THEMES, HERO_GROW, DEFAULT_DECK, validDeck, randomDeck, deckStyle, applyStyle, aiParamsForRank } from './config.js';
import { loadSave, writeSave, freshSave, rankOf, heroLevel } from './save.js';
import { MAPS, MAP_IDS } from './maps.js';
import { STAGES, BossFight } from './campaign.js';

const $ = id => document.getElementById(id);
const hide = (id, on) => $(id).classList.toggle('hidden', on);

function boot() {
  const canvas = $('scene');
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  } catch (err) {
    $('loading').innerHTML = '<b>浏览器无法启动 WebGL</b><br><br>请换用最新版的 Chrome / Edge / Safari 再试';
    return;
  }
  // 触屏设备（手机、平板）：画面分辨率和阴影贴图都降一档，省电、不卡
  const touchDevice = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, touchDevice ? 1.5 : 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#14302a');
  const camera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 1, 500);

  // 灯光：一盏台灯 + 天光（颜色和强度随主题变化）
  const hemi = new THREE.HemisphereLight('#f4f8ff', '#7fae9c', 1.95);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#fff7ea', 1.5);
  sun.position.set(-28, 46, 24);
  sun.castShadow = true;
  sun.shadow.mapSize.set(touchDevice ? 1024 : 2048, touchDevice ? 1024 : 2048);
  const sc = sun.shadow.camera;
  sc.left = -42; sc.right = 42; sc.top = 40; sc.bottom = -40; sc.near = 5; sc.far = 150;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);

  const T = makeTextures();
  const save0 = loadSave();
  const world = new PaperWorld(scene, T, { map: save0.map });
  const fx = new FX(scene, T);
  const sound = new Sound();
  const pool = new UnitRenderer(scene, T);
  const layers = new UnitLayers(scene, T);
  const view = { pos: new THREE.Vector3(), rightX: 1, rightZ: 0, stretch: 1 };
  const game = new Game({ scene, nav: world.nav, world, fx, sound, pool, layers, view });

  const app = {
    renderer, scene, camera, view, game, world, nav: world.nav, fx, sound, pool, layers, tex: T,
    state: 'menu', time: 0, diff: 'normal', save: save0, lastHeroUp: false,
    stage: null, boss: null, // 闯关：正在打第几关（从 0 数）和这一关的 Boss
  };

  /* ---------- 主题：换难度就换纸张、桌面和灯光 ---------- */
  app.setTheme = key => {
    const th = THEMES[key] || THEMES.normal;
    world.setTheme(th);
    hemi.color.set(th.hemi[0]);
    hemi.groundColor.set(th.hemi[1]);
    hemi.intensity = th.hemi[2];
    sun.color.set(th.sun[0]);
    sun.intensity = th.sun[1];
    scene.background.set(th.bg);
    document.body.dataset.theme = th.key;
  };

  app.saveNow = () => writeSave(app.save);

  /* ---------- 地图：主页上选，身后的战场立刻换；选「随机」就每局抽一张 ---------- */
  app.setMap = key => {
    app.save.map = MAPS[key] || key === 'random' ? key : 'classic';
    app.saveNow();
    if (MAPS[key] && app.state === 'menu') { world.loadMap(key); game.reset(); }
    if (app.screens) app.screens.refresh();
  };
  app.pickMap = () => (MAPS[app.save.map] ? app.save.map : MAP_IDS[Math.floor(Math.random() * MAP_IDS.length)]);

  /* ---------- 设置（保存在存档里） ---------- */
  app.applySettings = () => {
    const save = app.save;
    app.sound.setSfx(save.sfx);
    app.sound.setMusic(save.music);
    app.fx.shakeOn = save.shake;
    $('btnSound').classList.toggle('off', !save.sfx);
    $('btnMusic').classList.toggle('off', !save.music);
  };
  app.resetSave = () => {
    app.save = freshSave();
    app.saveNow();
    app.applySettings();
    ui.setDiff(app.diff);
    ui.refreshHeroCard();
    ui.refreshMeta();
  };

  /* ---------- 开局 / 回菜单 ---------- */
  // opts.mp：联机对局 { role: 'host' | 'guest', towers, foe }。不传就是打电脑
  app.startGame = (opts = {}) => {
    const mp = opts.mp || null;
    // opts.stage：闯关的第几关（从 0 数）。地图、敌军难度和卡组都按这一关的来，不看主页上选的
    const stage = mp ? null : STAGES[opts.stage] || null;
    const diffKey = stage ? stage.diff : ui.diff;
    const diff = DIFFICULTY[diffKey] || DIFFICULTY.normal;
    const tier = stage ? stage.tier : rankOf(app.save.rank).tier;
    const params = aiParamsForRank(tier, diff);
    // 敌方英雄的等级跟着玩家的英雄走（低 HERO_GROW.foeLag 级）：否则玩家养了英雄之后，敌方的英雄就成了送经验的
    params.heroLevel = Math.max(params.heroLevel, heroLevel(app.save.heroXp) - HERO_GROW.foeLag);
    app.diff = diffKey;
    app.stage = stage ? opts.stage : null;
    app.lastHeroUp = false;
    // 电脑的卡组和打法：每局随机配一副（简单难度固定用基础卡组），再按卡组的流派调整打法
    const aiDeck = stage ? stage.deck : randomDeck();
    applyStyle(params, deckStyle(aiDeck).key);
    // 出战英雄 + 他的天赋
    const heroId = app.save.hero;
    // 联机的加入者看到的是镜像的世界（自己的城堡在下方、是蓝色），镜头跟着转 180°
    app.world.mirror = !!mp && mp.role === 'guest';
    game.reset({ heroId, heroUp: app.save.up[heroId], heroLevel: heroLevel(app.save.heroXp), aiParams: params, mp, map: mp ? mp.map : stage ? stage.map : app.pickMap(),
      // 单机：带的英雄卡（0～2 位）洗进手牌里；联机还是老规矩，一位英雄随时能召唤
      heroes: app.save.heroes, heroUps: app.save.up,
      // 卡组：自己的从存档里拿；电脑的每局随机配一副（简单难度固定用基础卡组）
      deck: validDeck(app.save.deck) ? app.save.deck : DEFAULT_DECK, aiDeck });
    app.ai = new Commander(game, params);
    app.boss = stage ? new BossFight(game, stage) : null;
    app.heroBot = new Commander(game, params, 0); // 只借它「英雄自己放技能」那一段，不让它出兵、不让它指挥
    // 联机的房主：对面那个人只出牌，他的兵怎么走、英雄怎么放技能，也在这边替他算（规则和自己这边一模一样）
    app.autoFoe = app.heroBotFoe = null;
    game.onRemotePlaced = null;
    game.foeLanes = null;
    if (mp && mp.role === 'host') {
      app.autoFoe = new AutoPilot(app, 1);
      app.autoFoe.setMode('lane');
      app.heroBotFoe = new Commander(game, params, 1);
      game.onRemotePlaced = (s, x, z) => app.autoFoe.placed(s, x, z);
    }
    app.setTheme((stage && stage.theme) || diffKey);
    app.state = 'playing';
    app.input.startGame();
    // 自动指挥：触屏默认开着（占城），用鼠标的默认手动
    // 默认「分路」：兵放下去就自己打。设置里打开「手动指挥」才是以前那样自己选、自己点
    ui.setAuto(mp || !app.save.manual ? 'lane' : touchDevice ? 'capture' : 'manual', true); // 联机一律是放下就自己打
    app.input.cam.flip = app.world.mirror ? Math.PI : 0;
    if (app.world.mirror) app.input.cam.dtz = -app.input.homeZ(); // 镜头一开始稍微偏向对面
    // 联机对局不能暂停、没有课间小游戏
    $('btnMini').classList.toggle('hidden', !!mp);
    $('btnPause').classList.toggle('nomp', !!mp);
    if (mp && mp.role === 'host') ensureHeartbeat();
    for (const id of ['minigame', 'paused']) hide(id, true);
    $('btnPause').classList.remove('paused');
    $('book').classList.add('hidden');
    app.screens.pausedByBook = false;
    hide('hud', false);
    ui.onGameStart(mp);
  };

  app.backToMenu = () => {
    if (app.mp) app.mp.stopGame();
    // 不在房间里了（或者成了房主）：世界恢复成正常摆法，蓝军在下方
    if (!(app.mp && app.mp.inRoom && app.mp.net.role === 'guest')) app.world.mirror = false;
    game.reset();
    app.boss = null;
    app.stage = null;
    app.state = 'menu';
    app.input.menuMode = true;
    app.input.stopPlacement();
    app.input.stopCast();
    for (const id of ['minigame', 'paused', 'hud']) hide(id, true);
    $('btnPause').classList.remove('paused');
    app.screens.pausedByBook = false;
    app.screens.open(app.mp && app.mp.inRoom ? 'room' : 'home', 'menu'); // 联机打完回到房间
    ui.refreshMeta();
  };

  /* ---------- 小游戏奖励 ---------- */
  app.applyMiniReward = r => {
    const d = DIFFICULTY[app.diff], save = app.save;
    game.ink[0] = Math.min(9999, game.ink[0] + (r.ink || 0));
    if (r.buff && r.buff.ranged) game.buffRanged = r.buff.ranged;
    const before = heroLevel(save.heroXp);
    const gained = Math.round((r.xp || 0) * d.heroXp);
    save.heroXp += gained;
    save.mgPlayed++;
    app.saveNow();
    app.lastHeroUp = heroLevel(save.heroXp) > before;
    if (app.lastHeroUp) app.sound.play('levelup');
    ui.refreshMeta();
    return gained;
  };

  /* ---------- 结算：军衔、英雄经验（难度越高，赢一次军衔加得越多） ---------- */
  const onGameOver = win => {
    // 联机对局：不计军衔和英雄经验，房主把结果告诉对面
    if (app.mp && app.mp.active) {
      app.mp.gameOver(win ? 0 : 1);
      setTimeout(() => ui.showGameOver({ win, rewards: { mp: true } }), 2000);
      return;
    }
    const d = DIFFICULTY[app.diff], save = app.save;
    const before = rankOf(save.rank), ptsBefore = save.rank;
    const campaign = app.stage !== null;
    // 闯关不动军衔：过了这一关就解锁下一关
    if (campaign) { if (win) save.stage = Math.max(save.stage, app.stage + 1); }
    // 赢：加分（速胜再 +5）；输：扣分，但不低于 0。难度越高，赢得越多、输得越少
    else save.rank = Math.max(0, save.rank + (win ? d.rankWin + (game.time < 240 ? 5 : 0) : -d.rankLoss));
    const after = rankOf(save.rank);
    const heroBefore = heroLevel(save.heroXp);
    const heroXp = Math.round(game.heroBattle.xp * d.heroXp) + (win ? 15 : 5);
    save.heroXp += heroXp;
    save.games++;
    if (win) save.wins++;
    save.played[game.heroId] = (save.played[game.heroId] || 0) + 1;
    app.saveNow();
    const rewards = {
      stage: campaign ? app.stage : null,
      rankDelta: save.rank - ptsBefore,
      rankUp: after.tier > before.tier,
      rankDown: after.tier < before.tier,
      before, after, heroXp,
      heroUp: heroLevel(save.heroXp) > heroBefore,
      heroLevel: heroLevel(save.heroXp),
    };
    setTimeout(() => ui.showGameOver({ win, rewards }), 2000);
  };

  app.auto = new AutoPilot(app);
  app.input = new InputController(app);
  const ui = app.ui = new UI(app);
  const uiOn = game.on;
  game.on = (name, data) => {
    if (name === 'gameover') onGameOver(data.winner === 0);
    else uiOn(name, data);
  };
  app.ai = new Commander(game, aiParamsForRank(rankOf(app.save.rank).tier, DIFFICULTY.normal));
  ui.setDiff('normal');
  app.applySettings();
  const screens = app.screens = new Screens(app);
  screens.open('home', 'menu');
  app.mp = new Mp(app); // 联机：房间、对局推进都在这里
  window.__pw = app; // 方便在控制台里调试

  // 界面整体缩放：界面是按 1080×620 以上的窗口排的，屏幕小（手机横屏）就等比缩小，排版不变
  const fitUi = () => {
    // 竖屏（手机竖着拿）：界面换成上下排的版式，按 620×1000 排
    const portrait = window.innerWidth / window.innerHeight < 0.8;
    document.body.classList.toggle('portrait', portrait);
    app.uiScale = portrait ? Math.max(0.45, Math.min(1, window.innerWidth / 620, window.innerHeight / 1000)) : Math.max(0.45, Math.min(1, window.innerWidth / 1080, window.innerHeight / 620));
    // 屏幕小的时候兵画大一号，不然点不中、也看不清
    setUnitScale(portrait && window.innerWidth < 700 ? 1.55 : app.uiScale < 0.8 ? 1.25 : 1);
    const st = document.documentElement.style;
    st.setProperty('--ui', app.uiScale.toFixed(3));
    // 手机浏览器里 100vh 把地址栏、工具栏也算进去，比真正看得见的高：界面的宽高一律用实际量到的窗口大小
    st.setProperty('--vw', window.innerWidth + 'px');
    st.setProperty('--vh', window.innerHeight + 'px');
    document.body.classList.toggle('touch', touchDevice);
  };
  fitUi();
  window.addEventListener('resize', fitUi);
  window.addEventListener('orientationchange', () => setTimeout(fitUi, 250));
  if (window.visualViewport) window.visualViewport.addEventListener('resize', fitUi);
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    app.input.onResize();
  });
  // 切走标签页时自动暂停
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && app.state === 'playing') ui.togglePause();
  });
  window.addEventListener('pointerdown', () => sound.unlock(), { once: true });

  let last = performance.now();
  function update(dt) {
    app.time += dt;
    app.input.update(dt);
    if (app.state === 'playing') {
      // 联机：房主这边推进模拟并发快照，加入者那边只把战场追上快照；都不用电脑指挥官
      if (app.mp && app.mp.active) app.mp.update(dt);
      else { game.update(dt); app.ai.update(dt); if (app.boss) app.boss.update(dt); }
      // 联机的加入者只是照着房主的快照画：指挥、放技能都在房主那边算
      if (!game.mirror) {
        app.auto.update(dt);
        if (app.autoFoe) { app.autoFoe.update(dt); game.foeLanes = app.autoFoe.status; }
        // 兵放下去就自己打：英雄的技能也自己放（半秒看一次）
        if (app.auto.mode === 'lane' && app.heroBot && (app.heroT = (app.heroT || 0) - dt) <= 0) { app.heroT = 0.5; app.heroBot.heroSkills(); if (app.heroBotFoe) app.heroBotFoe.heroSkills(); }
      }
    }
    if (app.state === 'minigame' && ui.mgCtl) ui.mgCtl.update(dt);
    // 暂停和小游戏期间，战场画面保持不动
    if (app.state !== 'paused' && app.state !== 'minigame') {
      game.updateVisuals(dt, view);
      fx.update(dt, camera);
      world.update(dt, camera.position, app.time);
    }
    ui.tick();
  }

  /* ---------- 出错时别只在控制台里躺着：屏幕上提示一句，联机时告诉对面（同一个错误 3 秒内只提示一次） ---------- */
  let lastErrT = 0, lastErr = '';
  const showCrash = msg => {
    const t = performance.now();
    if (msg === lastErr && t - lastErrT < 3000) return;
    lastErr = msg;
    lastErrT = t;
    if (app.ui && app.ui.toast) app.ui.toast(`游戏出错了：${msg}`, 'warn');
    if (app.mp && app.mp.active) app.mp.reportError(msg);
  };
  window.addEventListener('error', e => showCrash(String((e.error && e.error.message) || e.message || '未知错误').slice(0, 160)));
  window.addEventListener('unhandledrejection', e => showCrash(String((e.reason && e.reason.message) || e.reason || '未知错误').slice(0, 160)));

  /* ---------- 主循环 ---------- */
  let rafId = 0, timerId = 0;
  // 联机房主：整局模拟跑在这个页面里。页面被切到后台时 requestAnimationFrame 会停、定时器会被浏览器放慢，
  // 对面就会看到战场卡住。用一个 Web Worker 的心跳在后台继续推进（页面在前台时仍然由 rAF 驱动）
  let heart = null;
  function ensureHeartbeat() {
    if (heart || typeof Worker !== 'function' || typeof Blob !== 'function' || typeof URL === 'undefined' || !URL.createObjectURL) return;
    try {
      heart = new Worker(URL.createObjectURL(new Blob(['setInterval(function () { postMessage(0); }, 33);'], { type: 'text/javascript' })));
      heart.onmessage = () => { if (document.hidden && !app.manual && app.state === 'playing' && app.mp && app.mp.active === 'host') frame(performance.now()); };
    } catch (err) { heart = null; }
  }
  function frame(now) {
    rafId = 0;
    clearTimeout(timerId);
    timerId = 0;
    // 掉帧时用几个小步追上现实时间（每帧最多追 0.3 秒），低帧率下游戏不会整体变慢
    let budget = app.manual ? 0 : Math.min(0.3, Math.max(0, (now - last) / 1000));
    last = now;
    while (budget > 1e-6) {
      const dt = Math.min(0.05, budget);
      update(dt);
      budget -= dt;
    }
    if (!document.hidden) renderer.render(scene, camera); // 页面在后台时只推进模拟，不画
    schedule();
  }
  // 优先用 requestAnimationFrame；有些内嵌浏览器会把它暂停，这时由兜底定时器接管（谁先到用谁）
  function schedule() {
    rafId = requestAnimationFrame(t => {
      if (!rafId) return;
      rafId = 0;
      clearTimeout(timerId);
      timerId = 0;
      frame(t);
    });
    timerId = setTimeout(() => {
      if (!timerId) return;
      timerId = 0;
      cancelAnimationFrame(rafId);
      rafId = 0;
      frame(performance.now());
    }, 40);
  }
  // 调试 / 自动化测试用：手动推进 n 帧（每帧 dt 秒），默认最后渲染一次
  app.step = (dt = 1 / 60, n = 1, render = true) => {
    last = performance.now();
    for (let i = 0; i < n; i++) update(dt);
    if (render) renderer.render(scene, camera);
    return app.renderer.info.render.frame;
  };
  schedule();
  hide('loading', true);
}

try {
  boot();
} catch (err) {
  console.error(err);
  const el = $('loading');
  el.classList.remove('hidden');
  el.innerHTML = '<b>游戏启动时出了点问题</b><br><br><pre style="max-width:80vw;white-space:pre-wrap;text-align:left;font-size:13px"></pre>';
  el.querySelector('pre').textContent = (err && err.stack) || String(err);
}
