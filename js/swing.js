// 把 MediaPipe 的骨架點變成「擺臂力道」。純計算、不碰 DOM,方便單元測試。
//
// 單位:所有距離都除以肩寬,所以站遠站近、大人小孩的數值相近。
// power = 雙手相對於肩膀的平均移動速度(肩寬/秒)。慢擺約 1.5,全力衝刺約 5。

const NOSE = 0;
const SHOULDER = [11, 12];
const ELBOW = [13, 14];
const WRIST = [15, 16];
const HIP = [23, 24];

const SHOULDER_VIS = 0.5;
const LIMB_VIS = 0.4;
const TORSO_PER_SHOULDER = 1.45; // 側身時肩寬會縮成一條線,改用軀幹長度換算
const ELBOW_GAIN = 1.9;          // 手腕出鏡時用手肘代替,手肘的路徑比較短
const MAX_LIMB_SPEED = 13;       // 超過這個速度多半是骨架跳點
const SWING_MIN = 0.22;          // 至少擺這麼多才算一下
const SLACK = 0.05;              // 骨架抖動的容許範圍(肩寬)
const TWIST_MAX = 3;             // 肩寬每秒變化超過這個比例,多半是模型把正面背面認反
const LOST_HOLD_MS = 450;

export const MAX_SPEED = 11; // 公尺/秒

const smooth = (dt, tau) => 1 - Math.exp(-dt / tau);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** 擺臂力道 → 跑步速度(公尺/秒) */
export function speedFromPower(power, sensitivity = 1) {
  return clamp((power * sensitivity - 0.4) * 2.2, 0, MAX_SPEED);
}

function combine(l, r) {
  // 兩手平均;只甩一隻手時大幅打折,鼓勵真的左右擺動。
  return 0.5 * (Math.min(l, r) + (l + r) / 2);
}

class SwingCounter {
  constructor() { this.reset(); }
  reset() { this.count = 0; this.dir = 0; this.extreme = null; }
  push(v) {
    if (this.extreme === null) { this.extreme = v; return; }
    if (this.dir === 0) {
      if (Math.abs(v - this.extreme) > SWING_MIN) { this.dir = Math.sign(v - this.extreme); this.extreme = v; }
      return;
    }
    if ((v - this.extreme) * this.dir > 0) this.extreme = v;
    else if ((this.extreme - v) * this.dir > SWING_MIN) { this.dir = -this.dir; this.extreme = v; this.count++; }
  }
}

export class SwingTracker {
  constructor() {
    this.counter = new SwingCounter();
    this.reset();
  }

