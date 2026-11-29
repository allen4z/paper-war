// 全部音效和背景音乐都用 WebAudio 现场合成，没有任何音频文件。
const THROTTLE = { sword: 0.05, bow: 0.06, arrowHit: 0.05, die: 0.06, cannon: 0.08, boom: 0.08, blobHit: 0.08, heroSwing: 0.08, pickup: 0.3, mgOk: 0.04, mgBad: 0.08 };

export class Sound {
  constructor() {
    this.ctx = null;
    this.sfxOn = true;
    this.musicOn = true;
    this.last = {};
    this.timer = null;
    this.step = 0;
  }

  // 必须在用户手势里调用（浏览器的自动播放限制）
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      const ctx = this.ctx = new AC();
      this.master = ctx.createGain();
      this.master.gain.value = 0.7;
      this.master.connect(ctx.destination);
      this.sfx = ctx.createGain();
      this.sfx.gain.value = 0.8;
      this.sfx.connect(this.master);
      this.music = ctx.createGain();
      this.music.gain.value = this.musicOn ? 0.16 : 0;
      this.music.connect(this.master);
      const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuf = buf;
      this.startMusic();
    } catch (e) {
      this.ctx = null;
    }
  }

  tone(o) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime + Math.max(0, o.when || 0);
    const osc = ctx.createOscillator(), g = ctx.createGain();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(o.freq, t);
    if (o.end) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.end), t + o.dur);
    const a = o.attack ?? 0.004, v = Math.max(0.0002, o.vol ?? 0.2);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(v, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    osc.connect(g);
    g.connect(o.dest || this.sfx);
    osc.start(t);
    osc.stop(t + o.dur + 0.03);
  }

  noise(o) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime + Math.max(0, o.when || 0);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = o.type || 'bandpass';
    f.frequency.setValueAtTime(o.freq || 1000, t);
    f.Q.value = o.q ?? 0.8;
    if (o.end) f.frequency.exponentialRampToValueAtTime(Math.max(30, o.end), t + o.dur);
    const g = ctx.createGain();
    const a = o.attack ?? 0.004, v = Math.max(0.0002, o.vol ?? 0.2);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(v, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    src.connect(f);
    f.connect(g);
    g.connect(this.sfx);
    src.start(t, Math.random() * 0.5);
    src.stop(t + o.dur + 0.03);
  }

  play(name, vol = 1) {
    if (!this.ctx || !this.sfxOn) return;
    const now = this.ctx.currentTime;
    const min = THROTTLE[name] || 0;
    if (min && this.last[name] !== undefined && now - this.last[name] < min) return;
    this.last[name] = now;
    switch (name) {
      case 'click':
        this.tone({ freq: 900, end: 700, dur: 0.06, type: 'triangle', vol: 0.1 });
        break;
      case 'select':
        this.tone({ freq: 520, dur: 0.07, vol: 0.12 });
        this.tone({ freq: 780, when: 0.05, dur: 0.09, vol: 0.1 });
        break;
      case 'order':
        this.tone({ freq: 660, end: 440, dur: 0.12, type: 'triangle', vol: 0.12 });
        break;
      case 'error':
        this.tone({ freq: 170, dur: 0.12, type: 'square', vol: 0.06 });
        break;
      case 'spawn':
        this.noise({ freq: 1900, end: 800, dur: 0.32, vol: 0.16 });
        this.tone({ freq: 440, end: 880, when: 0.2, dur: 0.16, vol: 0.1 });
        break;
      case 'sword':
        this.noise({ type: 'highpass', freq: 3200, dur: 0.05, vol: 0.14 * vol });
        this.tone({ freq: 2600, end: 1700, dur: 0.08, vol: 0.1 * vol });
        break;
      case 'bow':
        this.tone({ freq: 380, end: 150, dur: 0.12, type: 'sawtooth', vol: 0.05 * vol });
        this.noise({ freq: 1400, end: 3200, dur: 0.16, vol: 0.06 * vol });
        break;
      case 'arrowHit':
        this.noise({ type: 'lowpass', freq: 1400, dur: 0.07, vol: 0.16 * vol });
        this.tone({ freq: 190, end: 90, dur: 0.1, vol: 0.16 * vol });
        break;
      case 'cannon':
        this.tone({ freq: 120, end: 38, dur: 0.35, vol: 0.45 * vol });
        this.noise({ type: 'lowpass', freq: 900, end: 180, dur: 0.4, vol: 0.32 * vol });
        break;
      case 'boom':
        this.tone({ freq: 85, end: 30, dur: 0.5, vol: 0.5 * vol });
        this.noise({ type: 'lowpass', freq: 1600, end: 140, dur: 0.6, vol: 0.42 * vol });
        break;
      case 'blobHit':
        this.noise({ type: 'lowpass', freq: 900, end: 200, dur: 0.14, vol: 0.22 * vol });
        this.tone({ freq: 240, end: 80, dur: 0.14, vol: 0.2 * vol });
        break;
      case 'die':
        for (let i = 0; i < 6; i++) this.noise({ freq: 2200 + Math.random() * 2000, dur: 0.035, vol: 0.09 * vol, when: i * 0.028 });
        this.tone({ freq: 320, end: 130, dur: 0.1, type: 'triangle', vol: 0.07 * vol });
        break;
      case 'capture':
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.tone({ freq: f, when: i * 0.085, dur: 0.3, vol: 0.15 }));
        break;
      case 'lost':
        [392, 329.63, 261.63].forEach((f, i) => this.tone({ freq: f, when: i * 0.11, dur: 0.28, type: 'triangle', vol: 0.12 }));
        break;
      case 'alert':
        this.tone({ freq: 349.23, dur: 0.26, type: 'triangle', vol: 0.16 });
        this.tone({ freq: 349.23, when: 0.3, dur: 0.42, type: 'triangle', vol: 0.16 });
        break;
      case 'heroSwing':
        this.noise({ freq: 500, end: 2600, dur: 0.16, vol: 0.2 * vol });
        this.tone({ freq: 220, end: 90, dur: 0.14, type: 'triangle', vol: 0.14 * vol });
        break;
      case 'erase':
        for (let i = 0; i < 9; i++) this.noise({ freq: 900 + Math.random() * 700, dur: 0.06, vol: 0.14 * vol, when: i * 0.05, q: 1.4 });
        break;
      case 'dash':
        this.noise({ type: 'highpass', freq: 500, end: 3200, dur: 0.28, vol: 0.22 * vol });
        break;
      case 'staple':
        this.noise({ type: 'lowpass', freq: 800, dur: 0.07, vol: 0.3 * vol });
        this.tone({ freq: 150, end: 55, dur: 0.16, vol: 0.3 * vol });
        this.tone({ freq: 2400, end: 1800, dur: 0.03, vol: 0.1 * vol, when: 0.03 });
        break;
      case 'roll':
        this.noise({ type: 'lowpass', freq: 260, end: 120, dur: 1.4, vol: 0.34, attack: 0.15 });
        break;
      case 'pickup':
        this.tone({ freq: 660, dur: 0.08, type: 'triangle', vol: 0.14 });
        this.tone({ freq: 990, when: 0.07, dur: 0.12, type: 'triangle', vol: 0.14 });
        break;
      case 'levelup':
        [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => this.tone({ freq: f, when: i * 0.06, dur: 0.22, type: 'triangle', vol: 0.14 }));
        break;
      case 'rankup':
        [392, 523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => this.tone({ freq: f, when: i * 0.11, dur: 0.4, vol: 0.15 }));
        break;
      case 'mgOk':
        this.tone({ freq: 880 + Math.random() * 200, dur: 0.07, type: 'triangle', vol: 0.14 });
        break;
      case 'mgBad':
        this.tone({ freq: 190, end: 120, dur: 0.16, type: 'square', vol: 0.05 });
        break;
      case 'mgWin':
        [659.25, 783.99, 1046.5].forEach((f, i) => this.tone({ freq: f, when: i * 0.09, dur: 0.3, vol: 0.16 }));
        break;
      case 'win':
        [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => this.tone({ freq: f, when: i * 0.13, dur: 0.55, vol: 0.16 }));
        break;
      case 'lose':
        [329.63, 293.66, 261.63, 196].forEach((f, i) => this.tone({ freq: f, when: i * 0.22, dur: 0.6, type: 'triangle', vol: 0.15 }));
        break;
    }
  }

  setSfx(on) { this.sfxOn = on; }

  setMusic(on) {
    this.musicOn = on;
    if (this.music && this.ctx) this.music.gain.setTargetAtTime(on ? 0.16 : 0, this.ctx.currentTime, 0.1);
  }

  /* ---------- 背景音乐：八音盒风格的小循环（Dm - Bb - F - C） ---------- */
  startMusic() {
    if (this.timer || !this.ctx) return;
    this.step = 0;
    this.next = this.ctx.currentTime + 0.2;
    this.timer = setInterval(() => this.schedule(), 120);
  }

  schedule() {
    const ctx = this.ctx;
    if (!ctx) return;
    const spb = 60 / 92 / 2; // 八分音符
    if (this.next < ctx.currentTime - 0.5) this.next = ctx.currentTime + 0.05;
    while (this.next < ctx.currentTime + 0.4) {
      if (this.musicOn) this.playStep(this.step, this.next);
      this.step = (this.step + 1) % 32;
      this.next += spb;
    }
  }

  playStep(step, t) {
    const i = ((step % 32) + 32) % 32; // 一共 32 个八分音符
    const when = t - this.ctx.currentTime;
    const bar = Math.floor(i / 8), beat = i % 8;
    const roots = [73.42, 58.27, 87.31, 65.41];
    const chords = [
      [293.66, 349.23, 440, 587.33],
      [233.08, 293.66, 349.23, 466.16],
      [349.23, 440, 523.25, 698.46],
      [261.63, 329.63, 392, 523.25],
    ];
    const arp = [0, 2, 3, 2, 1, 2, 3, 1];
    const melody = { 2: 440, 6: 587.33, 10: 523.25, 14: 466.16, 18: 440, 22: 349.23, 26: 392, 29: 329.63 };
    if (beat === 0 || beat === 4) this.tone({ freq: roots[bar], dur: 0.55, type: 'triangle', vol: 0.5, attack: 0.01, when, dest: this.music });
    const f = chords[bar][arp[beat]];
    this.tone({ freq: f, dur: 0.34, vol: 0.2, when, dest: this.music });
    this.tone({ freq: f * 2, dur: 0.16, vol: 0.05, when, dest: this.music });
    if (melody[i]) this.tone({ freq: melody[i], dur: 0.45, type: 'triangle', vol: 0.11, when: when + 0.02, dest: this.music });
  }
}
