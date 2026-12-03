// 整页界面（一本“作业本”）：主页 / 英雄 / 军衔 / 玩法 / 设置 / 本局结算。
// 菜单里它一直开着；对局中打开会自动暂停；结算也是其中的一页。
import { beats, DECK_SIZE, DECK_CORE, validDeck, deckStyle, UNIT_CATS, UNITS, UNIT_TYPES, HEROES, HERO_IDS, HERO_UP, SKILLS, TECHS, DIFFICULTY, THEMES, RANKS, BASE, EVO } from './config.js';
import { makePortrait } from './units.js';
import { makeIcon } from './art.js';
import { rankOf, heroLevel, heroXpFor, heroPoints, HERO_MAX_LEVEL } from './save.js';
import { insigniaSVG } from './badge.js';
import { MAPS, MAP_IDS } from './maps.js';
import { STAGES } from './campaign.js';

// 地图缩略图：照着地图数据画一张小示意图（瓶子是圆点，山是三角，墙和河是条）
function mapThumb(m) {
  const pots = m.pots.map(([x, z, rich]) => `<circle cx="${x}" cy="${z}" r="${rich ? 2.4 : 1.7}" fill="#22304f"${rich ? ' stroke="#f6c445" stroke-width="1"' : ''}/>`).join('');
  const peaks = m.peaks.map(([x, z, r]) => `<path d="M${x - r * 0.8} ${z + r * 0.6}L${x} ${z - r * 0.8}L${x + r * 0.8} ${z + r * 0.6}z" fill="#a7c590" stroke="#2b2521" stroke-width="0.35"/>`).join('');
  const bar = (list, fill) => list.map(([a, b, c, d]) => `<rect x="${Math.min(a, c)}" y="${Math.min(b, d)}" width="${Math.abs(c - a)}" height="${Math.abs(d - b)}" fill="${fill}" rx="0.4"/>`).join('');
  return `<svg viewBox="-25 -23 50 46" aria-hidden="true"><rect x="-24" y="-22" width="48" height="44" rx="1.5" fill="#fffdf2" stroke="#2b2521" stroke-width="0.6"/>${bar(m.rivers, '#2a3a66')}${bar(m.walls, '#f08a9b')}${peaks}${pots}<rect x="-3" y="-20.5" width="6" height="6" rx="1" fill="#ee574c"/><rect x="-3" y="14.5" width="6" height="6" rx="1" fill="#3f7df2"/></svg>`;
}

const $ = id => document.getElementById(id);
const pct = v => Math.round(Math.min(1, Math.max(0.04, v)) * 100);

const PAGES = ['home', 'heroes', 'rank', 'howto', 'settings', 'room', 'result'];
const TABS = [
  ['home', '主页'], ['heroes', '英雄'], ['rank', '军衔'], ['howto', '玩法'], ['settings', '设置'], ['room', '联机'], ['result', '本局'],
];
const HOWTO_TABS = [['basic', '基础'], ['units', '兵种'], ['heroes', '英雄'], ['grow', '成长'], ['events', '事件'], ['keys', '操作']];
// 对局里也能翻的页面（主页有“开始游戏”，对局中不显示）
const GAME_TABS = ['heroes', 'howto', 'rank', 'settings'];
// 军衔越高，敌军多了些什么
// 军衔只改变敌军的打法：墨水规则两边永远一样
const FOE_PERKS = [
  ['每高一级', '敌军出兵、进攻更勤更早，更会出克制你的兵，英雄也召得更早（每个难度的敌军都会派英雄：简单约 2 分半、普通约 1 分钟后开始攒钱召唤，困难一开局就攒；敌方英雄比你的低 2 级，在战斗里同样升级）'],
  [RANKS[3].name, '敌方英雄开始轮换，不再只有铅笔骑士'],
  [RANKS[4].name, '敌军出击时会额外召一队潜行骑兵绕到侧翼，扑向你的弓手和坦克（你看不见它们，贴近了才显出发暗的影子；你的箭塔也看不见，出手才暴露）'],
  [RANKS[5].name, '敌军会攒墨水买科技'],
  [RANKS[6].name, '敌军开始集火你的英雄；圆规游侠和折纸师也会出现在对面'],
  [RANKS[8].name, '敌军进攻不再留人看家，倾巢而出'],
];
const FOE_PERK_TIERS = [0, 3, 4, 5, 6, 8];
const KEYS = [
  ['1～4 / 6～8', '出兵（再点蓝圈部署）'], ['5', '召唤英雄 / 选中英雄'], ['Q E R', '英雄技能'], ['G', '课间小游戏'],
  ['左键', '选中、框选'], ['右键', '移动 / 进攻'], ['T', '潜行 / 取消潜行'], ['Ctrl / ⌘ + A', '全选'], ['双击', '选中全部同类'],
  ['空格', '暂停'], ['H', '玩法说明'], ['O', '英雄页'], ['M / N', '音效 / 音乐'], ['F', '镜头回到城堡'],
  ['拖右键 / 中键', '旋转视角'], ['滚轮', '缩放'], ['WASD / 方向键', '平移'], ['Esc', '取消 / 关闭页面'],
];

export class Screens {
  constructor(app) {
    this.app = app;
    this.page = 'home';
    this.ctx = 'menu'; // menu = 主菜单；game = 对局中打开（自动暂停）；over = 结算
    this.heroTab = app.save.hero;
    this.howtoTab = 'basic';
    this.result = null;
    this.portraits = {};
    this.icons = {};
    this.pausedByBook = false;
    this.stageSel = null; // 主页上点选的那一关（null = 最新解锁的那关）
    this.wipeArmed = false;
    $('book').addEventListener('click', e => this.onClick(e));
    // 联机页：在验证码输入框里按回车 = 加入
    $('book').addEventListener('keydown', e => {
      if (e.key === 'Enter' && e.target && e.target.id === 'roomCode') { e.preventDefault(); this.app.sound.unlock(); this.app.mp.joinRoom(e.target.value); }
    });
  }

  portrait(vtype) {
    if (!this.portraits[vtype]) this.portraits[vtype] = UNITS[vtype] && UNITS[vtype].spell ? makeIcon(UNITS[vtype].icon) : makePortrait(vtype, 0);
    return this.portraits[vtype];
  }
  bossPortrait(type) {
    const k = 'boss_' + type;
    if (!this.portraits[k]) this.portraits[k] = makePortrait(type, 1);
    return this.portraits[k];
  }
  icon(k) {
    if (!this.icons[k]) this.icons[k] = makeIcon(k);
    return this.icons[k];
  }

  isOpen() { return !$('book').classList.contains('hidden'); }

