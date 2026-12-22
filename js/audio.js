// 全部用 Web Audio 即時合成,不需要音檔。

let ctx = null;
let master = null;
let crowd = null;
let noise = null;
let muted = localStorage.getItem('muted') === '1';

/** 必須在點擊事件裡呼叫,iPad 才會允許出聲 */
export function unlock() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.8;
    master.connect(ctx.destination);
    noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    const src = ctx.createBufferSource();
    src.buffer = noise; src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 950; bp.Q.value = 0.6;
    crowd = ctx.createGain(); crowd.gain.value = 0;
    src.connect(bp).connect(crowd).connect(master);
    src.start();
  }
  if (ctx.state !== 'running') ctx.resume();
}

export const isMuted = () => muted;
export function setMuted(m) {
  muted = m;
  localStorage.setItem('muted', m ? '1' : '0');
  if (master) master.gain.setTargetAtTime(m ? 0 : 0.8, ctx.currentTime, 0.03);
}

export function setCrowd(level) {
  if (crowd) crowd.gain.setTargetAtTime(level * 0.16, ctx.currentTime, 0.4);
}

function tone(freq, at, len, { type = 'triangle', gain = 0.3 } = {}) {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type; o.frequency.value = freq;
  const t = ctx.currentTime + at;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  o.connect(g).connect(master);
  o.start(t); o.stop(t + len + 0.05);
}

function burst(freq, len, gain, type = 'lowpass') {
  const s = ctx.createBufferSource();
  s.buffer = noise;
  const f = ctx.createBiquadFilter();
  f.type = type; f.frequency.value = freq;
  const g = ctx.createGain();
  const t = ctx.currentTime;
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  s.connect(f).connect(g).connect(master);
  s.start(t, Math.random()); s.stop(t + len);
}

export const beep = () => ctx && tone(660, 0, 0.18);
export const gun = () => { if (ctx) { burst(3200, 0.35, 0.9); burst(400, 0.6, 0.7); } };
export const step = (speed) => ctx && burst(260 + speed * 30, 0.07, 0.22);
export const ready = () => { if (ctx) { tone(523, 0, 0.15); tone(784, 0.1, 0.25); } };
export function fanfare(rank) {
  if (!ctx) return;
  const notes = rank === 1 ? [523, 659, 784, 1047, 784, 1047] : rank <= 3 ? [523, 659, 784] : [440, 523];
  notes.forEach((f, i) => tone(f, i * 0.13, i === notes.length - 1 ? 0.7 : 0.2, { type: 'square', gain: 0.12 }));
}
