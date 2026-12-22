import * as T from '../vendor/three.js';

const lerp = T.MathUtils.lerp;
const clamp = T.MathUtils.clamp;
const smooth = (dt, tau) => 1 - Math.exp(-dt / tau);

const GEO = {
  torso: new T.CapsuleGeometry(0.2, 0.34, 4, 12),
  hips: new T.CapsuleGeometry(0.185, 0.08, 4, 12),
  head: new T.SphereGeometry(0.23, 20, 16),
  hair: new T.SphereGeometry(0.247, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.55),
  band: new T.CylinderGeometry(0.236, 0.236, 0.055, 20, 1, true),
  sleeve: new T.CapsuleGeometry(0.078, 0.1, 3, 8),
  upper: new T.CapsuleGeometry(0.055, 0.22, 3, 8),
  fore: new T.CapsuleGeometry(0.048, 0.2, 3, 8),
  hand: new T.SphereGeometry(0.066, 10, 8),
  shorts: new T.CapsuleGeometry(0.105, 0.14, 3, 8),
  thigh: new T.CapsuleGeometry(0.075, 0.32, 3, 8),
  shin: new T.CapsuleGeometry(0.058, 0.32, 3, 8),
  shoe: new T.BoxGeometry(0.12, 0.09, 0.28),
  bib: new T.PlaneGeometry(0.27, 0.22),
  eye: new T.SphereGeometry(0.026, 8, 6),
  shadow: new T.CircleGeometry(0.42, 20),
};

export function bibTexture(text, accent) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 208;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, 256, 208);
  g.fillStyle = accent; g.fillRect(0, 0, 256, 38);
  g.fillStyle = '#16243d';
  g.font = 'italic 800 158px "Barlow Condensed", sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 122, 126);
  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  return tex;
}