  /* ---------------- 打开 / 关闭 / 翻页 ---------------- */
  open(page, ctx = 'menu') {
    this.ctx = ctx;
    this.page = PAGES.includes(page) ? page : 'home';
    this.wipeArmed = false;
    // 对局中翻本子：战斗先暂停（联机对局没法暂停，翻本子时战斗继续）
    if (ctx === 'game' && this.app.state === 'playing' && !(this.app.mp && this.app.mp.active)) { this.pausedByBook = true; this.app.state = 'paused'; }
    $('book').classList.remove('hidden');
    this.render();
  }

  close() {
    if (this.ctx !== 'game') return; // 菜单和结算里本子一直是开着的
    $('book').classList.add('hidden');
    if (this.pausedByBook) { this.pausedByBook = false; this.app.state = 'playing'; }
  }

  go(page) {
    if (this.ctx === 'game' && !GAME_TABS.includes(page)) return;
    this.page = PAGES.includes(page) ? page : 'home';
    this.wipeArmed = false;
    this.render();
  }

  // 数据变了（升级、点天赋、换英雄……）：把当前页重画一遍
  refresh() { if (this.isOpen()) this.render(); }

  showResult(data) {
    this.result = data;
    this.open('result', 'over');
  }

  onClick(e) {
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    const app = this.app, save = app.save, d = el.dataset;
    const click = () => { app.sound.unlock(); app.sound.play('click'); };
    switch (d.act) {
      case 'page': click(); this.go(d.page); break;
      case 'diff': click(); app.ui.setDiff(d.diff); break;
      case 'map': click(); app.setMap(d.map); break;
      case 'deck': {
        // 点一下带上 / 放下；满了就得先放下一个
        const deck = save.deck.slice(), i = deck.indexOf(d.unit);
        if (d.unit === DECK_CORE) { app.ui.toast(`${UNITS[DECK_CORE].name}是基础兵，每副卡组都带着`, ''); break; }
        if (i >= 0) deck.splice(i, 1);
        else if (deck.length < DECK_SIZE) deck.push(d.unit);
        else { app.sound.play('error'); app.ui.toast(`卡组已经有 ${DECK_SIZE} 个兵种了，先点掉一个再换`, 'warn'); break; }
        click();
        save.deck = UNIT_TYPES.filter(k => deck.includes(k));
        app.saveNow();
        this.refresh();
        break;
      }
      case 'stage-pick': click(); this.stageSel = +d.stage; this.refresh(); break;
      case 'stage':
        if (!validDeck(save.deck)) { app.sound.play('error'); app.ui.toast(`出战卡组要选满 ${DECK_SIZE} 个兵种`, 'warn'); break; }
        click(); app.startGame({ stage: +d.stage }); break;
      case 'start': if (!validDeck(save.deck)) { app.sound.play('error'); app.ui.toast(`出战卡组要选满 ${DECK_SIZE} 个兵种`, 'warn'); break; } click(); app.startGame(); break;
      case 'resume': click(); this.close(); break;
      case 'hero': click(); this.heroTab = d.hero; this.go('heroes'); break;
      case 'pick':
        if (this.ctx !== 'menu') break;
        click();
        // 最多带两位：点已经出战的 = 不带了；满了再点别的 = 换掉先选的那位。一位都不带也行
        if (save.heroes.includes(d.hero)) save.heroes = save.heroes.filter(k => k !== d.hero);
        else save.heroes = [...save.heroes, d.hero].slice(-2);
        if (save.heroes.length) save.hero = save.heroes[0];
        app.saveNow();
        this.refresh();
        break;
      case 'talent': {
        const U = HERO_UP[d.hero] && HERO_UP[d.hero][d.talent];
        if (!U || heroPoints(save) < 1 || save.up[d.hero][d.talent] >= U.max || heroLevel(save.heroXp) < U.req) break;
        save.up[d.hero][d.talent]++;
        app.saveNow();
        app.game.refreshTalents();
        app.sound.unlock();
        app.sound.play('capture');
        app.ui.refreshMeta();
        this.refresh();
        break;
      }
      case 'howto-tab': click(); this.howtoTab = d.tab; this.render(); break;
      case 'toggle': {
        click();
        save[d.key] = !save[d.key];
        app.saveNow();
        app.applySettings();
        this.render();
        break;
      }
      case 'wipe':
        if (!this.wipeArmed) { click(); this.wipeArmed = true; this.render(); break; }
        this.wipeArmed = false;
        app.resetSave();
        app.sound.play('lost');
        this.page = 'home';
        this.render();
        break;
      case 'again':
        click();
        // 联机打完：房主点「再来一局」就重开；加入者只能等房主
        if (app.mp.lastGame) { if (app.mp.isHost) app.mp.startHost(); }
        else app.startGame({ stage: app.stage });
        break;
      case 'menu': click(); app.backToMenu(); break;
      case 'mp-create': click(); app.mp.createRoom(); break;
      case 'mp-join': { click(); const el = $('roomCode'); app.mp.joinRoom(el ? el.value : ''); break; }
      case 'mp-start': click(); app.mp.startHost(); break;
      case 'mp-leave': click(); app.mp.leave(); break;
      case 'mp-leave-home': click(); app.mp.leave(); app.backToMenu(); break;
      case 'mp-copy': click(); app.mp.copy(); break;
      default: break;
    }
  }

  /* ---------------- 整体骨架 ---------------- */
  render() {
    const app = this.app, inGame = this.ctx === 'game', over = this.ctx === 'over';
    $('railTabs').innerHTML = TABS
      .filter(([k]) => (inGame ? GAME_TABS.includes(k) : k === 'result' ? over : true))
      .map(([k, name]) => `<button type="button" class="tab${this.page === k ? ' on' : ''}" data-act="page" data-page="${k}">${name}${k === 'heroes' && heroPoints(app.save) > 0 ? '<em title="有可以加的技能点"></em>' : ''}</button>`).join('');
    $('btnResume').classList.toggle('hidden', !inGame);
    for (const p of PAGES) $(`pg_${p}`).classList.toggle('on', p === this.page);
    const fn = this['render_' + this.page];
    if (fn) fn.call(this);
    // 每次翻页都从页首开始看
    const main = $('pages');
    if (main) main.scrollTop = 0;
  }

