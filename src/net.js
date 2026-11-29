// 联机网络：连到本游戏的房间服务器（server.mjs），创建 / 加入房间，和房间里的另一个人互发消息。
// 文本消息是 JSON；战场快照是二进制，服务器都原样转发
export class Net {
  constructor() {
    this.ws = null;
    this.open = false;
    this.code = ''; // 房间验证码
    this.role = null; // 'host' | 'guest'
    this.peer = false; // 房间里另一个人在不在
    this.handlers = {};
    this.pending = new Map();
    this.seq = 0;
  }

  on(ev, fn) { (this.handlers[ev] || (this.handlers[ev] = [])).push(fn); }
  fire(ev, a) { for (const f of this.handlers[ev] || []) { try { f(a); } catch (e) { console.error('[net]', e); } } }
  // 直接双击 index.html 打开（file://）时没有服务器，联机不了
  get supported() { return typeof WebSocket !== 'undefined' && /^https?:$/.test(location.protocol); }
  get backlog() { return this.ws && this.open ? this.ws.bufferedAmount : 0; }

  connect() {
    if (this.open && this.ws && this.ws.readyState === 1) return Promise.resolve();
    this.drop();
    if (!this.supported) return Promise.reject(new Error('联机需要用「开始游戏」脚本启动游戏（它同时启动联机服务器）'));
    return new Promise((resolve, reject) => {
      let ws;
      try { ws = this.ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws'); } catch (e) { reject(new Error('连不上联机服务器')); return; }
      ws.binaryType = 'arraybuffer';
      const fail = () => reject(new Error('连不上联机服务器：请确认游戏是用「开始游戏」脚本（node server.mjs）启动的'));
      const timer = setTimeout(() => { if (!this.open) { fail(); this.drop(); } }, 5000);
      ws.onopen = () => { clearTimeout(timer); this.open = true; resolve(); };
      ws.onerror = () => { if (!this.open) { clearTimeout(timer); fail(); } };
      ws.onclose = () => {
        clearTimeout(timer);
        const was = this.open;
        this.drop();
        if (was) this.fire('lost');
      };
      ws.onmessage = ev => this.onMessage(ev);
    });
  }

  drop() {
    const ws = this.ws;
    this.ws = null;
    this.open = false;
    this.code = '';
    this.role = null;
    this.peer = false;
    for (const p of this.pending.values()) { clearTimeout(p.tm); p.rej(new Error('和服务器的连接断了')); }
    this.pending.clear();
    if (ws) { try { ws.onclose = ws.onerror = ws.onmessage = ws.onopen = null; ws.close(); } catch (e) { /* ignore */ } }
  }

  onMessage(ev) {
    if (typeof ev.data !== 'string') { this.fire('bin', ev.data); return; }
    let m;
    try { m = JSON.parse(ev.data); } catch (e) { return; }
    if (m.id !== undefined && this.pending.has(m.id)) {
      const p = this.pending.get(m.id);
      this.pending.delete(m.id);
      clearTimeout(p.tm);
      if (m.t === 'error') p.rej(new Error(m.msg || '加入失败')); else p.res(m);
      return;
    }
    switch (m.t) {
      case 'relay': this.fire('data', m.d); break;
      case 'guestJoined': this.peer = true; this.fire('peerJoined'); break;
      case 'peerLeft': this.peer = false; this.fire('peerLeft', m.why); break;
      default: break;
    }
  }

  // 发给服务器一条要回应的消息
  call(msg, ms = 5000) {
    if (!this.open) return Promise.reject(new Error('没有连上联机服务器'));
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      const tm = setTimeout(() => { this.pending.delete(id); reject(new Error('服务器没有回应')); }, ms);
      this.pending.set(id, { res: resolve, rej: reject, tm });
      this.ws.send(JSON.stringify({ ...msg, id }));
    });
  }

  async createRoom() {
    await this.connect();
    const m = await this.call({ t: 'create' });
    this.code = m.code;
    this.role = 'host';
    this.peer = false;
    return m.code;
  }

  async joinRoom(code) {
    await this.connect();
    const m = await this.call({ t: 'join', code: String(code || '').toUpperCase().trim() });
    this.code = m.code;
    this.role = m.role;
    this.peer = m.role === 'guest';
    return m.role;
  }

  leave() {
    if (this.open && this.code) { try { this.ws.send(JSON.stringify({ t: 'leave' })); } catch (e) { /* ignore */ } }
    this.code = '';
    this.role = null;
    this.peer = false;
  }

  // 发给房间里的另一个人
  send(obj) {
    if (!this.open || !this.peer) return false;
    this.ws.send(JSON.stringify({ t: 'relay', d: obj }));
    return true;
  }

  // 战场快照（二进制）。网络堵住了就先不发这一帧
  sendBin(buf) {
    if (!this.open || !this.peer || this.ws.bufferedAmount > 1500000) return false;
    this.ws.send(buf);
    return true;
  }
}
