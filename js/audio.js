// 提示音用 Web Audio 即時合成,獲勝的歡呼鼓掌是真實錄音。合成音只用乾淨的音符,不用白噪音(iPad 喇叭放出來會像雜訊)。

let ctx = null;
let master = null;
let cheerBuffer = null;
let cheering = null;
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
    fetch(new URL('../assets/cheer.mp3', import.meta.url))
      .then((res) => { if (!res.ok) throw new Error(`HTTP ${res.status}`); return res.arrayBuffer(); })
      .then((data) => ctx.decodeAudioData(data))
      .then((buf) => { cheerBuffer = buf; })
      .catch((err) => console.warn('cheer:', err.message)); // 沒有歡呼聲也能玩
  }
  if (ctx.state !== 'running') ctx.resume();
}

export const isMuted = () => muted;
export function setMuted(m) {
  muted = m;
  localStorage.setItem('muted', m ? '1' : '0');
  if (master) master.gain.setTargetAtTime(m ? 0 : 0.8, ctx.currentTime, 0.03);
}

function tone(freq, at, len, { gain = 0.3 } = {}) {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = 'triangle'; o.frequency.value = freq;
  const t = ctx.currentTime + at;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  o.connect(g).connect(master);
  o.start(t); o.stop(t + len + 0.05);
}

export const beep = () => ctx && tone(660, 0, 0.18);
export const go = () => ctx && tone(1320, 0, 0.5);
export const ready = () => { if (ctx) { tone(523, 0, 0.15); tone(784, 0.1, 0.25); } };
export function fanfare(rank) {
  if (!ctx) return;
  const notes = rank === 1 ? [523, 659, 784, 1047, 784, 1047] : rank <= 3 ? [523, 659, 784] : [440, 523];
  notes.forEach((f, i) => tone(f, i * 0.13, i === notes.length - 1 ? 0.7 : 0.2, { gain: 0.25 }));
}

/** 獲勝時的歡呼鼓掌 */
export function cheer() {
  if (!cheerBuffer) return;
  stopCheer();
  const src = ctx.createBufferSource();
  const g = ctx.createGain();
  src.buffer = cheerBuffer;
  src.connect(g).connect(master);
  src.start();
  cheering = { src, g };
}

/** 馬上要重跑或離開時,讓歡呼聲快速淡出 */
export function stopCheer() {
  if (!cheering) return;
  cheering.g.gain.setTargetAtTime(0, ctx.currentTime, 0.08);
  cheering.src.stop(ctx.currentTime + 0.5);
  cheering = null;
}