  /* ---------------- 主页 ---------------- */
  render_home() {
    const app = this.app, save = app.save, diff = app.ui.diff, H = HEROES[save.hero];
    const r = rankOf(save.rank), D = DIFFICULTY[diff];
    const sel = Math.min(this.stageSel === null ? save.stage : this.stageSel, save.stage, STAGES.length - 1), SB = STAGES[sel].boss;
    const winPct = save.games ? Math.round(save.wins / save.games * 100) : 0;
    $('pg_home').innerHTML = `
      <div class="home">
        <div class="home-main">
          <p class="kicker">一张草稿纸，两支铅笔画的大军</p>
          <h1 class="title">纸上战争<span class="badge3d">3D</span></h1>
          <div class="block">
            <div class="block-h"><b>闯关</b><span>一关一个 Boss：击败它（或拆掉红色城堡）就过关。已通过 ${Math.min(save.stage, STAGES.length)} / ${STAGES.length} 关。先点选一关，再点右边的「闯关」</span></div>
            <div class="stage-cards">${STAGES.map((s, i) => `<button type="button" class="map-card${i === sel ? ' on' : ''}" data-act="stage-pick" data-stage="${i}" title="${s.boss.tip}" ${i > save.stage ? 'disabled' : ''}><img src="${this.bossPortrait(s.boss.look)}" alt=""><b>${i + 1} · ${s.name}</b><i>${i < save.stage ? '已通关' : i === save.stage ? `${MAPS[s.map].name} · ${DIFFICULTY[s.diff].name}` : '打过上一关解锁'}</i></button>`).join('')}</div>
          </div>
          <div class="block">
            <div class="block-h"><b>难度</b><span>换难度 = 换一张纸、一张桌子</span></div>
            <div class="diff-cards">${['easy', 'normal', 'hard'].map(k => {
              const t = DIFFICULTY[k];
              return `<button type="button" class="diff-card${k === diff ? ' on' : ''}" data-act="diff" data-diff="${k}">
                <b>${t.name}</b><em>${THEMES[k].title}</em><i>胜利 +${t.rankWin} · 失败 −${t.rankLoss}</i></button>`;
            }).join('')}</div>
          </div>
          <div class="block">
            <div class="block-h"><b>地图</b><span>${save.map === 'random' ? '每局随机抽一张' : MAPS[save.map].desc}</span></div>
            <div class="map-cards">${MAP_IDS.map(k => {
              const m = MAPS[k];
              return `<button type="button" class="map-card${k === save.map ? ' on' : ''}" data-act="map" data-map="${k}" title="${m.desc}">${mapThumb(m)}<b>${m.name}</b><i>${m.tag} · ${m.pots.length} 个墨水瓶</i></button>`;
            }).join('')}<button type="button" class="map-card rnd${save.map === 'random' ? ' on' : ''}" data-act="map" data-map="random" title="每局随机抽一张地图"><span class="dice">?</span><b>随机</b><i>每局换一张</i></button></div>
          </div>
          <div class="block">
            <div class="block-h"><b>出战卡组</b><span>${save.deck.length} / ${DECK_SIZE} · 剑士必带，其余 ${UNIT_TYPES.length - 1} 个里挑 ${DECK_SIZE - 1} 个；对手带什么开局会亮出来</span></div>
            <div class="deck-cards">${UNIT_TYPES.map(k => {
              const U = UNITS[k], on = save.deck.includes(k);
              return `<button type="button" class="deck-card${on ? ' on' : ''}${k === DECK_CORE ? ' core' : ''}" data-act="deck" data-unit="${k}" title="${U.hint} · ${U.tip}"><em class="cat ${U.cat}">${UNIT_CATS[U.cat]}</em><img src="${this.portrait(k)}" alt=""><b>${U.name}</b><i>${k === DECK_CORE ? '必带' : U.cost}</i></button>`;
            }).join('')}</div>
            <div class="deck-note">${this.deckNote(save.deck)}</div>
          </div>
        </div>
        <aside class="home-side">
          <div class="home-cta">
            <button type="button" class="big-btn start${validDeck(save.deck) ? '' : ' dim'}" data-act="stage" data-stage="${sel}">闯关 · 第 ${sel + 1} 关</button>
            <span class="foe-note">Boss「${SB.name}」：${SB.tip}</span>
            <button type="button" class="big-btn ghost${validDeck(save.deck) ? '' : ' dim'}" data-act="start">自由对战</button>
            <span class="foe-note">敌军打法：${D.name} + ${r.name}加成 · 会派英雄 · 墨水规则两边相同</span>
          </div>
          <button type="button" class="panel" data-act="page" data-page="heroes">
            <span class="panel-h">英雄卡<em>点击更换</em></span>
            <span class="panel-body">${save.heroes.length ? save.heroes.map(k => `<img src="${this.portrait('hero_' + k)}" alt="${HEROES[k].name}">`).join('') : ''}<span><b>${save.heroes.map(k => HEROES[k].name).join(' + ') || '不带英雄'}</b><i>${save.heroes.length ? `带 ${save.heroes.length} 位 · 最多 2 位` : '卡组更薄，兵转得更快'}</i><em>英雄等级 Lv.${heroLevel(save.heroXp)}${heroPoints(save) > 0 ? ` · ${heroPoints(save)} 点技能点可用` : ''}</em></span></span>
          </button>
          <button type="button" class="panel" data-act="page" data-page="rank">
            <span class="panel-h">我的军衔<em>战绩</em></span>
            <span class="panel-body">${insigniaSVG(r.tier, 44)}<span><b>${r.name}</b><i>${r.max ? '最高军衔' : `${save.rank} / ${r.next} 升下一级`}</i><em>${save.games} 战 ${save.wins} 胜（${winPct}%）</em></span></span>
          </button>
          <div class="panel plain quick">
            <button type="button" data-act="page" data-page="room"><img src="${this.icon('dash')}" alt=""><span><b>联机对战</b><em>创建房间，把验证码发给朋友</em></span></button>
            <button type="button" data-act="page" data-page="howto"><img src="${this.icon('plane')}" alt=""><span><b>玩法说明</b><em>兵种克制、英雄、事件</em></span></button>
            <button type="button" data-act="page" data-page="settings"><img src="${this.icon('spd')}" alt=""><span><b>设置</b><em>音效、音乐、震动</em></span></button>
          </div>
        </aside>
      </div>`;
  }

  // 卡组的短评：哪些兵种没有东西克
  deckNote(deck) {
    if (deck.length < DECK_SIZE) return `还差 ${DECK_SIZE - deck.length} 个兵种`;
    const st = deckStyle(deck), why = { rush: '卡便宜、出得快：前 4 分钟抢瓶子、不停地压，别拖到下半场', late: '带着大件：前面守住、攒墨水，4:00 下半场墨水多了再一波推', turtle: '建筑和肉盾多：先守稳，靠塔和反击磨死对面', mid: '什么都带一点，看对手出什么再应对' }[st.key];
    const open = ['sword', 'archer', 'cavalry', 'tank', 'guard', 'mage', 'plane', 'balloon'].filter(k => !deck.some(t => beats(t, k)));
    const tips = [];
    if (open.length) tips.push(`<b class="warn">没有能克${open.map(k => UNITS[k].name).join('、')}的兵</b>`);
    if (!deck.some(t => UNITS[t].range >= 2.5 && UNITS[t].projectile !== 'shell')) tips.push('<b class="warn">没有打得到空军的兵（弓手 / 法师 / 图钉塔）</b>');
    if (!deck.includes('catapult') && !deck.includes('tank') && !deck.includes('balloon')) tips.push('拆城堡会比较慢（没带投石车、坦克或墨水气球）');
    return `<b class="style ${st.key}">${st.name}流</b> 平均 ${st.avg} 墨水 · ${why}<br>` + (tips.length ? tips.join(' · ') : '克制关系都覆盖到了');
  }