  reset() {
    this.scale = null;
    this.arms = [this.#newArm(), this.#newArm()];
    this.flipped = false;
    this.width = null;
    this.frontal = 1; // 1=正對鏡頭,0=側身,慢慢變化
    this.lastT = null;
    this.lastSeen = -Infinity;
    this.power = 0;
    this.tracked = false;
    this.shoulders = false;
    this.hands = [false, false];
    this.raised = false;
    this.counter.reset();
  }

  #newArm() { return { src: null, x: 0, y: 0, speed: 0, height: -1.5, live: false }; }

  get swings() { return this.counter.count; }
  /** 手的高度(相對肩膀,向上為正,單位肩寬):[左, 右] */
  get heights() { return [this.arms[0].height, this.arms[1].height]; }

  resetSwings() { this.counter.reset(); }

  /**
   * @param {Array<{x:number,y:number,visibility:number}>|null} lm 33 個骨架點,座標 0~1
   * @param {number} t 毫秒
   * @param {number} aspect 影像寬/高
   */
  update(lm, t, aspect = 4 / 3) {
    const dt = this.lastT === null ? 0 : (t - this.lastT) / 1000;
    if (this.lastT !== null && dt <= 0) return this;
    this.lastT = t;

    const vis = (i) => lm[i].visibility ?? 1;
    this.shoulders = !!lm && SHOULDER.every((i) => vis(i) >= SHOULDER_VIS);
    if (!this.shoulders) {
      this.tracked = false;
      this.hands = [false, false];
      this.raised = false;
      this.width = null;
      for (const a of this.arms) { a.src = null; a.live = false; }
      if (t - this.lastSeen > LOST_HOLD_MS) this.#decay(dt);
      return this;
    }

    const P = (i) => ({ x: lm[i].x * aspect, y: lm[i].y });
    const [sl, sr] = SHOULDER.map(P);
    let size = Math.hypot(sl.x - sr.x, sl.y - sr.y);
    if (HIP.every((i) => vis(i) > 0.6)) {
      const [hl, hr] = HIP.map(P);
      const torso = Math.hypot((sl.x + sr.x - hl.x - hr.x) / 2, (sl.y + sr.y - hl.y - hr.y) / 2);
      size = Math.max(size, torso / TORSO_PER_SHOULDER);
    }
    size = Math.max(size, 0.02);
    // 換人或中斷一陣子後直接採用新的大小,平常則慢慢跟,避免抖動被算成擺臂
    this.scale = this.scale === null || t - this.lastSeen > 1500 ? size : this.scale + (size - this.scale) * smooth(dt, 0.8);

    // 面對鏡頭時左肩應該在影像右邊;模型認反的話就把左右換回來(側身時兩肩很近,維持原判斷)
    const across = (sl.x - sr.x) / this.scale;
    if (Math.abs(across) > 0.5) this.flipped = across < 0;
    const side = this.flipped ? [1, 0] : [0, 1];
    const width = Math.abs(across);
    const glitch = this.width !== null && dt > 0 && Math.abs(width - this.width) / dt > TWIST_MAX;
    this.width = width;
    this.frontal += (Math.min(1, Math.max(0, (width - 0.4) / 0.35)) - this.frontal) * smooth(dt, 1);
    // 正面看擺臂主要是上下移動,左右方向多是雜訊;側身時左右才是主要方向
    const sideways = 1 - 0.75 * this.frontal;

    const wristsUp = [];
    for (let s = 0; s < 2; s++) {
      const arm = this.arms[s];
      const sh = P(SHOULDER[side[s]]);
      const w = lm[WRIST[side[s]]];
      const wristOk = vis(WRIST[side[s]]) >= LIMB_VIS && w.y < 1.02 && w.x > -0.03 && w.x < 1.03;
      const elbowOk = vis(ELBOW[side[s]]) >= LIMB_VIS && lm[ELBOW[side[s]]].y < 1.02;
      this.hands[s] = wristOk;
      const src = wristOk ? 'wrist' : elbowOk ? 'elbow' : null;
      wristsUp[s] = wristOk && w.y < lm[NOSE].y && (sh.y - w.y) / this.scale > 0.5;
      arm.live = src !== null;
      if (!src) { arm.src = null; arm.speed += (0 - arm.speed) * smooth(dt, 0.3); continue; }

      const p = P(src === 'wrist' ? WRIST[side[s]] : ELBOW[side[s]]);
      const x = (p.x - sh.x) / this.scale;
      const y = (p.y - sh.y) / this.scale;
      if (arm.src !== src || dt > 0.5 || glitch) {
        // 剛出現、換了參考點或骨架跳動:只記位置,不要把跳躍算成速度
        arm.src = src; arm.x = x; arm.y = y;
      } else {
        // 像用一小段鬆繩拖著走:小抖動扯不動它,真的擺臂才會跟上
        const gap = Math.hypot(x - arm.x, y - arm.y);
        const k = gap > SLACK ? (gap - SLACK) / gap : 0;
        const nx = arm.x + (x - arm.x) * k;
        const ny = arm.y + (y - arm.y) * k;
        let v = Math.hypot((nx - arm.x) * sideways, ny - arm.y) / dt;
        if (src === 'elbow') v *= ELBOW_GAIN;
        arm.x = nx; arm.y = ny;
        arm.speed += (Math.min(v, MAX_LIMB_SPEED) - arm.speed) * smooth(dt, 0.28);
      }
      arm.height = src === 'wrist' ? -arm.y : -arm.y * ELBOW_GAIN + 0.3;
    }

    const [l, r] = this.arms;
    this.tracked = l.live || r.live;
    if (this.tracked) this.lastSeen = t;
    // 側身時常有一隻手被身體擋住,這時以看得到的那隻為準
    if (l.live && r.live) this.power = combine(l.speed, r.speed);
    else if (this.tracked) this.power = 0.85 * (l.live ? l.speed : r.speed);
    else if (t - this.lastSeen > LOST_HOLD_MS) this.#decay(dt);

    this.raised = wristsUp[0] && wristsUp[1];
    if (l.live && r.live) this.counter.push((l.height - r.height) / 2);
    else if (this.tracked) this.counter.push(l.live ? l.height : r.height);
    return this;
  }

  #decay(dt) {
    const k = Math.exp(-dt / 0.35);
    this.power *= k;
    for (const a of this.arms) a.speed *= k;
  }
}

