// 零依赖的静态文件服务器 + 联机房间中继：node server.mjs  →  http://localhost:8765
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { networkInterfaces } from 'node:os';

const root = fileURLToPath(new URL('.', import.meta.url));
const portArg = process.argv.find(a => a.startsWith('--port='));
const port = Number(process.env.PORT) || (portArg ? Number(portArg.slice(7)) : 8765);
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const server = http.createServer(async (req, res) => {
  try {
    let pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (pathname.endsWith('/')) pathname += 'index.html';
    // 只允许访问本目录内的文件
    const rel = normalize(pathname).replace(/^(\.\.[/\\])+/, '');
    const file = join(root, rel);
    if (!file.startsWith(root.endsWith(sep) ? root : root + sep)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    const data = await readFile(file);
    if (rel === 'index.html') console.log(`  [联机] 有人打开了游戏页面：${uaSummary(req.headers['user-agent'])}`);
    res.writeHead(200, {
      'Content-Type': types[extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('没有找到这个文件 (404)');
  }
});

/* ================= 联机：WebSocket 房间中继 =================
   不引第三方库，自己实现了 WebSocket（RFC 6455）够用的那一小部分：握手、文本 / 二进制帧、ping / pong、关闭。
   房间里只有两个人：房主和用验证码进来的客人。两台浏览器之间的消息和战场快照由这里原样转发。 */
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // 去掉容易看错的 0/O、1/I/L
const rooms = new Map(); // 验证码 → { code, host, guest, snapN, snapBytes }
const conns = new Set();

// 把浏览器的 User-Agent 缩成一句话，日志里看得懂是谁连上来了
function uaSummary(ua) {
  ua = String(ua || '');
  const os = /Windows/.test(ua) ? 'Windows' : /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '未知系统';
  const ver = name => { const m = ua.match(new RegExp(name + '/([\\d.]+)')); return m ? m[1] : ''; };
  let browser;
  if (/MicroMessenger\//.test(ua)) browser = `微信内置浏览器 ${ver('MicroMessenger')}`;
  else if (/Edg\//.test(ua)) browser = `Edge ${ver('Edg')}`;
  else if (/Firefox\//.test(ua)) browser = `Firefox ${ver('Firefox')}`;
  else if (/Chrome\//.test(ua)) browser = `Chrome ${ver('Chrome')}`;
  else if (/Version\//.test(ua)) browser = `Safari ${ver('Version')}`;
  else browser = '未知浏览器';
  return `${browser} · ${os}`;
}

class Conn {
  constructor(socket) {
    this.socket = socket;
    this.buf = Buffer.alloc(0);
    this.alive = true;
    this.room = null;
    this.role = null;
    this.pongPending = false;
    socket.setNoDelay(true);
    socket.on('data', d => this.onData(d));
    socket.on('close', () => this.close());
    socket.on('error', () => this.close());
  }
  onData(d) {
    this.buf = Buffer.concat([this.buf, d]);
    for (;;) {
      if (this.buf.length < 2) return;
      const b0 = this.buf[0], b1 = this.buf[1];
      const fin = (b0 & 0x80) !== 0, op = b0 & 0x0f, masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f, off = 2;
      if (len === 126) { if (this.buf.length < 4) return; len = this.buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (this.buf.length < 10) return; len = Number(this.buf.readBigUInt64BE(2)); off = 10; }
      if (masked) off += 4;
      if (len > 16 * 1024 * 1024) { this.close(); return; }
      if (this.buf.length < off + len) return;
      let payload = this.buf.subarray(off, off + len);
      if (masked) {
        payload = Buffer.from(payload);
        const m = this.buf.subarray(off - 4, off);
        for (let i = 0; i < payload.length; i++) payload[i] ^= m[i & 3];
      }
      this.buf = this.buf.subarray(off + len);
      if (!fin) { this.close(); return; } // 不支持分片（浏览器发小消息不会分片）
      this.onFrame(op, payload);
      if (!this.alive) return;
    }
  }
  onFrame(op, data) {
    if (op === 0x8) { this.close(); return; }
    if (op === 0x9) { this.send(0xA, data); return; }
    if (op === 0xA) { this.pongPending = false; return; }
    if (op === 0x1) { let m; try { m = JSON.parse(data.toString('utf8')); } catch { return; } this.onMessage(m); return; }
    if (op === 0x2 && this.room) {
      this.room.snapN++;
      this.room.snapBytes += data.length;
      const peer = this.role === 'host' ? this.room.guest : this.room.host;
      if (peer && peer.alive) peer.send(0x2, data); // 战场快照：二进制原样转发
    }
  }
  onMessage(m) {
    if (!m || typeof m !== 'object') return;
    const reply = r => this.json({ id: m.id, ...r });
    switch (m.t) {
      case 'ping': reply({ t: 'pong' }); break;
      case 'create': leaveRoom(this); {
        let code;
        do { code = ''; for (let i = 0; i < 4; i++) code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]; } while (rooms.has(code));
        const r = { code, host: this, guest: null, snapN: 0, snapBytes: 0 };
        rooms.set(code, r);
        this.room = r;
        this.role = 'host';
        reply({ t: 'created', code });
        console.log(`  [联机] 房间 ${code} 已创建`);
        break;
      }
      case 'join': {
        const code = String(m.code || '').toUpperCase().trim();
        const r = rooms.get(code);
        if (!r) { reply({ t: 'error', msg: '没有这个房间，核对一下验证码' }); break; }
        if (r.host === this) { reply({ t: 'joined', code, role: 'host' }); break; }
        if (r.guest && r.guest.alive) { reply({ t: 'error', msg: '这个房间已经有人了' }); break; }
        leaveRoom(this);
        r.guest = this;
        this.room = r;
        this.role = 'guest';
        reply({ t: 'joined', code, role: 'guest' });
        if (r.host && r.host.alive) r.host.json({ t: 'guestJoined' });
        console.log(`  [联机] 有人用验证码 ${code} 加入了房间`);
        break;
      }
      case 'leave': leaveRoom(this); break;
      case 'relay': {
        if (!this.room) break;
        const d = m.d, who = this.role === 'host' ? '房主' : '客人';
        if (d && typeof d === 'object') {
          if (d.t === 'start') console.log(`  [联机] 房间 ${this.room.code}：房主开始了对局，等对面进入战场`);
          else if (d.t === 'ready') console.log(`  [联机] 房间 ${this.room.code}：客人已进入战场`);
          else if (d.t === 'error') console.log(`  [联机] 房间 ${this.room.code}：${who}的页面报错 → ${String(d.msg || '').slice(0, 200)}`);
          else if (d.op === 'over') console.log(`  [联机] 房间 ${this.room.code}：对局结束，${d.winner === 0 ? '房主' : '客人'}赢`);
        }
        const peer = this.role === 'host' ? this.room.guest : this.room.host;
        if (peer && peer.alive) peer.json({ t: 'relay', d: m.d });
        break;
      }
      default: break;
    }
  }
  send(op, data) {
    if (!this.alive) return;
    const len = data.length;
    let head;
    if (len < 126) { head = Buffer.alloc(2); head[1] = len; }
    else if (len < 65536) { head = Buffer.alloc(4); head[1] = 126; head.writeUInt16BE(len, 2); }
    else { head = Buffer.alloc(10); head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
    head[0] = 0x80 | op;
    try { this.socket.write(Buffer.concat([head, data])); } catch { this.close(); }
  }
  json(obj) { this.send(0x1, Buffer.from(JSON.stringify(obj), 'utf8')); }
  close() {
    if (!this.alive) return;
    this.alive = false;
    try { this.socket.write(Buffer.from([0x88, 0x00])); } catch { /* 对面已经断了 */ } // 关闭帧
    leaveRoom(this);
    conns.delete(this);
    try { this.socket.destroy(); } catch { /* ignore */ }
  }
}

// 离开房间：房主走了房间就散了；客人走了房间留着，房主可以等下一个人
function leaveRoom(conn) {
  const r = conn.room;
  if (!r) return;
  conn.room = null;
  conn.role = null;
  if (r.host === conn) {
    rooms.delete(r.code);
    if (r.guest && r.guest.alive) {
      r.guest.room = null;
      r.guest.role = null;
      r.guest.json({ t: 'peerLeft', why: 'host' });
    }
    console.log(`  [联机] 房间 ${r.code} 关闭`);
  } else if (r.guest === conn) {
    r.guest = null;
    if (r.host && r.host.alive) r.host.json({ t: 'peerLeft', why: 'guest' });
    console.log(`  [联机] 客人离开了房间 ${r.code}`);
  }
}

server.on('upgrade', (req, socket, head) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  const key = req.headers['sec-websocket-key'];
  if (path !== '/ws' || !key || !socket.write) { socket.destroy(); return; }
  const accept = createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\nConnection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );
  const conn = new Conn(socket);
  conns.add(conn);
  console.log(`  [联机] 有浏览器连进来：${uaSummary(req.headers['user-agent'])}（${socket.remoteAddress}）`);
  if (head && head.length) conn.onData(head);
});

// 每 10 秒报一次各个房间转发了多少战场数据
setInterval(() => {
  for (const r of rooms.values()) {
    if (!r.snapN) continue;
    console.log(`  [联机] 房间 ${r.code}：最近 10 秒转发了 ${r.snapN} 份战场快照，共 ${(r.snapBytes / 1024).toFixed(1)} KB${r.guest ? '' : '（客人已断开，发出去没人收）'}`);
    r.snapN = 0;
    r.snapBytes = 0;
  }
}, 10000).unref();

// 心跳：每 30 秒 ping 一次，上次没回 pong 的当作断线
setInterval(() => {
  for (const c of [...conns]) {
    if (c.pongPending) { c.close(); continue; }
    c.pongPending = true;
    c.send(0x9, Buffer.alloc(0));
  }
}, 30000).unref();

function lanAddresses() {
  const out = [];
  for (const list of Object.values(networkInterfaces())) for (const n of list || []) if (n.family === 'IPv4' && !n.internal) out.push(n.address);
  return out;
}

server.on('error', err => {
  if (err.code === 'EADDRINUSE') {
    console.log(`\n  端口 ${port} 已经有程序在运行了 —— 如果游戏已经开着，直接打开 http://localhost:${port} 即可。\n`);
    process.exit(0);
  }
  throw err;
});

server.listen(port, () => {
  const lan = lanAddresses();
  console.log('\n  纸上战争 3D 已启动： http://localhost:%d', port);
  if (lan.length) console.log('  联机：让朋友在同一个局域网里打开 %s，再在主页点「联机」', lan.map(a => `http://${a}:${port}`).join(' 或 '));
  console.log('  按 Ctrl+C 停止。\n');
  if (process.argv.includes('--open') || process.env.OPEN === '1') {
    const url = `http://localhost:${port}`;
    const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
    spawn(cmd, process.platform === 'win32' ? ['/c', 'start', '', url] : [url], { detached: true, stdio: 'ignore' }).unref();
  }
});