  /* ---------------- 联机：创建 / 加入房间 ---------------- */
  render_room() {
    const app = this.app, mp = app.mp, H = id => HEROES[id] || HEROES.knight;
    const me = HEROES[app.save.hero];
    let body;
    if (!mp.inRoom) {
      body = `
        <div class="block">
          <div class="block-h"><b>联机对战</b><span>和朋友各带一队人马，真人对真人</span></div>
          <p class="note-line">点「创建房间」会得到一个 <b>4 位验证码</b>，把它告诉朋友。朋友用同一个服务器打开游戏，点「加入房间」输入验证码就进来了。双方各用自己的出战英雄、天赋和等级，墨水规则完全一样。联机对局<b>不计军衔和英雄经验</b>，也不能暂停。</p>
          <p class="note-line soft">朋友要用同一个服务器打开游戏：同一台电脑用 <code>${location.host}</code>，局域网里用这台电脑的 IP（启动窗口里有写）。必须用「开始游戏」脚本启动，直接开网页没有联机服务器。</p>
          <div class="room-actions">
            <button type="button" class="big-btn start" data-act="mp-create" ${mp.busy ? 'disabled' : ''}>${mp.busy ? '正在连接…' : '创建房间'}</button>
            <label class="room-join">加入房间<input id="roomCode" maxlength="4" autocomplete="off" spellcheck="false" placeholder="验证码" ${mp.busy ? 'disabled' : ''}></label>
            <button type="button" class="big-btn ghost" data-act="mp-join" ${mp.busy ? 'disabled' : ''}>加入</button>
          </div>
          ${mp.error ? `<p class="room-error">${mp.error}</p>` : ''}
        </div>`;
    } else {
      const foe = mp.isHost ? mp.peerLoadout : mp.hostLoadout;
      const foeLine = mp.peerHere && foe
        ? `　·　对手：<img src="${this.portrait('hero_' + H(foe.id).key)}" alt=""><b>${H(foe.id).name}</b> Lv.${foe.level || 1}`
        : '';
      const status = mp.peerHere
        ? (mp.isHost ? '<b>对手已经来了。</b>点「开始对战」，双方同时进入战场。' : '<b>已经在房间里了。</b>等房主点「开始对战」。')
        : (mp.isHost ? '等待朋友用验证码加入…' : '等待房主…');
      body = `
        <div class="block">
          <div class="block-h"><b>${mp.isHost ? '你创建的房间' : '你加入的房间'}</b><span>${mp.isHost ? '把这个验证码告诉朋友' : '验证码'}</span></div>
          <div class="room-code" id="roomCodeBig">${mp.code}</div>
          <p class="room-status">${status}</p>
          <p class="room-lineup">我方出战：<img src="${this.portrait('hero_' + me.key)}" alt=""><b>${me.name}</b> Lv.${heroLevel(app.save.heroXp)}${foeLine}</p>
          <p class="note-line soft">你看到的自己永远是蓝军、在下方；对面看你也是这样。出战英雄以进入战场那一刻为准。</p>
          <div class="room-actions">
            ${mp.isHost ? `<button type="button" class="big-btn start" data-act="mp-start" ${mp.peerHere ? '' : 'disabled'}>开始对战</button>` : ''}
            <button type="button" class="big-btn ghost" data-act="mp-copy">复制验证码</button>
            <button type="button" class="big-btn ghost" data-act="mp-leave">离开房间</button>
          </div>
          ${mp.error ? `<p class="room-error">${mp.error}</p>` : ''}
        </div>`;
    }
    $('pg_room').innerHTML = `<div class="room-page">${body}</div>`;
  }

  /* ---------------- 英雄 ---------------- */
  render_heroes() {
    const app = this.app, save = app.save, lvl = heroLevel(save.heroXp), pts = heroPoints(save);
    const id = HEROES[this.heroTab] ? this.heroTab : 'knight', H = HEROES[id];
    const inGame = this.ctx === 'game';
    const chosen = save.hero, picked = save.heroes;
    $('pg_heroes').innerHTML = `
      <div class="roster">${HERO_IDS.map(k => {
        const h = HEROES[k];
        return `<button type="button" class="roster-card${k === id ? ' on' : ''}" data-act="hero" data-hero="${k}">
          <img src="${this.portrait('hero_' + k)}" alt="${h.name}">
          <b>${h.name}</b><span>${h.role}</span>
          ${picked.includes(k) ? '<i class="tag">出战中</i>' : ''}${save.played[k] ? `<em>出战 ${save.played[k]} 局</em>` : '<em>还没出过场</em>'}
        </button>`;
      }).join('')}</div>
      <div class="hero-detail">
        <div class="hd-left">
          <img class="hd-portrait" src="${this.portrait('hero_' + id)}" alt="${H.name}">
          <h2>${H.name}<small>${H.title}</small></h2>
          <p class="hd-role">${H.role}</p>
          <div class="statbars">${[
            ['生命', H.hp / 1000], ['攻击', H.dmg / H.atkInterval / 46], ['射程', H.range / 10], ['速度', H.speed / 6.5],
          ].map(([n, v]) => `<div><span>${n}</span><i><b style="width:${pct(v)}%"></b></i></div>`).join('')}</div>
          <p class="hd-passive">${H.passive}</p>
          <p class="hd-tip">${H.tip}</p>
          <div class="hd-level">
            <b>英雄等级 Lv.${lvl}</b>
            <span class="pts${pts > 0 ? ' hot' : ''}">可用技能点 ${pts}</span>
            <div class="xpbar"><i style="width:${lvl >= HERO_MAX_LEVEL ? 100 : (save.heroXp - heroXpFor(lvl)) / (heroXpFor(lvl + 1) - heroXpFor(lvl)) * 100}%"></i></div>
            <span class="wide">${lvl >= HERO_MAX_LEVEL ? '已满级' : `经验 ${save.heroXp} / ${heroXpFor(lvl + 1)}`} · 所有英雄共用这一份等级</span>
          </div>
          ${inGame
            ? `<p class="hd-note">对局进行中，本局带的英雄是「${picked.map(k => HEROES[k].name).join('、') || '无'}」。换英雄要回到主页。</p>`
            : `<button type="button" class="big-btn pick${picked.includes(id) ? ' isOn' : ''}" data-act="pick" data-hero="${id}">${picked.includes(id) ? '出战中 · 点一下不带' : `带上这位英雄（已带 ${picked.length} / 2）`}</button>`}
        </div>
        <div class="hd-right">
          <h3>技能</h3>
          <div class="skill-list">${H.skills.map((k, i) => {
            const S = SKILLS[k], ult = i === 2, locked = ult && !save.up[id][k];
            return `<div class="skill-row${locked ? ' locked' : ''}">
              <span class="sk-ico"><img src="${this.icon(k)}" alt=""><kbd>${S.key}</kbd></span>
              <div class="sk-txt"><b>${S.name}${ult ? '<em>大招</em>' : ''}</b><span>${S.desc}</span></div>
              <i class="sk-cd">冷却 ${S.cd} 秒</i>
              ${locked ? `<button type="button" class="unlock" data-act="talent" data-hero="${id}" data-talent="${k}" ${lvl < HERO_UP[id][k].req || pts < 1 ? 'disabled' : ''}>解锁</button>` : ''}
            </div>`;
          }).join('')}</div>
          <h3>天赋<span class="hint">每升 1 级得 1 点技能点，所有英雄共用</span></h3>
          <div class="uprows">${H.talents.map(k => {
            const U = HERO_UP[id][k], v = save.up[id][k], locked = lvl < U.req;
            return `<div class="uprow${locked ? ' locked' : ''}">
              <div class="upname"><b>${U.name}</b><span>${U.desc}</span>${locked ? `<em>需要英雄 ${U.req} 级</em>` : ''}</div>
              <div class="pips">${Array.from({ length: U.max }, (_, i) => `<i class="${i < v ? 'on' : ''}"></i>`).join('')}</div>
              <button type="button" class="plus" data-act="talent" data-hero="${id}" data-talent="${k}" ${v >= U.max || pts < 1 || locked ? 'disabled' : ''}>+</button>
            </div>`;
          }).join('')}</div>
        </div>
      </div>`;
  }

