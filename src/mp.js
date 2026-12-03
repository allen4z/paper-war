// 联机会话：房间（创建 / 加入 / 验证码）、开局、每帧推进、掉线处理。
// 房主的浏览器跑整局模拟；加入者把自己的指令发给房主、收战场快照来显示。细节在 game.js 的「联机」一节
import { Net } from './net.js';
import { pickTowerCorners } from './world.js';
import { HEROES, DEFAULT_DECK, validDeck } from './config.js';
import { heroLevel } from './save.js';

export const MP_RATE = 1 / 15; // 房主每秒发 15 次战场快照
const defaultLoadout = () => ({ id: 'knight', up: {}, level: 1, deck: DEFAULT_DECK });

export class Mp {
  constructor(app) {
    this.app = app;
    this.net = new Net();
    this.active = null; // 对局中的角色：'host' | 'guest'
    this.lastGame = false; // 结算页是不是联机对局的
    this.error = ''; // 联机页上显示的错误
    this.busy = false;
    this.peerLoadout = null; // 对面用的英雄、天赋、等级
    this.hostLoadout = null; // （加入者这边）房主的出战配置
    this.acc = 0;
    this.overSent = false;
    this.winner = 0;
    this.net.on('data', d => this.onPeer(d));
    this.net.on('bin', b => { if (this.active === 'guest') this.app.game.applySnapshot(b); });
    this.net.on('peerJoined', () => this.peerChanged());
    this.net.on('peerLeft', why => this.peerLeft(why));
    this.net.on('lost', () => this.lost());
  }

  get inRoom() { return !!this.net.code; }
  get isHost() { return this.net.role === 'host'; }
  get peerHere() { return this.net.peer; }
  get code() { return this.net.code; }
  // 我方的出战配置：英雄、天赋、局外等级（联机时红方英雄也按真人规则算，房主需要知道这些）
  loadout() {
    const a = this.app, id = a.save.hero;
    // heroes / ups：这一局带的英雄卡（0～2 位）和各自的天赋
    const heroes = a.save.heroes.slice(0, 2), ups = {};
    for (const h of heroes) ups[h] = { ...(a.save.up[h] || {}) };
    return { id: heroes[0] || id, up: { ...(a.save.up[heroes[0] || id] || {}) }, level: heroLevel(a.save.heroXp), deck: validDeck(a.save.deck) ? a.save.deck : DEFAULT_DECK, heroes, ups };
  }
  refresh() { const s = this.app.screens; if (s.isOpen() && s.page === 'room') s.render(); }

