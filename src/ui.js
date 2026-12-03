// 游戏中的 HUD：墨水、军衔、兵种卡片、英雄与技能、科技、选中面板、提示、小游戏。
// 菜单、英雄、军衔、玩法、设置、结算这些整页界面在 screens.js 里。
import { BEATS, fearedBy, beats, deckStyle, UNITS, UNIT_TYPES, UNIT_KEYS, TEAM, DIFFICULTY, SKILLS, TECHS, MINI, HERO_UP, ECON, EVO, LUCK, HEROES, cardHero } from './config.js';
import { makePortrait } from './units.js';
import { makeIcon } from './art.js';
import { rankOf, heroPoints } from './save.js';
import { insigniaSVG } from './badge.js';
import { MINI_IDS, MINI_GAMES, runMiniGame } from './minigames.js';
import { HORN } from './auto.js';

const $ = id => document.getElementById(id);

const HINTS = [
  null,
  '<b>① 画一支部队</b>：点下面的兵种卡片，再在城堡周围的蓝色虚线圈里点一下（快捷键 1～4、6～8，按 5 召唤英雄）',
  '<b>② 指挥部队</b>：下面「部队」一栏让部队自己去<b>占城 / 进攻 / 回防</b>，不用一个个点。想自己来：点选部队，再点地面移动、点敌人进攻（点没有敌人的空地 = 撤）',
  '<b>③ 抢墨水瓶</b>：让部队站进地图中间的虚线圈，收入 +1.6/秒，之后还能在瓶子旁边直接出兵。抢对手的瓶子还能缴获里面攒的墨水',
  '<b>④ 英雄和小游戏</b>：选中英雄后按 Q / E / R 放技能（按 O 看英雄页）；空闲时点「课间小游戏」（G）赚墨水、练英雄',
  '<b>⑤ 拆掉红色城堡就赢了</b>：剑士克弓手和骑兵，弓手克坦克，坦克克剑士和盾兵，盾兵克弓手和骑兵，投石车专拆城堡。赢了军衔会升，对手也会更强',
];

// 默认玩法（兵放下去就自己打）用的便签；没写的那几张和上面一样
const LANE_HINTS = {
  1: '<b>① 出一张牌</b>：手里有 4 张牌，点一张（或直接拖到地图上）放在城堡周围的蓝色虚线圈里。<b>放在城堡左 / 中 / 右，它就走那一路</b>；放在城堡后面是防守',
  2: '<b>② 不用指挥</b>：兵自己沿路去占墨水瓶，占完守在瓶子旁边。<b>顶上的冲锋号每 45 秒响一次，一响，守着瓶子的兵就一起冲向敌方城堡</b>',
  3: '<b>③ 合成和运气</b>：把牌拖到场上<b>同兵种的队伍身上</b>，那一队升星进化。<b>金边的牌</b>打出来直接二星；手牌不顺就点<b>「转运」</b>花 20 墨水换一手',
  4: '<b>④ 英雄</b>：英雄也是牌，抽到才能出，技能自己放。一局最多带两位，场上同时只有一位——这位倒下了，另一位的牌马上能抽到',
};

export class UI {
  constructor(app) {
    this.app = app;
    this.cache = {};
    this.portraits = {};
    this.icons = {};
    this.diff = 'normal';
    this.mgCtl = null;
    this.miniReadyAt = MINI.firstAt;
    app.game.on = (name, data) => this.onGame(name, data);
    this.buildCards();
    this.buildSkillbar();
    this.bind();
    this.refreshMeta();
    this.updateSelection();
  }

  // vtype：兵种名，或「hero_名字」
  portrait(vtype) {
    // 法术没有木偶，用图标
    if (!this.portraits[vtype]) this.portraits[vtype] = UNITS[vtype] && UNITS[vtype].spell ? makeIcon(UNITS[vtype].icon) : makePortrait(vtype, TEAM.PLAYER);
    return this.portraits[vtype];
  }
  icon(k) {
    if (!this.icons[k]) this.icons[k] = makeIcon(k);
    return this.icons[k];
  }