  /* ---------------- 军衔 / 战绩 ---------------- */
  render_rank() {
    const save = this.app.save, r = rankOf(save.rank);
    const winPct = save.games ? Math.round(save.wins / save.games * 100) : 0;
    const perkTier = t => t <= r.tier;
    $('pg_rank').innerHTML = `
      <div class="rank">
        <div class="rank-side">
          <div class="rank-now">
            ${insigniaSVG(r.tier, 86)}
            <b>${r.name}</b>
            <span>${r.max ? '已是最高军衔' : `军衔积分 ${save.rank} · 再 ${r.next - save.rank} 分升到下一级`}</span>
            <div class="xpbar big"><i style="width:${r.frac * 100}%"></i></div>
          </div>
          <h3>战绩</h3>
          <div class="record">
            <div><b>${save.games}</b><span>总对局</span></div>
            <div><b>${save.wins}</b><span>胜利</span></div>
            <div><b>${save.games - save.wins}</b><span>失败</span></div>
            <div><b>${save.games ? winPct + '%' : '—'}</b><span>胜率</span></div>
            <div><b>${save.mgPlayed}</b><span>小游戏</span></div>
            <div><b>Lv.${heroLevel(save.heroXp)}</b><span>英雄等级</span></div>
          </div>
          <h3>英雄出战次数</h3>
          <div class="usage">${HERO_IDS.map(k => `<div><img src="${this.portrait('hero_' + k)}" alt=""><span>${HEROES[k].name}</span><b>${save.played[k]}</b></div>`).join('')}</div>
        </div>
        <div class="rank-main">
          <h3>军衔阶梯</h3>
          <div class="ladder">${RANKS.map((q, i) => `<div class="rung${i === r.tier ? ' now' : i < r.tier ? ' done' : ''}">${insigniaSVG(i, 26)}<b>${q.name}</b><span>${q.pts} 分</span></div>`).join('')}</div>
          <h3>军衔越高，对手越强</h3>
          <ul class="perks">${FOE_PERKS.map(([a, b], i) => `<li class="${perkTier(FOE_PERK_TIERS[i]) ? 'have' : ''}"><b>${a}</b>${b}</li>`).join('')}</ul>
          <p class="note-line"><b>墨水规则两边永远一样</b>：基础收入、墨水瓶、英雄和科技的价钱都相同，难度和军衔都不给敌军多一分墨水，只改变它的打法。</p>
          <p class="note-line">困难难度和上尉以上的敌军会<b>集火你的英雄</b>、按你的部队构成出克制兵，并且不会拿一两队兵来送——攒到和你家底差不多才一波压过来。</p>
          <p class="note-line">赢了加分（4 分钟内速胜再 +5），输了扣分但不低于 0。难度越高，赢一次加得越多、输一次扣得越少。</p>
        </div>
      </div>`;
  }