function part(geo, mat, parent, x = 0, y = 0, z = 0) {
  const m = new T.Mesh(geo, mat);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

function joint(parent, x, y, z) {
  const g = new T.Group();
  g.position.set(x, y, z);
  parent.add(g);
  return g;
}

export class Runner {
  constructor({ shirt, hair, skin, bib, isPlayer }) {
    const mat = (color) => new T.MeshLambertMaterial({ color });
    const M = { shirt: mat(shirt), hair: mat(hair), skin: mat(skin), shorts: mat(0x1d2c4a), shoe: mat(isPlayer ? 0xffc72c : 0xf5f5f0), eye: mat(0x1a1512) };

    this.root = new T.Group();
    this.shadow = part(GEO.shadow, new T.MeshBasicMaterial({ color: 0x3a1408, transparent: true, opacity: 0.32, depthWrite: false }), this.root, 0, 0.02, 0);
    this.shadow.rotation.x = -Math.PI / 2;

    this.body = joint(this.root, 0, 0.92, 0); // 骨盆
    part(GEO.hips, M.shorts, this.body, 0, 0, 0).scale.set(1, 1, 0.8);
    this.spine = joint(this.body, 0, 0.08, 0);
    part(GEO.torso, M.shirt, this.spine, 0, 0.27, 0).scale.set(1, 1, 0.76);

    const bibMat = new T.MeshLambertMaterial({ map: bibTexture(bib, `#${new T.Color(shirt).getHexString()}`) });
    part(GEO.bib, bibMat, this.spine, 0, 0.3, 0.163);
    part(GEO.bib, bibMat, this.spine, 0, 0.3, -0.163).rotation.y = Math.PI;

    this.head = joint(this.spine, 0, 0.8, 0);
    part(GEO.head, M.skin, this.head);
    const h = part(GEO.hair, M.hair, this.head, 0, 0.015, 0.02);
    h.rotation.x = 0.42;
    part(GEO.eye, M.eye, this.head, -0.085, 0, -0.212);
    part(GEO.eye, M.eye, this.head, 0.085, 0, -0.212);
    if (isPlayer) part(GEO.band, mat(0xffffff), this.head, 0, 0.055, 0);

    this.arms = [-1, 1].map((s) => {
      const shoulder = joint(this.spine, s * 0.25, 0.48, 0);
      shoulder.rotation.z = s * 0.12;
      part(GEO.sleeve, M.shirt, shoulder, 0, -0.06, 0);
      part(GEO.upper, M.skin, shoulder, 0, -0.16, 0);
      const elbow = joint(shoulder, 0, -0.31, 0);
      part(GEO.fore, M.skin, elbow, 0, -0.13, 0);
      part(GEO.hand, M.skin, elbow, 0, -0.29, 0);
      return { shoulder, elbow, pitch: 0, bend: 0.2 };
    });
    this.legs = [-1, 1].map((s) => {
      const hip = joint(this.body, s * 0.105, -0.05, 0);
      part(GEO.shorts, M.shorts, hip, 0, -0.1, 0);
      part(GEO.thigh, M.skin, hip, 0, -0.2, 0);
      const knee = joint(hip, 0, -0.42, 0);
      part(GEO.shin, M.skin, knee, 0, -0.18, 0);
      part(GEO.shoe, M.shoe, knee, 0, -0.4, -0.055);
      return { hip, knee };
    });
    this.phase = Math.random() * 6.28;
    this.amp = 0;
    this.cheer = 0;
    this.onStep = null;
  }

  /**
   * @param {number} speed 公尺/秒
   * @param {{heights:number[]}|null} live 真人手臂高度;有給的話雙手就照著真人動
   * @param {'run'|'warmup'|'cheer'} mood
   */
  update(dt, time, speed, live, mood = 'run') {
    const moving = speed > 0.15;
    const warm = mood === 'warmup';
    this.amp += ((moving ? clamp(0.3 + speed / 9, 0, 1.12) : warm ? 0.32 : 0) - this.amp) * smooth(dt, 0.15);
    const stepsPerSec = moving ? speed / (0.62 + 0.13 * speed) : warm ? 2.2 : 0;
    const before = Math.floor(this.phase / Math.PI);
    this.phase += stepsPerSec * Math.PI * dt;
    if (moving && Math.floor(this.phase / Math.PI) !== before) this.onStep?.(speed);

    const A = this.amp;
    this.legs.forEach((leg, i) => {
      const p = this.phase + i * Math.PI;
      leg.hip.rotation.x = Math.sin(p) * 0.92 * A + 0.12 * A;
      leg.knee.rotation.x = -(0.12 * A + 1.65 * A * Math.max(0, Math.cos(p - 0.35)));
    });

    this.cheer += ((mood === 'cheer' ? 1 : 0) - this.cheer) * smooth(dt, 0.2);
    const hop = this.cheer * Math.abs(Math.sin(time * 5.5)) * 0.22;
    this.body.position.y = 0.92 - 0.045 * A + Math.abs(Math.cos(this.phase)) * 0.085 * A + hop;
    this.spine.rotation.x = -0.2 * A * (warm ? 0.2 : 1);
    this.spine.rotation.y = Math.sin(this.phase) * 0.16 * A;
    this.head.rotation.x = -this.spine.rotation.x * 0.8;
    this.shadow.scale.setScalar(1 - hop * 0.8);

    this.arms.forEach((arm, i) => {
      let pitch; let bend;
      if (live) {
        // 手垂下 ≈ -1.5、在腰邊 ≈ -1.1、到胸前 ≈ -0.3、舉過頭 > 0.8
        const h = clamp(live.heights[i], -1.6, 1.4);
        if (h < -0.2) {
          const k = (h + 1.35) / 1.15;
          pitch = lerp(-0.75, 0.85, clamp(k, 0, 1)) * clamp(A * 1.6, 0.25, 1);
          bend = lerp(0.25, 1.65, clamp(A * 2.2 + Math.max(0, k) * 0.6, 0, 1));
        } else {
          const k = clamp((h + 0.2) / 1.2, 0, 1);
          pitch = lerp(0.85, 2.95, k);
          bend = lerp(1.65, 0.15, k);
        }
      } else {
        pitch = -Math.sin(this.phase + i * Math.PI) * 0.95 * A;
        bend = lerp(0.2, 1.6, clamp(A * 2, 0, 1));
      }
      pitch = lerp(pitch, 2.8 + Math.sin(time * 11 + i) * 0.15, this.cheer);
      bend = lerp(bend, 0.25, this.cheer);
      const k = smooth(dt, live ? 0.04 : 0.03);
      arm.pitch += (pitch - arm.pitch) * k;
      arm.bend += (bend - arm.bend) * k;
      arm.shoulder.rotation.x = arm.pitch;
      arm.elbow.rotation.x = arm.bend;
    });
  }
}