/** 沒有鏡頭時的替代操作:左右輪流點螢幕(或按 ← →)。介面與 SwingTracker 相同。 */
export class TapTracker {
  constructor() { this.reset(); }
  reset() {
    this.power = 0; this.swings = 0; this.side = null; this.taps = [];
    this.tracked = true; this.shoulders = true; this.hands = [true, true]; this.raised = false;
    this.pose = 0;
  }
  resetSwings() { this.swings = 0; }
  get heights() { return [-0.8 + 0.5 * this.pose, -0.8 - 0.5 * this.pose]; }
  tap(side, t) {
    if (side === this.side) return; // 一定要左右交替
    this.side = side; this.swings++; this.taps.push(t);
  }
  tick(t, dt) {
    while (this.taps.length && t - this.taps[0] > 900) this.taps.shift();
    const rate = this.taps.length / 0.9; // 每秒幾下
    this.power += (rate * 0.55 - this.power) * smooth(dt, 0.25);
    const goal = this.side === null || !this.taps.length ? 0 : this.side === 'left' ? 1 : -1;
    this.pose += (goal - this.pose) * smooth(dt, 0.07);
  }
}

/**
 * 雙人模式:決定哪個骨架是 1P(畫面左邊)、哪個是 2P(畫面右邊)。
 * 畫面像鏡子一樣左右相反,所以用 1 - x。
 * @param {Array} poses 偵測到的骨架
 * @param {Array<number|null>} last 兩位玩家上次的位置(鏡像後的 0~1),會直接更新
 */
export function assignPoses(poses, last) {
  const found = poses
    .filter((lm) => SHOULDER.every((i) => (lm[i].visibility ?? 1) >= SHOULDER_VIS))
    .map((lm) => ({ lm, x: 1 - (lm[11].x + lm[12].x) / 2, y: (lm[11].y + lm[12].y) / 2, w: Math.hypot(lm[11].x - lm[12].x, lm[11].y - lm[12].y) }))
    .sort((a, b) => a.x - b.x);
  // 模型偶爾會把同一個人認成兩個
  if (found.length > 1 && Math.hypot(found[0].x - found[1].x, found[0].y - found[1].y) < 0.6 * Math.max(found[0].w, found[1].w)) found.pop();

  const out = [null, null];
  if (found.length > 1) { out[0] = found[0]; out[1] = found[1]; } else if (found.length === 1) {
    const { x } = found[0];
    const known = last[0] !== null && last[1] !== null;
    const right = known ? Math.abs(x - last[1]) < Math.abs(x - last[0]) : x >= 0.5;
    out[right ? 1 : 0] = found[0];
  }
  out.forEach((p, i) => { if (p) last[i] = p.x; });
  return out.map((p) => p?.lm ?? null);
}