  /* ---------------- 玩法 ---------------- */
  render_howto() {
    const save = this.app.save;
    const tab = HOWTO_TABS.some(([k]) => k === this.howtoTab) ? this.howtoTab : 'basic';
    const MX = UNIT_TYPES.filter(k => k !== 'hut' && k !== 'medic'); // 克制表里列出来的
    let body = '';
    if (tab === 'basic') body = `
      <div class="how-grid">
        <div><h4>目标</h4><p>拆掉红色的敌方城堡（总共 ${BASE.shell + BASE.hp} 血：外壳 ${BASE.shell} + 本体 ${BASE.hp}，自带一座会自动开火的箭塔），同时守住自己的蓝色城堡。</p></div>
        <div><h4>墨水</h4><p>唯一的资源，随时间增加。地图上有几个墨水瓶（看地图，2～5 个），让部队站进虚线圈 4 秒即可占领，每个 +1.6/秒（正中间戴金盖子的大瓶子 +2.6/秒；<b>瓶子越多，后面的给得越少</b>：第二个只算 80%、第三个 60%……），还能在瓶子旁直接出兵。部队数量没有上限。</p></div>
        <div><h4>出战卡组</h4><p>一局只能带 6 张卡（近战、远程、空军、攻城、建筑、法术都算）：剑士必带，其余 14 张里挑 5 张，在主页上选。对手带了什么，开局会亮在右上角——<b>绿框</b>是你带了能克它的兵，<b>红框</b>是你的卡组里没有克它的。看对手带什么再决定多出哪种兵。</p></div>
        <div><h4>出兵</h4><p><b>可以按住卡片直接拖到战场上松手。</b>点兵种卡片（或按 1～4、6～8），再在蓝色虚线圈里点一下。按住 Shift 可以连续部署。</p></div>
        <div><h4>兵放下去就自己打</h4><p>默认不用指挥。<b>放在城堡左 / 中 / 右，这一队就走左 / 中 / 右路</b>；放在自己的墨水瓶旁边，就走那个瓶子所在的路；<b>放在城堡后面是防守</b>，守在原地不走。兵沿路去占还没到手的墨水瓶，这一路的瓶子都到手了就守在最前面的瓶子旁边。<b>屏幕顶上有一个冲锋号的倒计时，每 45 秒响一次：一响，所有守着瓶子的兵一起冲向敌方城堡</b>，冲出去的打到底；之后再放的兵等下一次号。对手的冲锋号和你是同一时刻响的。瓶子被抢了它们会自己回头去夺，地图上出现墨水快递，最近的一队会顺路去捡。想自己圈选、下令、潜行，到「设置」里打开「手动指挥」。</p></div>
        <div><h4>手牌</h4><p>卡组里的 6 张兵种卡加上你带的英雄卡（0～2 张）洗成一摞，<b>手里一次只有 4 张，出一张补一张</b>，右边能看到下一张是什么。对手也一样。<b>金卡</b>：补上来的兵种卡有 12% 的概率镶金边，打出来直接是二星（拿去合成就多升一星）。<b>转运</b>：花 20 墨水把手牌全部换掉重抽。</p></div>
        <div><h4>英雄卡</h4><p>在「英雄」页挑最多两位带进卡组，一位都不带也行（卡组更薄，兵转得更快）。英雄抽到才能出，第一次出场花墨水，之后免费。<b>场上同时只有一位英雄</b>：这位倒下了，另一位的牌马上就能抽到；倒下的那位要等复活时间到了才会再被抽到。英雄的技能自己放。</p></div>
        <div><h4>守方优势</h4><p>离自己城堡 10 格以内作战的部队，伤害 +20%。领先的一方推过来要付出代价，落后的一方守得住，再靠偷瓶子翻回来。</p></div>
        <div><h4>合成进化</h4><p><b>把卡拖到场上同兵种的队伍身上</b>（在哪都行，不用在蓝圈里），不新出一队，而是让那一队<b>升一星</b>：全队回满血、个头变大，生命和攻击大涨，还会<b>进化出新本事</b>，三星更强。有小概率「好运」一次连升两星。${Object.keys(EVO).map(k => `<b>${UNITS[k].name} → ${EVO[k].name}</b>：${EVO[k].desc}`).join('；')}。</p></div>
        <div><h4>手动指挥 · 自动指挥</h4><p>对局下方「部队」一栏有四个按钮：<b>占城</b>（部队自己分头去占墨水瓶，占完守在最前面的瓶子旁）、<b>进攻</b>（全军直奔敌方城堡）、<b>回防</b>（全军回城堡门口）、<b>手动</b>（全靠自己选、自己点）。还有<b>集结</b>：什么兵都不选，直接点一下地图，全军就去那里（点敌方城堡 = 进攻，点自己的城堡 = 回防）。新出的兵会自动按当前方针行动——你只管出什么兵、出在哪。手机上默认是「占城」，电脑上默认「手动」。亲手给某支部队下了命令，它就归你管，再点一次方针按钮全军重新听指挥。</p></div>
        <div><h4>翻盘：偷瓶子</h4><p>墨水瓶被占着的时候会慢慢攒下一笔墨水（每秒 0.6，最多 70）。<b>把对手的瓶子抢过来，这笔墨水就归你</b>——对手占得越久越值得偷。落后的时候别硬碰硬：派一队骑兵或开着潜行（T）的小队绕到对手后方的瓶子，抢一个就能回一大口血，对手的收入也跟着掉。</p></div>
        <div><h4>手动指挥 · 指挥</h4><p>左键点选，右键点地面移动、点敌人集火；空地上拖动框选。<b>右键点没有敌人的空地 = 撤</b>：部队放下手里的目标直接走，到地方之前不接战也不还手；点在敌人身边（或直接点敌人）则是走过去打。隔着墙或河够不着的敌人，近战兵不会去追；被对面隔墙打了会整队绕路过去。部队只在身边不远处接战，站定的弓手和坦克只在射程内开火。</p></div>
        <div><h4>手动指挥 · 点到边框外或障碍上</h4><p>目标会被挪到最近的可行走位置，落点标记画在部队真正会去的地方。</p></div>
        <div><h4>英雄</h4><p>按 5 在城堡召唤出战英雄，选中后按 Q / E / R 放技能。英雄在附近时，敌军的阵亡都会变成他的经验。箭塔优先射英雄，英雄拆城堡很慢——带够部队再去。</p></div>
        <div><h4>布防与外壳</h4><p>城堡分两层：<b>外壳</b>（城墙、角楼、箭塔）和<b>本体</b>，总血量不变。攻打城堡先打破外壳，本体才会掉血；外壳一破，城墙和箭塔一起塌。</p></div>
        <div><h4>地图</h4><p>主页上可以选地图（或者每局随机）：<b>三瓶对峙</b>最均衡；<b>墨水河</b>只有三座桥能过，两边各有两个家门口的瓶子；<b>大平原</b>五个瓶子、没什么遮挡；<b>之字长廊</b>被两道橡皮墙折成之字。城堡的箭塔够不着任何一个墨水瓶的营地，营地里的坦克和弓手也够不着城堡。</p></div>
        <div><h4>地形</h4><p>每张地图都关于中心对称，两边拿到的完全一样。<b>纸山可以爬</b>：走上去速度变慢（×0.55），远程单位站在山上<b>射程 +15%</b>；从山脚切过去近就直接爬，横穿整座山会绕路。<b>墨渍</b>踩上去走得慢一点（×0.7）。树、纸团、<b>橡皮墙</b>和<b>墨水河</b>挡路（箭和炮弹能飞过去）。</p></div>
        <div><h4>手动指挥 · 潜行与偷袭</h4><p>选中部队按 <b>T</b>（或技能栏的「潜行」按钮，没选部队就是全军）进入潜行：移动变慢，人变成深色的影子、脚下有一圈灰环。<b>敌人要贴到很近才发现得了，箭塔也看不见</b>，潜行的部队路过敌人不会自己接战——只有你右键指定目标，或者敌人贴脸，才动手。<b>对手潜行的部队你也看不见</b>，贴近了才显形。从隐匿中打出的<b>第一击伤害翻倍</b>（偷袭），出手或挨打后暴露 6 秒，脱离战斗后自动重新隐匿，可以打了就跑。英雄也能潜行，但一放技能就暴露。</p></div>
        <div><h4>联机对战</h4><p>主页点「联机」：创建房间会得到一个 <b>4 位验证码</b>，朋友用同一个服务器打开游戏、输入验证码加入，房主点「开始对战」。两边各用自己的出战英雄、天赋和等级，你看到的自己永远是蓝军。联机对局不计军衔和英雄经验，不能暂停，没有课间小游戏。</p></div>
        <div><h4>手动指挥 · 城里布防</h4><p>右键自己的城堡，部队会从正面的门洞走进院子。<b>外壳没破时，城里的部队打不到</b>，远程兵可以往外射；外壳一破驻军就暴露了。箭塔每局随机架在一座角楼上（平顶带炮的那座，别的角楼是尖顶），射程从它自己的位置算，离它远的那一侧更好攻——敌军也会优先从那一侧压过来。</p></div>
        <div><h4>下半场</h4><p>从 4:00 开始，<b>双方墨水收入各 +4/秒</b>（计时变成金色），一直持续到对局结束——对只有一两个瓶子的一方差不多是翻倍。<b>快攻</b>卡组（斥候、爆竹兵、骑兵这些便宜卡）要在这之前打出优势；<b>后期</b>卡组（巨人、坦克、墨水气球）前面守住，熬到这里才出得动大件；<b>龟缩</b>卡组靠图钉塔、折纸屋和盾兵先守稳。主页的卡组下面会写你这副是哪一流，对手是哪一流开局也会亮出来。</p></div>
        <div><h4>加时赛</h4><p>对局超过 7 分钟后墨水开始干涸，双方城堡持续失去生命（计时变红）。拖得越久，敌军进攻也越勤。两边城堡同一刻见底时，总血量多的赢，一样多就看谁消灭的敌人多。</p></div>
      </div>`;
    else if (tab === 'units') body = `
      <div class="unit-grid">${UNIT_TYPES.map(k => {
        const U = UNITS[k];
        return `<div class="unit-card"><em class="cat ${U.cat}">${UNIT_CATS[U.cat]}</em><img src="${this.portrait(k)}" alt=""><b>${U.squadName}</b><div class="crs">${this.app.ui.counterHTML(k)}</div><p>${U.tip}</p><em>${U.spell ? '法术' : U.building ? '建筑' : U.count + ' 个'} · ${U.cost} 墨水</em></div>`;
      }).join('')}</div>
      <div class="matrix-wrap"><b>克制表</b><span>横着看：这一行的兵打这一列的兵。<i class="g">绿 = 克制</i> <i class="r">红 = 被克</i>。对局里选中部队（或点了兵种卡片）时，敌人脚下也会亮绿圈 / 红圈。</span>
        <table class="matrix"><tr><th></th>${MX.map(k => `<th><img src="${this.portrait(k)}" alt=""><em>${UNITS[k].name}</em></th>`).join('')}</tr>${MX.map(a => `<tr><th><img src="${this.portrait(a)}" alt=""><em>${UNITS[a].name}</em></th>${MX.map(b => `<td class="${a === b ? 'self' : beats(a, b) ? 'g' : beats(b, a) ? 'r' : ''}">${a === b ? '' : beats(a, b) ? '克' : beats(b, a) ? '怕' : '·'}</td>`).join('')}</tr>`).join('')}</table></div>
      <div class="tech-row">${Object.keys(TECHS).map(k => { const T = TECHS[k]; return `<div><img src="${this.icon(T.icon)}" alt=""><b>${T.name}</b><span>${T.desc} ${T.per} / 级，${T.costs.length} 级</span></div>`; }).join('')}</div>`;
    else if (tab === 'heroes') body = `
      <div class="hero-grid">${HERO_IDS.map(k => {
        const H = HEROES[k];
        return `<button type="button" class="hero-brief" data-act="hero" data-hero="${k}"><img src="${this.portrait('hero_' + k)}" alt=""><b>${H.name}<i>${H.role}</i></b><p>${H.passive}</p><span>${H.skills.map(s => `<img src="${this.icon(s)}" alt="">${SKILLS[s].name}`).join('')}</span></button>`;
      }).join('')}</div>
      <p class="note-line">英雄受到小兵的伤害按 80% 计算（打得过同等身价的兵，但两倍身价的剑士或盾兵围上去就能把他按住），阵亡后过一会儿能在城堡免费重新召唤。点卡片可以查看完整技能和天赋。</p>
      <p class="note-line"><b>箭塔优先射英雄</b>，对英雄的伤害是 1.8 倍；英雄拆城堡很慢（伤害只有一半）。近战英雄别一个人硬扛箭塔，带够部队再去。敌方英雄的等级跟着你的英雄走（比你低 2 级）。</p>
      <p class="note-line">技能都要按 Q / E / R 再点一个位置：打人的技能找人堆放，护盾和治疗找伤员放。<b>圆规游侠</b>的画圆和同心圆以自己为圆心，点哪儿都一样；<b>折纸师</b>折出来的纸兵和普通剑士一样可以框选、下命令。</p>`;
    else if (tab === 'grow') body = `
      <div class="how-grid">
        <div><h4>英雄经验</h4><p>打赢、打输、玩小游戏都会给英雄经验，永久保留，所有英雄共用一个等级。每升 1 级得 1 点技能点。</p></div>
        <div><h4>天赋</h4><p>在「英雄」页给每位英雄分别加点：攻击、生命、技能强化、光环，3 级解锁大招。对局中点天赋立即生效。</p></div>
        <div><h4>战斗内升级</h4><p>英雄在附近时敌军阵亡会变成他的经验，一场里最多升到 5 级，每级生命和攻击 +6%（局外的英雄等级每级 +4%）。敌方英雄也一样会在战斗里升级，别让它在你的兵堆里白吃经验。</p></div>
        <div><h4>军衔</h4><p>从列兵到上将共 15 级。军衔越高敌军打得越勤、越准，详见「军衔」页。墨水收入两边永远一样。</p></div>
      </div>`;
    else if (tab === 'events') body = `
      <div class="how-grid">
        <div><h4>墨水快递</h4><p>地图上出现一个包裹，谁先碰到就 +70 墨水。</p></div>
        <div><h4>滚动的铅笔</h4><p>红条纹带预警 2 秒，然后一支巨大的铅笔沿条纹带滚过去，压到的部队会被揉成纸团。记得把部队挪开。</p></div>
        <div><h4>胶水滩</h4><p>踩进去的部队移速只剩 42%。</p></div>
        <div><h4>课间小游戏</h4><p>开局 30 秒后出现，之后每局冷却 50 秒（按 G）。接墨滴、削铅笔、擦掉涂鸦；玩的时候战斗暂停，奖励墨水、限时增益和英雄经验。</p></div>
      </div>`;
    else body = `<div class="keys-table">${KEYS.map(([k, v]) => `<div><kbd>${k}</kbd><span>${v}</span></div>`).join('')}</div>`;
    $('pg_howto').innerHTML = `
      <h2 class="pg-title">怎么玩</h2>
      <div class="subtabs">${HOWTO_TABS.map(([k, n]) => `<button type="button" data-act="howto-tab" data-tab="${k}" class="${k === tab ? 'on' : ''}">${n}</button>`).join('')}</div>
      ${body}`;
  }