  /* ---------------- 构建 HUD ---------------- */
  buildCards() {
    $('heroCard').addEventListener('click', () => this.app.input.startPlacement('hero'));
    this.bindCardDrag($('heroCard'), 'hero');
    $('btnReroll').addEventListener('click', () => {
      const g = this.app.game;
      if (this.app.state !== 'playing') return;
      if (g.reroll(0)) { this.app.sound.play('pickup'); this.app.input.stopPlacement(); this.toast(g.hands[0].gold.size ? '转运：抽到金卡了！' : '转运：手牌换了一手', 'me', 1600); }
      else { this.app.sound.play('error'); this.toast(`转运要 ${LUCK.reroll} 墨水`, 'warn'); }
    });
    // 拖卡片出兵：按住卡片拖到战场上松手（点一下卡片再点地面的老办法照样能用）
    window.addEventListener('pointermove', e => {
      const d = this.cardDrag, input = this.app.input;
      if (!d || e.pointerId !== d.id) return;
      if (!d.on) {
        if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 14) return;
        if (input.placing !== d.type) input.startPlacement(d.type);
        if (input.placing !== d.type) { this.cardDrag = null; return; } // 墨水不够 / 还在冷却 / 英雄已经在场上
        d.on = true;
      }
      input.updateGhost(e.clientX, e.clientY);
    });
    const drop = e => {
      const d = this.cardDrag, input = this.app.input;
      if (!d || e.pointerId !== d.id) return;
      this.cardDrag = null;
      if (!d.on) return;
      const el = document.elementFromPoint(e.clientX, e.clientY);
      // 松手在战场上才算数；松在卡片、按钮上就当没拖
      if (e.type === 'pointerup' && el === this.app.renderer.domElement) input.tryPlace(e.clientX, e.clientY, false);
      if (input.placing === d.type) input.stopPlacement();
      this.dragJust = performance.now(); // 松手后紧跟着的那次 click 不算
    };
    window.addEventListener('pointerup', drop);
    window.addEventListener('pointercancel', drop);
    this.buildUnitCards(UNIT_TYPES);
    this.refreshHeroCard();
  }

  bindCardDrag(el, type) {
    el.addEventListener('pointerdown', e => { if (e.button === 0) this.cardDrag = { type, x: e.clientX, y: e.clientY, id: e.pointerId, on: false }; });
    // 按住的卡片会“抓住”这根手指，后面的移动事件才能一直收到
    el.addEventListener('gotpointercapture', e => { try { el.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ } });
  }

  // 兵种卡片跟着出战卡组走：这一局带了哪几种，下面就摆哪几张（快捷键按顺序 1～4、6～8）
  buildUnitCards(types) {
    const box = $('cards');
    box.querySelectorAll('.card:not(.hero)').forEach(el => el.remove());
    this.cards = {};
    this.deckTypes = types.slice();
    this.cache = {};
    types.forEach((type, i) => {
      const U = UNITS[type];
      const b = document.createElement('button');
      b.className = 'card';
      b.type = 'button';
      b.style.setProperty('--tilt', ((i - 3) * 0.7) + 'deg');
      b.innerHTML = `
        <img alt="${U.name}" src="${this.portrait(type)}">
        <span class="cname">${U.squadName}</span>
        <span class="ccount">${U.spell ? '法术' : U.building ? '建筑' : '×' + U.count}</span>
        <kbd>${UNIT_KEYS[i]}</kbd>
        <span class="ccost"><svg viewBox="0 0 24 24"><path d="M12 2.5c3.2 4.3 6 7.6 6 11a6 6 0 0 1-12 0c0-3.4 2.8-6.7 6-11z"/></svg>${U.cost}</span>
        <span class="cd"></span>`;
      b.title = `${U.hint} · ${U.tip}`;
      b.addEventListener('click', () => { if (performance.now() - (this.dragJust || 0) > 250) this.app.input.startPlacement(type); });
      this.bindCardDrag(b, type);
      // 鼠标停在卡片上：弹出这个兵克谁、怕谁
      b.addEventListener('mouseenter', () => this.showCounter(type, b));
      b.addEventListener('mouseleave', () => this.showCounter(this.placingType && this.placingType !== 'hero' ? this.placingType : null));
      box.appendChild(b);
      this.cards[type] = { el: b, cd: b.querySelector('.cd') };
    });
  }

  // 一个兵种的克制关系：两排小头像（克制谁 / 害怕谁）。别的页面也用
  counterHTML(type) {
    const row = (label, cls, list) => `<span class="cr ${cls}"><em>${label}</em>${list.length ? list.map(k => `<i title="${UNITS[k].name}"><img src="${this.portrait(k)}" alt="${UNITS[k].name}">${UNITS[k].name}</i>`).join('') : '<i class="none">—</i>'}</span>`;
    const extra = type === 'balloon' ? '<span class="cr good"><em>专拆</em><i>城堡和建筑</i></span>' : type === 'hut' ? '<span class="cr good"><em>产出</em><i>纸剑士</i></span>' : type === 'catapult' ? '<span class="cr good"><em>专拆</em><i>城堡</i></span>' : type === 'medic' ? '<span class="cr good"><em>支援</em><i>给友军回血</i></span>' : type === 'guard' ? '<span class="cr good"><em>不怕</em><i>箭塔</i></span>' : '';
    return row('克制', 'good', BEATS[type]) + extra + row('害怕', 'bad', fearedBy(type));
  }

  showCounter(type, card) {
    const el = $('counterTip');
    el.classList.toggle('hidden', !type);
    if (!type) return;
    el.innerHTML = `<b>${UNITS[type].squadName}</b>${this.counterHTML(type)}<small>战场上：敌人脚下绿圈 = 这个兵克它，红圈 = 它克这个兵</small>`;
    // 界面整体缩放过（--ui）：屏幕上量出来的位置要换算回界面自己的坐标
    const c = (card || this.cards[type].el).getBoundingClientRect(), k = this.app.uiScale || 1, W = window.innerWidth / k;
    el.style.left = Math.max(8, Math.min(W - el.offsetWidth - 8, (c.left + c.width / 2) / k - el.offsetWidth / 2)) + 'px';
    el.style.bottom = ((window.innerHeight - c.top) / k + 14) + 'px';
  }

  // 英雄卡片和技能栏跟着出战英雄走
  refreshHeroCard() {
    const H = this.app.game.heroDef;
    $('heroImg').src = this.portrait('hero_' + H.key);
    $('heroImg').alt = H.name;
    $('heroName').textContent = H.name;
    $('heroCard').title = `${H.hint} · ${H.tip}`;
    $('heroSkills').innerHTML = H.skills.map(k => {
      const S = SKILLS[k];
      return `<button class="skill" data-skill="${k}" type="button"><img alt="${S.name}" src="${this.icon(k)}"><kbd>${S.key}</kbd><span class="cd"></span></button>`;
    }).join('');
    this.skills = {};
    for (const k of H.skills) {
      const b = $('heroSkills').querySelector(`.skill[data-skill="${k}"]`);
      b.addEventListener('click', () => this.app.input.startCast(k));
      this.skills[k] = { el: b, cd: b.querySelector('.cd') };
    }
    this.cache = {};
  }

  buildSkillbar() {
    this.techs = {};
    for (const k of Object.keys(TECHS)) {
      const b = document.querySelector(`.tech[data-tech="${k}"]`), T = TECHS[k];
      b.querySelector('img').src = makeIcon(T.icon);
      b.querySelector('.tname').textContent = T.name;
      b.title = `${T.name}：${T.desc} ${T.per} / 级，最多 2 级`;
      b.addEventListener('click', () => this.buyTech(k));
      this.techs[k] = { el: b, lv: b.querySelector('.tlv'), cost: b.querySelector('.tcost') };
    }
    const mini = $('btnMini');
    mini.querySelector('img').src = makeIcon('plane');
    mini.title = '课间小游戏（G）：打一局小游戏，赚墨水、练英雄';
    mini.addEventListener('click', () => this.startMiniGame());
  }

  bind() {
    const press = fn => () => {
      this.app.sound.unlock();
      this.app.sound.play('click');
      fn();
    };
    const on = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', press(fn)); };
    on('btnPause', () => this.togglePause());
    on('btnSound', () => this.toggleSound());
    on('btnMusic', () => this.toggleMusic());
    on('btnRestart', () => { if (this.app.state !== 'menu') this.app.startGame({ stage: this.app.stage }); });
    on('btnSneak', () => this.app.input.toggleSneak());
    // 竖屏：不常用的按钮收在「⋯」里，点一下展开 / 收起
    on('btnMore', () => $('sysbtns').classList.toggle('open'));
    // 选中面板右上角的 ✕：取消选择（触屏上没有 Esc）
    $('selpanel').addEventListener('click', e => { if (e.target.closest('#selX')) this.app.game.deselect(); });
    on('btnAll', () => this.app.input.selectAll());
    on('btnHero', () => this.openHeroes());
    on('btnHelp', () => this.toggleHelp());
    on('mgBtn', () => this.closeMiniGame());
    // 暂停时点一下屏幕就继续（手机上没有空格键；切到别的应用再回来会自动暂停）
    // 自动指挥的四个按钮
    $('autoBar').addEventListener('click', e => { const b = e.target.closest('[data-auto]'); if (b) { this.app.sound.play('click'); this.setAuto(b.dataset.auto); } });
    $('paused').addEventListener('click', () => { if (this.app.state === 'paused') this.togglePause(); });
  }

  setDiff(d) {
    this.diff = DIFFICULTY[d] ? d : 'normal';
    // 换难度 = 换战场背景（作业本的纸也跟着换）
    this.app.setTheme(this.diff);
    if (this.app.screens) this.app.screens.refresh();
  }

  /* ---------------- 游戏事件 ---------------- */
  onGame(name, data) {
    const H = this.app.game.heroDef;
    switch (name) {
      case 'select': this.updateSelection(); break;
      case 'toast': this.toast(data.text, data.kind); break;
      case 'alert':
        this.toast(data.text, 'foe');
        this.app.sound.play('alert', 0.8);
        break;
      case 'firstSpawn': this.hint(2); break;
      case 'heroSwap': this.refreshHeroCard(); break;
      case 'firstOrder': this.hint(3); break;
      case 'heroDead': this.toast(`${H.name}倒下了，${Math.ceil(data.t)} 秒后可以重新召唤`, 'warn'); break;
      case 'heroReady':
        this.toast(`${H.name}可以在城堡重新召唤了（按 5）`, 'me');
        this.app.sound.play('pickup');
        break;
      case 'heroLevel': this.toast(`${H.name}升到 ${data.level} 级！生命回复，攻击更高`, 'me'); break;
    }
  }

  // 自动指挥：换方针（quiet = 开局时悄悄设好，不弹提示）
  // keep = 只刷新按钮的高亮（方针已经由别处设好了，比如点地图集结）
  setAuto(mode, quiet = false, keep = false) {
    const auto = this.app.auto;
    if (!keep) {
      if (mode === 'rally' && !auto.rally) { this.toast('集结：先别选兵，直接点一下地图上想让全军去的位置', 'me', 3000); return; }
      auto.setMode(mode);
    }
    for (const b of $('autoBar').querySelectorAll('[data-auto]')) b.classList.toggle('on', b.dataset.auto === auto.mode);
    // 分路自动打：不用选兵、不用下令，指挥用的按钮都收起来
    document.body.classList.toggle('lane', auto.mode === 'lane');
    this.app.game.noSelect = auto.mode === 'lane';
    if (auto.mode === 'lane') this.app.game.deselect();
    if (quiet) return;
    this.toast({
      lane: '兵放下去就自己打：放在城堡左 / 中 / 右就走那一路，放在城堡后面是防守',
      capture: '占城：部队自己分头去占墨水瓶营地，占完了守在最前面的那个旁边',
      attack: '进攻：全军直奔敌方城堡',
      defend: '回防：全军回到自己城堡门口',
      rally: '集结：全军去上次插旗的位置；再点地图可以换地方',
      manual: '手动：部队不再自己行动，全靠你选中再点',
    }[auto.mode], 'me', 2600);
    this.updateSelection();
  }

  hint(step) {
    const el = $('hint');
    clearTimeout(this.hintTimer);
    if (!this.app.save.hints || !HINTS[step]) { el.classList.add('hidden'); return; }
    const lane = this.app.auto.mode === 'lane';
    el.innerHTML = lane && LANE_HINTS[step] ? LANE_HINTS[step] : HINTS[step];
    el.classList.remove('hidden', 'pop');
    void el.offsetWidth;
    el.classList.add('pop');
    // 分路自动打没有「第一次下令」这一步：第二张便签看一会儿就自己翻页
    if (step >= 3 || (lane && step === 2)) this.hintTimer = setTimeout(() => this.hint(step + 1), step === 3 ? 12000 : 11000);
  }

  toast(text, kind = '', dur = 3000) {
    const box = $('toasts');
    while (box.children.length >= 4) box.firstChild.remove();
    const el = document.createElement('div');
    el.className = 'toast ' + kind;
    el.textContent = text;
    box.appendChild(el);
    // 先强制重排再加类名，保证过渡动画一定触发（不依赖 requestAnimationFrame）
    void el.offsetWidth;
    el.classList.add('show');
    setTimeout(() => {
      el.classList.remove('show');
      el.classList.add('hide');
      setTimeout(() => el.remove(), 400);
    }, dur);
  }

  setPlacing(type) {
    this.placingType = type;
    for (const k of this.deckTypes) this.cards[k].el.classList.toggle('active', k === type);
    $('heroCard').classList.toggle('active', type === 'hero');
    this.showCounter(type && type !== 'hero' ? type : null);
    const tip = $('placingTip');
    tip.classList.toggle('hidden', !type || !!this.castingType);
    if (!type) return;
    tip.textContent = type === 'hero'
      ? `${this.app.game.heroDef.name}：在蓝色虚线圈内点击，把他（她）画出来`
      : UNITS[type].spell ? `${UNITS[type].name}：点战场上任何地方施放 · 右键 / Esc 取消`
        : this.app.auto.mode === 'lane' ? `${UNITS[type].squadName}：放在城堡左 / 中 / 右 = 走那一路，放在城堡后面 = 防守${EVO[type] ? ' · 拖到同兵种身上 = 合成进化' : ''}`
          : `${UNITS[type].squadName}：在蓝色虚线圈内点击部署 · 按住 Shift 连续部署 · 右键 / Esc 取消`;
  }

  // 正要出的卡拖到了同兵种的队伍身上：提示会合成出什么
  setMergeHint(s) {
    if (!this.placingType) return;
    if (!s) { this.setPlacing(this.placingType); return; }
    const E = EVO[s.type];
    $('placingTip').textContent = `合成 → ${'★'.repeat(s.star + 1)} ${E.name}：${E.desc}（全队回满；有小概率好运连升两星）`;
  }

  setCasting(type) {
    this.castingType = type;
    for (const k of Object.keys(this.skills)) this.skills[k].el.classList.toggle('active', k === type);
    const tip = $('placingTip');
    tip.classList.toggle('hidden', !type);
    if (type) tip.textContent = `${SKILLS[type].name}：点击战场上的目标位置施放 · 右键 / Esc 取消`;
    else if (this.placingType) this.setPlacing(this.placingType);
  }

  afterCast(type) {
    this.toast(`${SKILLS[type].name}！`, 'me', 1400);
  }

  buyTech(k) {
    const app = this.app, g = app.game;
    if (g.buyTech(TEAM.PLAYER, k)) {
      app.sound.play('capture');
      this.toast(`${TECHS[k].name} 升到 ${g.tech[TEAM.PLAYER][k]} 级：${TECHS[k].desc} ${TECHS[k].per}`, 'me');
    } else {
      app.sound.play('error');
      const lv = g.tech[TEAM.PLAYER][k];
      this.toast(lv >= TECHS[k].costs.length ? `${TECHS[k].name} 已经满级` : `墨水不够（需要 ${TECHS[k].costs[lv]}）`, 'warn');
    }
  }

  updateSelection() {
    const g = this.app.game, box = $('selpanel');
    const sel = [...g.selected];
    if (!sel.length) { box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    const agg = {};
    for (const s of sel) {
      const u0 = s.units[0];
      if (!u0) continue;
      const key = u0.isHero ? 'hero_' + u0.heroId : s.type;
      const a = agg[key] || (agg[key] = { n: 0, hp: 0, max: 0, squads: 0, T: u0.T, isHero: u0.isHero, sneak: 0 });
      a.squads++;
      if (s.sneak) a.sneak++;
      if (s.auto === false) a.manual = 1;
      for (const u of s.units) { a.n++; a.hp += Math.max(0, u.hp); a.max += u.maxHp; }
    }
    box.innerHTML = '<button type="button" class="selx" id="selX" title="取消选择（Esc）">✕</button>' + Object.keys(agg).map(key => {
      const a = agg[key], U = a.T;
      const name = a.isHero ? `Lv.${g.heroBattle.level}` : `×${a.squads} 队`;
      const tag = (a.sneak ? `<em class="tag${a.sneak < a.squads ? ' part' : ''}">潜行</em>` : '') + (a.manual && this.app.auto.mode !== 'manual' ? '<em class="tag part" title="你亲手下过命令，它不再听自动指挥；再点一次下面的方针按钮就收回去">手动接管</em>' : '');
      return `<div class="selrow"><img src="${this.portrait(key)}" alt=""><div><b>${U.squadName || U.name}</b> ${name}${tag}<span>${a.n} 个单位${a.isHero ? ' · ' + U.hint : ''}</span>${a.isHero ? '' : `<div class="crs">${this.counterHTML(key)}</div>`}<div class="hpbar"><i style="width:${(a.hp / a.max * 100).toFixed(0)}%"></i></div></div></div>`;
    }).join('');
  }

  /* ---------------- 流程 ---------------- */
  onGameStart(mp) {
    const g = this.app.game;
    this.buildUnitCards(g.decks[0] || UNIT_TYPES);
    // 右上角亮出对手带的兵种；自己卡组里克它的画绿边
    const foe = g.decks[1];
    $('foeDeck').classList.toggle('hidden', !foe);
    if (foe) {
      if (!this.foePortraits) this.foePortraits = {};
      const st = deckStyle(foe);
      $('foeDeck').title = `对手这一局带的卡：${st.name}流，平均 ${st.avg} 墨水一张`;
      $('foeDeck').innerHTML = `<em>对手 · ${st.name}</em>` + foe.map(k => {
        const src = this.foePortraits[k] || (this.foePortraits[k] = UNITS[k].spell ? makeIcon(UNITS[k].icon) : makePortrait(k, TEAM.ENEMY));
        const by = this.deckTypes.filter(t => beats(t, k)).map(t => UNITS[t].name);
        return `<i title="${UNITS[k].name}${by.length ? '：你的' + by.join('、') + '克它' : '：你的卡组里没有克它的兵'}" class="${by.length ? 'ok' : 'warn'}"><img src="${src}" alt="${UNITS[k].name}"></i>`;
      }).join('');
    }
    this.miniReadyAt = MINI.firstAt;
    this.refreshHeroCard();
    this.refreshMeta();
    this.updateSelection();
    this.hint(1);
    const B = this.app.boss && this.app.boss.B;
    if (B) this.toast(`第 ${this.app.stage + 1} 关 · Boss「${B.name}」守在红色城堡门口，${B.at} 秒后出击 · 击败 Boss 或摧毁红色城堡即可过关`, '', 4500);
    else this.toast(mp ? `联机对战 · 出战英雄：${this.app.game.heroDef.name} · 你是蓝军，摧毁对面玩家的红色城堡即可获胜` : `${DIFFICULTY[this.diff].name}难度 · 出战英雄：${this.app.game.heroDef.name} · 摧毁红色城堡即可获胜`, '', 3800);
  }

  togglePause() {
    const app = this.app;
    if (app.mp && app.mp.active) { this.toast('联机对局不能暂停', 'warn'); return; }
    if (app.state === 'playing') {
      app.state = 'paused';
      $('paused').classList.remove('hidden');
      $('btnPause').classList.add('paused');
    } else if (app.state === 'paused' && !app.screens.pausedByBook) {
      app.state = 'playing';
      $('paused').classList.add('hidden');
      $('btnPause').classList.remove('paused');
    }
  }

  escape() {
    const app = this.app;
    if (this.mgCtl) return; // 小游戏里不响应
    if (app.screens.isOpen() && app.screens.ctx === 'game') { app.screens.close(); return; }
    if (app.input.casting) { app.input.stopCast(); return; }
    if (app.input.placing) { app.input.stopPlacement(); return; }
    if (app.state === 'playing' && app.game.selected.size) app.game.deselect();
  }

  // 玩法说明：对局中打开会暂停，再按一次 H 收起
  toggleHelp() {
    const s = this.app.screens;
    if (s.isOpen() && s.page === 'howto') { s.ctx === 'game' ? s.close() : s.go('home'); return; }
    s.open('howto', this.bookCtx());
  }

  openHeroes() {
    const app = this.app, s = app.screens;
    s.heroTab = app.game.heroId;
    s.open('heroes', this.bookCtx());
  }

  toggleSound() {
    const s = this.app.sound;
    s.unlock();
    this.app.save.sfx = !this.app.save.sfx;
    this.app.saveNow();
    this.app.applySettings();
    this.app.screens.refresh();
  }

  toggleMusic() {
    const s = this.app.sound;
    s.unlock();
    this.app.save.music = !this.app.save.music;
    this.app.saveNow();
    this.app.applySettings();
    this.app.screens.refresh();
  }

  /* ---------------- 军衔（HUD 左上角） ---------------- */
  refreshMeta() {
    const save = this.app.save, r = rankOf(save.rank);
    $('rankBadge').innerHTML = insigniaSVG(r.tier);
    $('rankName').textContent = r.name;
    $('rankFill').style.width = (r.frac * 100).toFixed(1) + '%';
    $('rankbox').title = r.max ? '已是最高军衔' : `军衔积分 ${save.rank}，升到下一级需要 ${r.next}`;
    $('btnHero').classList.toggle('hasPts', heroPoints(save) > 0);
    if (this.app.screens) this.app.screens.refresh();
  }

  // 作业本是从哪儿翻开的：菜单 / 对局中 / 结算
  bookCtx() {
    const app = this.app;
    return app.state === 'menu' ? 'menu' : app.game.state === 'over' ? 'over' : 'game';
  }

  /* ---------------- 小游戏 ---------------- */
  startMiniGame() {
    const app = this.app;
    if (app.mp && app.mp.active) { this.toast('联机对局没有课间小游戏', 'warn'); return; }
    if (app.state !== 'playing' || this.mgCtl || app.game.time < this.miniReadyAt) return;
    app.input.stopPlacement();
    app.input.stopCast();
    const id = MINI_IDS[Math.floor(Math.random() * MINI_IDS.length)];
    $('mgTitle').textContent = MINI_GAMES[id].name;
    $('mgHow').textContent = MINI_GAMES[id].how;
    $('mgResult').classList.add('hidden');
    // 只移除上一局的画布（结算面板 #mgResult 也在舞台里，不能整个清空）
    $('mgStage').querySelectorAll('canvas').forEach(c => c.remove());
    $('minigame').classList.remove('hidden');
    app.state = 'minigame'; // 战斗暂停
    this.mgCtl = runMiniGame(id, $('mgStage'), app.sound, r => this.endMiniGame(r));
  }

  endMiniGame(r) {
    // 小游戏奖励：墨水立刻到账，英雄经验永久保留
    const gained = this.app.applyMiniReward(r);
    const title = $('mgResTitle');
    title.textContent = r.win ? '漂亮！' : '时间到';
    title.className = r.win ? 'win' : '';
    $('mgResText').innerHTML = `${r.text}<br>英雄经验 +${gained}${this.app.lastHeroUp ? '<br><b>英雄升级了！</b>' : ''}`;
    $('mgResult').classList.remove('hidden');
    this.app.sound.play(r.win ? 'mgWin' : 'click');
  }

  closeMiniGame() {
    if (!this.mgCtl) return;
    this.mgCtl.destroy();
    this.mgCtl = null;
    $('minigame').classList.add('hidden');
    this.miniReadyAt = this.app.game.time + MINI.cooldown;
    this.app.state = 'playing';
    this.cache.mini = null;
    this.refreshMeta();
  }

  /* ---------------- 结算 ---------------- */
  showGameOver(data) {
    this.app.screens.showResult(data);
    $('hint').classList.add('hidden');
    clearTimeout(this.hintTimer);
    this.refreshMeta();
    if (data.rewards.rankUp) this.app.sound.play('rankup');
    else this.app.sound.play(data.win ? 'win' : 'lose');
  }

  /* ---------------- 每帧刷新 HUD（只在数值变化时改 DOM） ---------------- */
  tick() {
    const app = this.app;
    if (app.state === 'menu') return;
    const g = app.game, c = this.cache, H = g.heroDef;
    const ink = Math.floor(g.ink[0]);
    if (ink !== c.ink) { c.ink = ink; $('ink').textContent = ink; }
    // 三路状态条（只在「兵放下去就自己打」时有）
    const st = this.app.auto.mode === 'lane' && (g.mirror ? g.remoteLanes : this.app.auto.status);
    // 冲锋号的倒计时（按对局时间算，双方同一时刻响）单独一行，不和三路的状态挤在一起
    const hornHtml = st ? `<span class="horn${HORN - (g.time % HORN) <= 5 ? ' soon' : ''}"><b>冲锋号</b><i>${Math.ceil(HORN - (g.time % HORN))}</i>秒</span>` : '';
    if (hornHtml !== c.horn) { c.horn = hornHtml; $('hornBar').innerHTML = hornHtml; $('hornBar').classList.toggle('hidden', !hornHtml); }
    const laneHtml = st ? st.slice().sort((a, b) => a.x - b.x).map(l => `<span class="${l.kind}"><b>${l.name}</b>${l.text}</span>`).join('') : '';
    if (laneHtml !== c.lane) { c.lane = laneHtml; $('laneBar').innerHTML = laneHtml; $('laneBar').classList.toggle('hidden', !laneHtml); }
    // 闯关：Boss 的血条（登场前是倒计时）
    const bf = app.boss, bossKey = bf ? 'hp' + Math.ceil(bf.hpFrac * 200) + 'eta' + bf.eta : '';
    if (bossKey !== c.boss) {
      c.boss = bossKey;
      $('bossBar').classList.toggle('hidden', !bf);
      if (bf) {
        $('bossName').textContent = bf.marched ? `Boss · ${bf.B.name}` : `Boss「${bf.B.name}」${bf.eta} 秒后出击`;
        $('bossHp').style.width = (bf.hpFrac * 100).toFixed(1) + '%';
      }
    }
    // 「潜行」按钮亮起 = 选中的部队都在潜行
    let sk = 0, ns = 0;
    for (const s of g.selected) if (s.units.length) { ns++; if (s.sneak) sk++; }
    const skState = ns && sk === ns ? 2 : sk ? 1 : 0;
    if (skState !== c.sneak) { c.sneak = skState; $('btnSneak').classList.toggle('on', skState === 2); $('btnSneak').classList.toggle('part', skState === 1); }
    const inc = '+' + g.income[0].toFixed(1) + '/秒';
    if (inc !== c.inc) { c.inc = inc; $('income').textContent = inc; }
    // 敌军的收入也亮出来：两边的墨水规则完全一样，一眼就能对上
    const incF = '+' + g.income[1].toFixed(1) + '/秒';
    if (incF !== c.incF) { c.incF = incF; $('foeIncome').textContent = incF; }
    const t = Math.floor(g.time);
    if (t !== c.t) {
      c.t = t;
      $('timer').textContent = String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
      // 加时赛：计时变红
      $('timer').classList.toggle('late', t >= ECON.suddenDeath);
      // 最后一分钟（双方收入各加一截）：计时变金色，墨水数字跟着亮起来
      const rush = t >= ECON.doubleAt;
      $('timer').classList.toggle('rush', rush && t < ECON.suddenDeath);
      $('inkbox').classList.toggle('rush', rush);
    }
    // 城堡血条分两段：左边石灰色是外壳，右边本队颜色是本体（总血量 = 外壳 + 本体）
    const seg = (b, idCore, idShell, idBar) => {
      const total = b.maxShell + b.maxHp;
      const fs = b.shellAlive ? Math.max(0, b.shell) / total : 0, fc = Math.max(0, b.hp) / total;
      const key = fs.toFixed(3) + '|' + fc.toFixed(3);
      if (key === c[idCore]) return;
      c[idCore] = key;
      $(idCore).style.left = (fs * 100).toFixed(1) + '%';
      $(idCore).style.width = (fc * 100).toFixed(1) + '%';
      $(idShell).style.width = (fs * 100).toFixed(1) + '%';
      $(idBar).classList.toggle('broken', !b.shellAlive);
    };
    seg(g.world.bases[0], 'hpMe', 'shellMe', 'barMe');
    seg(g.world.bases[1], 'hpFoe', 'shellFoe', 'barFoe');
    const n = g.squadCount(0);
    if (n !== c.n) { c.n = n; $('armyN').textContent = n; }

    // 手牌：只亮出手里的几张（按抽到的顺序排），金卡镶边；右边是下一张和转运
    const hd = g.hands && g.hands[0];
    if (hd) {
      // 手里捏着另一位英雄的卡：英雄卡片和技能栏换成他（她）
      const hid = cardHero(hd.hand.find(cardHero));
      if (hid && hid !== g.heroId && !(g.hero && g.hero.alive)) g.useHero(0, hid);
      const nx = g.nextCard(0), hkey = hd.hand.join() + '|' + [...hd.gold].join() + '|' + nx;
      if (hkey !== c.hand) {
        c.hand = hkey;
        this.handTypes = hd.hand.filter(k => !cardHero(k));
        for (const k of this.deckTypes) {
          const el = this.cards[k].el, i = hd.hand.indexOf(k);
          el.classList.toggle('away', i < 0);
          el.classList.toggle('gold', hd.gold.has(k));
          el.style.order = i;
          const kb = el.querySelector('kbd'); if (kb && i >= 0) kb.textContent = UNIT_KEYS[this.handTypes.indexOf(k)] || '';
        }
        $('heroCard').classList.toggle('away', !!g.heroDeck && !hid);
        $('heroCard').style.order = hd.hand.findIndex(cardHero);
        const nh = cardHero(nx);
        $('nextCard').querySelector('img').src = nx ? this.portrait(nh ? 'hero_' + nh : nx) : '';
        $('nextCard').querySelector('b').textContent = nx ? (nh ? HEROES[nh].name : UNITS[nx].name) : '';
        $('btnReroll').querySelector('small').textContent = LUCK.reroll + ' 墨水';
      }
      const rp = g.ink[0] < LUCK.reroll;
      if (rp !== c.rp) { c.rp = rp; $('btnReroll').classList.toggle('poor', rp); }
    }
    if (!!hd !== c.hasHand) { c.hasHand = !!hd; $('handSide').classList.toggle('hidden', !hd); if (!hd) { this.handTypes = null; $('heroCard').classList.remove('away'); } }

    for (const type of this.deckTypes) {
      const cd = g.cooldown[0][type], poor = g.ink[0] < UNITS[type].cost;
      const key = cd > 0 ? 'c' + Math.ceil(cd) : poor ? 'p' : 'ok';
      if (key === c[type]) continue;
      c[type] = key;
      const card = this.cards[type], el = card.el;
      el.classList.toggle('poor', poor && cd <= 0);
      card.cd.style.height = cd > 0 ? Math.min(100, cd / UNITS[type].cooldown * 100).toFixed(0) + '%' : '0%';
      card.cd.textContent = cd > 0 ? Math.ceil(cd) : '';
    }

    // 英雄卡片
    const h = g.hero;
    let hs, cdFrac = 0, poor = false;
    if (h && h.alive) hs = `Lv.${g.heroBattle.level} · 场上 ${Math.ceil(h.hp)}`;
    else if (g.heroSpawned && g.heroDeadT > 0) { hs = `复活 ${Math.ceil(g.heroDeadT)}s`; cdFrac = g.heroDeadT / H.respawn; }
    else if (g.heroSpawned) hs = '重新召唤';
    else { hs = `召唤 ${H.cost}`; poor = g.ink[0] < H.cost; }
    const hkey = hs + (poor ? 'p' : '');
    if (hkey !== c.hero) {
      c.hero = hkey;
      $('heroState').textContent = hs;
      $('heroLv').textContent = `Lv.${g.heroLevel}`;
      $('heroCard').classList.toggle('onField', !!(h && h.alive));
      $('heroCard').classList.toggle('poor', poor);
      $('heroCd').style.height = (Math.min(1, cdFrac) * 100).toFixed(0) + '%';
      $('heroCd').textContent = cdFrac > 0 ? Math.ceil(g.heroDeadT) : '';
    }

    // 技能
    const heroOn = !!(h && h.alive);
    for (const k of H.skills) {
      const sk = this.skills[k];
      if (!sk) continue; // 技能栏还没按这位英雄生成（换英雄的那一帧）
      const S = SKILLS[k], cd = g.skills[k].cd, has = g.hasSkill(k);
      const key = `${has ? 1 : 0}${heroOn ? 1 : 0}${Math.ceil(cd)}`;
      if (key === c['sk_' + k]) continue;
      c['sk_' + k] = key;
      const el = sk.el;
      el.classList.toggle('locked', !has);
      el.classList.toggle('off', has && !heroOn);
      el.classList.toggle('cool', cd > 0);
      const max = g.skills[k].max || S.cd;
      sk.cd.style.height = cd > 0 ? Math.min(100, cd / max * 100).toFixed(0) + '%' : '0%';
      sk.cd.textContent = cd > 0 ? Math.ceil(cd) : '';
      el.title = !has ? `${S.name}：还没解锁 —— 打开「英雄」页点亮它（需要英雄 ${HERO_UP[g.heroId][k].req} 级）` : `${S.name}（${S.key}）：${S.desc}`;
    }

    // 科技
    for (const k of Object.keys(TECHS)) {
      const lv = g.tech[0][k], maxed = lv >= TECHS[k].costs.length, cost = maxed ? 0 : TECHS[k].costs[lv];
      const key = `${lv}${maxed ? 1 : g.ink[0] >= cost ? 1 : 0}`;
      if (key === c['tc_' + k]) continue;
      c['tc_' + k] = key;
      const t = this.techs[k];
      t.el.classList.toggle('maxed', maxed);
      t.el.classList.toggle('poor', !maxed && g.ink[0] < cost);
      t.lv.textContent = '●'.repeat(lv) + '○'.repeat(TECHS[k].costs.length - lv);
      t.cost.textContent = maxed ? '满级' : cost;
    }

    // 小游戏按钮
    const left = this.miniReadyAt - g.time;
    const mkey = Math.ceil(Math.max(0, left));
    if (mkey !== c.mini) {
      c.mini = mkey;
      const b = $('btnMini');
      b.classList.toggle('ready', mkey === 0 && app.state === 'playing');
      b.querySelector('span:not(.cd)').textContent = mkey === 0 ? '课间小游戏' : `小游戏 ${mkey}s`;
    }
  }
}