  // 复制验证码（不行就选中它让人手动复制）
  copy() {
    const code = this.net.code, app = this.app;
    if (!code) return;
    const fallback = () => {
      const el = document.getElementById('roomCodeBig');
      if (el && window.getSelection) {
        const r = document.createRange();
        r.selectNodeContents(el);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
      }
      app.ui.toast('验证码已经选中，按 Ctrl / ⌘ + C 复制', 'warn');
    };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code).then(() => app.ui.toast(`验证码 ${code} 已复制`, 'me'), fallback);
    else fallback();
  }

  /* ---------------- 房间 ---------------- */
  async createRoom() {
    this.error = ''; this.busy = true; this.refresh();
    try { await this.net.createRoom(); this.peerLoadout = null; this.lastGame = false; } catch (e) { this.error = e.message; }
    this.busy = false; this.refresh();
  }

  async joinRoom(code) {
    code = String(code || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{4}$/.test(code)) { this.error = '验证码是 4 位字母或数字'; this.refresh(); return; }
    this.error = ''; this.busy = true; this.refresh();
    try {
      await this.net.joinRoom(code);
      this.peerLoadout = null;
      this.lastGame = false;
      // 进了房间先自报家门，房主才知道对面用什么英雄
      if (this.net.peer && !this.isHost) this.net.send({ t: 'who', loadout: this.loadout() });
    } catch (e) { this.error = e.message; }
    this.busy = false; this.refresh();
  }

  leave() {
    const app = this.app, inGame = !!this.active;
    this.net.leave();
    this.stopGame();
    this.error = '';
    this.peerLoadout = null;
    this.lastGame = false;
    // 对局中离开：回到主页（backToMenu 会打开房间页，这时已经不在房间里了，所以是主页）
    if (inGame || app.state === 'playing') { app.backToMenu(); app.screens.go('home'); return; }
    if (app.screens.page === 'room') app.screens.go('home'); else app.screens.refresh();
  }

  peerChanged() {
    this.peerLoadout = null;
    // 加入者先自报家门，房主才知道对面用什么英雄
    if (this.net.peer && this.net.role === 'guest') this.net.send({ t: 'who', loadout: this.loadout() });
    this.refresh();
  }

  peerLeft(why) {
    const app = this.app;
    const inGame = !!this.active;
    this.stopGame();
    this.lastGame = false;
    if (why === 'host') {
      // 房主走了房间就散了
      this.net.leave();
      if (inGame) app.backToMenu(); else this.refresh();
      app.ui.toast(inGame ? '房主断线了，这局结束' : '房主离开了，房间散了', 'warn');
    } else {
      if (inGame) app.backToMenu(); else this.refresh();
      app.ui.toast(inGame ? '对方断线了，这局结束。房间还留着，可以等他回来' : '对方离开了房间，可以等下一个人加入', 'warn');
    }
  }

  lost() {
    const app = this.app;
    this.net.drop();
    this.stopGame();
    this.lastGame = false;
    if (app.state === 'playing') app.backToMenu(); else app.screens.refresh();
    app.ui.toast('和联机服务器断开了', 'warn');
  }

  /* ---------------- 对局 ---------------- */
  // 房主点「开始对战」
  startHost() {
    const app = this.app;
    if (!this.inRoom || !this.isHost || !this.net.peer) { app.ui.toast('对手还没进房间', 'warn'); return; }
    const towers = pickTowerCorners();
    const foe = this.peerLoadout || defaultLoadout();
    const map = app.pickMap(); // 地图由房主定
    app.startGame({ mp: { role: 'host', towers, foe, map } });
    app.game.startMpHost(m => this.net.send(m));
    this.net.send({ t: 'start', towers, map, host: this.loadout() });
    this.active = 'host';
    this.acc = 0;
    this.overSent = false;
    // 对面进了战场会回一句「已进入」；迟迟没回，多半是那边的页面没打开或者出错了
    this.peerReady = false;
    clearTimeout(this.readyTimer);
    this.readyTimer = setTimeout(() => {
      if (this.active === 'host' && !this.peerReady) app.ui.toast('对面还没有进入战场：让那边刷新页面重新加入；如果那边屏幕上有红色提示，把它发过来', 'warn');
    }, 6000);
  }

  // 本机出错了：告诉对面（对面会看到具体是哪一句）
  reportError(msg) { this.net.send({ t: 'error', msg: String(msg || '').slice(0, 200) }); }

  // 加入者收到房主的「开始」
  startGuest(d) {
    const app = this.app;
    if (!this.inRoom || this.isHost) return;
    this.hostLoadout = d.host || null;
    try {
      app.startGame({ mp: { role: 'guest', towers: Array.isArray(d.towers) ? d.towers : null, map: typeof d.map === 'string' ? d.map : 'classic', foe: this.hostLoadout || defaultLoadout() } });
      app.game.startMpGuest(m => this.net.send(m));
      this.active = 'guest';
      this.net.send({ t: 'ready' });
    } catch (e) {
      // 进不了战场：屏幕上写清楚原因，也告诉房主
      console.error('[mp] 进入战场失败', e);
      this.active = null;
      const msg = '进入战场失败：' + (e && e.message ? e.message : e);
      app.ui.toast(msg + '（把这句发给房主）', 'warn');
      this.reportError(msg);
    }
  }

  // 联机对局结束（或者回到菜单）：拆掉两边的联机接线
  stopGame() {
    if (!this.active) return;
    this.app.game.stopMp();
    this.active = null;
  }

  // 房主这边分出胜负了（winner 是房主视角的阵营号）
  gameOver(winner) { this.winner = winner; this.lastGame = true; }

  onPeer(d) {
    if (!d || typeof d !== 'object') return;
    if (d.t === 'start') this.startGuest(d);
    else if (d.t === 'who') { this.peerLoadout = d.loadout || null; this.refresh(); }
    else if (d.t === 'ready') {
      // 对面（加入者）已经进了战场
      clearTimeout(this.readyTimer);
      this.peerReady = true;
      this.app.ui.toast('对面已进入战场', 'me');
      this.refresh();
    }
    else if (d.t === 'error') this.app.ui.toast(`对面出错了：${d.msg}`, 'warn');
    else if (d.op === 'over') {
      this.lastGame = true;
      const g = this.app.game;
      if (g.state === 'playing') { g.state = 'over'; g.emit('gameover', { winner: d.winner === 0 ? 1 : 0 }); }
    } else if (d.op && this.active === 'host') this.app.game.applyRemote(d);
  }

  // 主循环每帧调用：房主推进模拟并按节奏发快照；加入者把单位位置平滑地追上快照
  update(dt) {
    const g = this.app.game;
    if (this.active === 'host') {
      const rec = g.mpRec;
      rec.on = true;
      try { g.update(dt); } finally { rec.on = false; }
      this.acc += dt;
      if (this.acc >= MP_RATE || (g.state === 'over' && !this.overSent)) { this.acc = 0; this.sendSnapshot(); }
    } else if (this.active === 'guest') g.updateMirror(dt);
  }

  sendSnapshot() {
    const g = this.app.game;
    if (g.state === 'playing' && this.net.backlog > 1000000) return; // 网络堵了：这帧先不发，事件留到下一帧
    this.net.sendBin(g.encodeSnapshot());
    if (g.state === 'over' && !this.overSent) {
      this.overSent = true;
      this.net.send({ op: 'over', winner: this.winner });
    }
  }
}