  /* ---------------- 设置 ---------------- */
  render_settings() {
    const save = this.app.save;
    const row = (key, name, desc) => `<div class="setrow"><div><b>${name}</b><span>${desc}</span></div><button type="button" class="switch${save[key] ? ' on' : ''}" data-act="toggle" data-key="${key}" aria-pressed="${save[key] ? 'true' : 'false'}"><i></i><em>${save[key] ? '开' : '关'}</em></button></div>`;
    $('pg_settings').innerHTML = `
      <h2 class="pg-title">设置</h2>
      <h3>声音和画面</h3>
      ${row('sfx', '音效', '出兵、开火、技能的声音（对局中按 M）')}
      ${row('music', '音乐', '背景音乐（对局中按 N）')}
      ${row('shake', '画面震动', '英雄技能、城堡倒塌时镜头会晃一下')}
      ${row('hints', '新手便签', '对局左上角的玩法提示')}
      <h3>操作</h3>
      ${row('manual', '手动指挥', '关（默认）：兵放下去就自己沿路打，不用管。开：自己圈选、点地图下令，还能潜行（下一局生效）')}
      <h3>存档</h3>
      <p class="note-line">军衔、英雄经验、天赋和设置都保存在这台电脑的浏览器里（localStorage），换浏览器或清缓存会丢失。</p>
      <button type="button" class="big-btn danger${this.wipeArmed ? ' armed' : ''}" data-act="wipe">${this.wipeArmed ? '再点一次，确认清空全部进度' : '清空存档，从头开始'}</button>`;
  }

  /* ---------------- 本局结算 ---------------- */
  render_result() {
    const app = this.app, g = app.game, s = g.stats[0], data = this.result;
    if (!data) { $('pg_result').innerHTML = '<p class="note-line">这局还没有结果。</p>'; return; }
    const rw = data.rewards, H = g.heroDef;
    const mm = Math.floor(g.time / 60), ss = String(Math.floor(g.time % 60)).padStart(2, '0');
    // 联机对局：不计军衔和英雄经验；房主可以带对面再来一局
    if (rw.mp) {
      const mp = app.mp;
      $('pg_result').innerHTML = `
      <div class="result">
        <h2 class="res-title ${data.win ? 'win' : 'lose'}">${data.win ? '胜利！' : '城堡被拆了…'}</h2>
        <p class="res-sub">${data.win ? '对面那张草稿纸归你了。' : '这局输给对面了。回房间再来一局？'}</p>
        <div class="res-stats">
          <div><b>${s.kills}</b><span>消灭敌人</span></div>
          <div><b>${s.losses}</b><span>损失单位</span></div>
          <div><b>${Math.round(s.spent)}</b><span>消耗墨水</span></div>
          <div><b>${mm}:${ss}</b><span>用时</span></div>
          <div><b>Lv.${g.heroBattle.level}</b><span>英雄战斗等级</span></div>
        </div>
        <p class="note-line">联机对战不计军衔和英雄经验。</p>
        <div class="res-actions">
          ${mp.isHost ? `<button type="button" class="big-btn" data-act="again" ${mp.peerHere && mp.inRoom ? '' : 'disabled'}>再来一局</button>` : '<span class="note-line soft">等房主开始下一局…</span>'}
          <button type="button" class="big-btn ghost" data-act="menu">返回房间</button>
          <button type="button" class="big-btn ghost" data-act="mp-leave-home">离开房间</button>
        </div>
      </div>`;
      return;
    }
    // 闯关：不动军衔，赢了解锁下一关
    if (rw.stage !== null && rw.stage !== undefined) {
      const S = STAGES[rw.stage], next = rw.stage + 1 < STAGES.length;
      $('pg_result').innerHTML = `
      <div class="result">
        <h2 class="res-title ${data.win ? 'win' : 'lose'}">${data.win ? (next ? `第 ${rw.stage + 1} 关 过关！` : '全部通关！') : '城堡被拆了…'}</h2>
        <p class="res-sub">${data.win ? (next ? `「${S.boss.name}」被揉成了纸团。下一关：${STAGES[rw.stage + 1].name}。` : `最后的「${S.boss.name}」也倒下了，整本作业本都是你的。`) : `没挡住「${S.boss.name}」。提示：${S.boss.tip}。`}</p>
        <div class="res-stats">
          <div><b>${s.kills}</b><span>消灭敌人</span></div>
          <div><b>${s.losses}</b><span>损失单位</span></div>
          <div><b>${Math.round(s.spent)}</b><span>消耗墨水</span></div>
          <div><b>${mm}:${ss}</b><span>用时</span></div>
          <div><b>Lv.${g.heroBattle.level}</b><span>英雄战斗等级</span></div>
        </div>
        <div class="res-rewards">
          <div><img src="${this.portrait('hero_' + H.key)}" alt=""><span><b>英雄经验 +${rw.heroXp}</b><em>${rw.heroUp ? `升到 Lv.${rw.heroLevel}，获得技能点！` : `当前 Lv.${rw.heroLevel}`}</em></span></div>
        </div>
        <div class="res-actions">
          ${data.win && next ? `<button type="button" class="big-btn" data-act="stage" data-stage="${rw.stage + 1}">下一关</button>` : ''}
          <button type="button" class="big-btn${data.win && next ? ' ghost' : ''}" data-act="again">再打一次</button>
          <button type="button" class="big-btn ghost" data-act="menu">返回主页</button>
        </div>
      </div>`;
      return;
    }
    const rankLine = rw.rankDelta === 0 ? '军衔不变' : `军衔 ${rw.rankDelta > 0 ? '+' : ''}${rw.rankDelta}`;
    $('pg_result').innerHTML = `
      <div class="result">
        <h2 class="res-title ${data.win ? 'win' : 'lose'}">${data.win ? '胜利！' : '城堡被拆了…'}</h2>
        <p class="res-sub">${data.win ? '红色城堡被揉成了一堆纸团，这张草稿纸归你了。' : '蓝军的城堡散架了。换个英雄、换套打法，再来一局？'}</p>
        <div class="res-stats">
          <div><b>${s.kills}</b><span>消灭敌人</span></div>
          <div><b>${s.losses}</b><span>损失单位</span></div>
          <div><b>${Math.round(s.spent)}</b><span>消耗墨水</span></div>
          <div><b>${mm}:${ss}</b><span>用时</span></div>
          <div><b>Lv.${g.heroBattle.level}</b><span>英雄战斗等级</span></div>
        </div>
        <div class="res-rewards">
          <div class="${rw.rankDelta >= 0 ? 'up' : 'down'}">${insigniaSVG(rw.after.tier, 34)}<span><b>${rw.after.name}</b><em>${rankLine}${rw.rankUp ? ' · 晋升！' : rw.rankDown ? ' · 降级了' : ''}</em></span></div>
          <div><img src="${this.portrait('hero_' + H.key)}" alt=""><span><b>英雄经验 +${rw.heroXp}</b><em>${rw.heroUp ? `升到 Lv.${rw.heroLevel}，获得技能点！` : `当前 Lv.${rw.heroLevel}`}</em></span></div>
        </div>
        ${rw.heroUp ? '<p class="res-tip">有新的技能点：去「英雄」页给喜欢的英雄加点。</p>' : ''}
        <div class="res-actions">
          <button type="button" class="big-btn" data-act="again">再来一局</button>
          <button type="button" class="big-btn ghost" data-act="page" data-page="heroes">看看英雄</button>
          <button type="button" class="big-btn ghost" data-act="menu">返回主页</button>
        </div>
      </div>`;
  }
}
