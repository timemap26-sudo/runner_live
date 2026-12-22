// 3D 場景:運動會當天早上的操場直線跑道。跑者往 -z 方向跑。
import * as T from '../vendor/three.js';
import { Runner } from './runner.js';
import { LANES } from './race.js';

export const LANE_W = 1.45;
const BEFORE = 30; // 起跑線後方
// 地面、看台、樹、校舍每 240 公尺重複一次,只蓋兩段,跟著鏡頭整段往前搬,距離再長也不會變重。
// 裡面所有間距都要能整除 PERIOD,搬動時才看不出接縫。
const PERIOD = 240;
const SPANS = 2;
const LEN = BEFORE + PERIOD * SPANS; // 平面太長時深度精度不夠,跑道線會閃爍消失
const HALF_TRACK = (LANES * LANE_W) / 2;
const FLAGS = [0xe0322b, 0xffc72c, 0x2f6fde, 0xffffff, 0x1f9d6b];

export const laneX = (i) => (i - (LANES - 1) / 2) * LANE_W;

function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const lambert = (color, extra) => new T.MeshLambertMaterial({ color, ...extra });

/** 一次放很多個相同的物件。list: [x, y, z, sx, sy, sz, ry, color] */
function scatter(scene, geo, mat, list) {
  const mesh = new T.InstancedMesh(geo, mat, list.length);
  const o = new T.Object3D();
  const c = new T.Color();
  list.forEach(([x, y, z, sx = 1, sy = sx, sz = sx, ry = 0, color = null], i) => {
    o.position.set(x, y, z); o.scale.set(sx, sy, sz); o.rotation.set(0, ry, 0);
    o.updateMatrix();
    mesh.setMatrixAt(i, o.matrix);
    if (color !== null) mesh.setColorAt(i, c.set(color));
  });
  mesh.frustumCulled = false;
  scene.add(mesh);
  return mesh;
}

export class World {
  constructor(canvas) {
    this.renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.scene = new T.Scene();
    this.scene.fog = new T.Fog(0xfbe9cf, 45, 190);
    // 雙人比賽時左右分割,每位玩家一台攝影機;其他時候只用第一台
    this.rigs = [0, 1].map(() => ({
      camera: new T.PerspectiveCamera(50, 1, 0.1, 420),
      eye: new T.Vector3(), look: new T.Vector3(), wantEye: new T.Vector3(), wantLook: new T.Vector3(),
    }));
    this.snap = true;
    this.time = 0;
    this.mode = 'home';
    this.runners = [];
    this.crowdList = [];

    this.scene.background = canvasTexture(8, 256, (g, w, h) => {
      const s = g.createLinearGradient(0, 0, 0, h);
      s.addColorStop(0, '#4fb0e0'); s.addColorStop(0.42, '#a9dcec'); s.addColorStop(0.62, '#fbe9cf'); s.addColorStop(1, '#fbe9cf');
      g.fillStyle = s; g.fillRect(0, 0, w, h);
    });
    this.scene.add(new T.HemisphereLight(0xeaf6ff, 0xb98a5e, 2.1));
    const sun = new T.DirectionalLight(0xfff0d0, 2.2);
    sun.position.set(-6, 10, 5);
    this.scene.add(sun);
    // 補光:選單和頒獎畫面是從正面看跑者,臉才不會黑
    const fill = new T.DirectionalLight(0xffffff, 1.5);
    fill.position.set(3, 4, -9);
    this.scene.add(fill);

    this.loop = new T.Group();
    this.scene.add(this.loop);
    this.#ground();
    this.#scenery();
    this.#crowd();
    this.#gate();
    this.setDistance(100);
    this.resize();
  }

  #ground() {
    const { scene } = this;
    const midZ = BEFORE - LEN / 2;
    const flat = (w, l, mat, x, y, z, parent = scene) => {
      const m = new T.Mesh(new T.PlaneGeometry(w, l), mat);
      m.rotation.x = -Math.PI / 2; m.position.set(x, y, z);
      parent.add(m); return m;
    };
    const grass = canvasTexture(64, 256, (g, w, h) => {
      g.fillStyle = '#6db455'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#62a84c'; g.fillRect(0, 0, w, h / 2); // 割草機留下的深淺條紋
    });
    grass.wrapT = T.RepeatWrapping; grass.wrapS = T.RepeatWrapping;
    grass.repeat.set(1, (LEN + 300) / 12);
    flat(400, LEN + 300, new T.MeshLambertMaterial({ map: grass }), 0, -0.02, midZ, this.loop);
    flat(HALF_TRACK * 2 + 1.6, LEN, lambert(0xc4502f), 0, 0, midZ, this.loop);

    const white = new T.MeshBasicMaterial({ color: 0xfff8ec });
    for (let i = 0; i <= LANES; i++) flat(0.07, LEN, white, -HALF_TRACK + i * LANE_W, 0.012, midZ, this.loop);
    // 每 10 公尺一條橫線和數字,跑起來才有速度感
    const cross = new T.MeshBasicMaterial({ color: 0xf0b59c });
    const plate = new T.PlaneGeometry(1.5, 0.75);
    const blank = canvasTexture(4, 4, () => {});
    this.labels = [];
    for (let i = 0; i < (PERIOD * SPANS) / 10; i++) {
      flat(HALF_TRACK * 2, 0.06, cross, 0, 0.01, -i * 10, this.loop);
      for (const side of [-1, 1]) {
        const label = new T.Mesh(plate, new T.MeshBasicMaterial({ transparent: true, map: blank }));
        label.rotation.x = -Math.PI / 2;
        label.position.set(side * (HALF_TRACK + 1.75), 0.015, -i * 10);
        label.visible = false;
        this.loop.add(label);
        this.labels.push({ label, at: i * 10 });
      }
    }
    this.numbers = new Map(); // 距離數字的貼圖,用到才畫
    flat(HALF_TRACK * 2, 0.14, white, 0, 0.014, 0);
    for (let i = 0; i < LANES; i++) {
      const n = flat(0.8, 1.1, new T.MeshBasicMaterial({
        transparent: true,
        map: canvasTexture(96, 128, (g) => {
          g.fillStyle = '#fff8ec'; g.font = 'italic 800 130px "Barlow Condensed", sans-serif';
          g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(i + 1), 46, 70);
        }),
      }), laneX(i), 0.013, 1.5);
      n.renderOrder = 1;
    }
  }

  #scenery() {
    const { scene } = this;
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const zFrom = BEFORE + 10;
    const zTo = zFrom - PERIOD;
    const spans = Array.from({ length: SPANS }, (_, n) => -n * PERIOD);
    // 只排一段,再複製到後面幾段,確保每段一模一樣
    const repeat = (geo, mat, list) => scatter(this.loop, geo, mat, spans.flatMap((dz) => list.map(([x, y, z, ...rest]) => [x, y, z + dz, ...rest])));

    // 三角旗串:每 12 公尺一根旗桿,旗子沿著跑道兩側垂掛
    const poles = []; const flags = [];
    for (const s of [-1, 1]) {
      const x = s * (HALF_TRACK + 3);
      for (let z = zFrom; z > zTo; z -= 12) {
        poles.push([x, 1.5, z, 1, 1, 1]);
        for (let k = 0; k < 14; k++) {
          const u = (k + 0.5) / 14;
          flags.push([x, 2.95 - Math.sin(u * Math.PI) * 0.55, z - u * 12, 1, 1, 1, Math.PI / 2, FLAGS[(k + (s > 0 ? 2 : 0)) % FLAGS.length]]);
        }
      }
    }
    repeat(new T.CylinderGeometry(0.045, 0.045, 3, 6), lambert(0xf7f3ea), poles);
    const tri = new T.Shape();
    tri.moveTo(-0.27, 0); tri.lineTo(0.27, 0); tri.lineTo(0, -0.52); tri.closePath();
    repeat(new T.ShapeGeometry(tri), new T.MeshBasicMaterial({ side: T.DoubleSide }), flags);

    // 榕樹
    const trunks = []; const leaves = [];
    for (const s of [-1, 1]) {
      for (let z = zFrom; z > zTo; z -= 10) {
        const x = s * (19 + rnd() * 5); const k = 0.85 + rnd() * 0.5; const zz = z + rnd() * 4;
        trunks.push([x, 1.4 * k, zz, k, k, k]);
        for (let j = 0; j < 3; j++) {
          leaves.push([x + (rnd() - 0.5) * 2.6 * k, (3.6 + rnd() * 1.1) * k, zz + (rnd() - 0.5) * 2.6 * k, (1.5 + rnd() * 0.6) * k, (1.15 + rnd() * 0.4) * k, (1.5 + rnd() * 0.6) * k, rnd() * 6, [0x3f8a45, 0x4c9a4c, 0x357a44][j]]);
        }
      }
    }
    repeat(new T.CylinderGeometry(0.2, 0.32, 2.8, 7), lambert(0x7b5a42), trunks);
    repeat(new T.IcosahedronGeometry(1, 1), lambert(0xffffff, { flatShading: true }), leaves);

    // 三層樓校舍:走廊、欄杆、門窗
    const facade = canvasTexture(512, 256, (g, w, h) => {
      g.fillStyle = '#f6e8cc'; g.fillRect(0, 0, w, h);
      for (let f = 0; f < 3; f++) {
        const y = f * 85 + 4;
        g.fillStyle = '#8fa9ad'; g.fillRect(0, y + 10, w, 50);
        for (let r = 0; r < 4; r++) {
          const x = r * 128;
          g.fillStyle = '#d9ecec'; g.fillRect(x + 30, y + 18, 24, 24); g.fillRect(x + 58, y + 18, 24, 24);
          g.fillStyle = '#4f8f86'; g.fillRect(x + 92, y + 16, 18, 44);
          g.fillStyle = '#f6e8cc'; g.fillRect(x, y + 8, 12, 60);
        }
        g.fillStyle = '#f6e8cc'; g.fillRect(0, y + 48, w, 16);
        g.fillStyle = '#c4502f'; g.fillRect(0, y + 64, w, 4);
      }
    });
    facade.wrapS = T.RepeatWrapping; facade.repeat.set(3, 1);
    const wall = new T.MeshLambertMaterial({ map: facade });
    for (let z = -20; z > -20 - PERIOD * SPANS; z -= PERIOD / 2) {
      const b = new T.Mesh(new T.PlaneGeometry(84, 14), wall);
      b.rotation.y = Math.PI / 2; b.position.set(-38, 7, z - 30); this.loop.add(b);
      const roof = new T.Mesh(new T.BoxGeometry(9, 0.7, 86), lambert(0x4f8f86));
      roof.position.set(-41, 14.2, z - 30); this.loop.add(roof);
      const end = new T.Mesh(new T.BoxGeometry(8, 14, 84), lambert(0xeedcb8));
      end.position.set(-42.1, 7, z - 30); this.loop.add(end);
    }
    // 遠山跟著鏡頭走
    this.hills = new T.Group();
    [[-120, 46, 0x8fc0a0], [-40, 34, 0x9fcbab], [50, 52, 0x86b99a], [130, 38, 0x9fcbab], [5, 24, 0xaed4b4]].forEach(([x, r, color]) => {
      const h = new T.Mesh(new T.SphereGeometry(1, 24, 12), new T.MeshBasicMaterial({ color, fog: false }));
      h.scale.set(r * 1.7, r * 0.62, 12); h.position.set(x, -3, -260);
      this.hills.add(h);
    });
    scene.add(this.hills);

    // 加油帳篷
    const tents = []; const legs = [];
    for (const s of [-1, 1]) {
      for (let z = 4, i = 0; z > 4 - PERIOD; z -= 16, i++) {
        const x = s * (HALF_TRACK + 7.4);
        tents.push([x, 3.35, z, 1, 1, 1, Math.PI / 4, FLAGS[(i + (s > 0 ? 1 : 3)) % FLAGS.length]]);
        for (const dx of [-2, 2]) for (const dz of [-2, 2]) legs.push([x + dx, 1.4, z + dz]);
        for (let k = 0; k < 7; k++) {
          this.crowdList.push({ x: s * (HALF_TRACK + 4.2 + (k % 2) * 1.1), z: z + 3.4 - k * 1.05 + rnd() * 0.4, k: 0.85 + rnd() * 0.25, ph: rnd() * 6.28, color: FLAGS[Math.floor(rnd() * 5)], skin: [0xf0c39a, 0xe0a87c, 0xf6d3b3][Math.floor(rnd() * 3)] });
        }
      }
    }
    repeat(new T.ConeGeometry(3.3, 1.2, 4), lambert(0xffffff, { flatShading: true }), tents);
    repeat(new T.CylinderGeometry(0.05, 0.05, 2.8, 5), lambert(0xe8e8e8), legs);    this.crowdList = spans.flatMap((dz) => this.crowdList.map((p) => ({ ...p, z: p.z + dz })));
  }

  #crowd() {
    const n = this.crowdList.length;
    this.crowdBody = new T.InstancedMesh(new T.CapsuleGeometry(0.24, 0.62, 3, 8), lambert(0xffffff), n);
    this.crowdHead = new T.InstancedMesh(new T.SphereGeometry(0.2, 10, 8), lambert(0xffffff), n);
    this.crowdHair = new T.InstancedMesh(new T.SphereGeometry(0.215, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.5), lambert(0x2a1d16), n);
    const c = new T.Color();
    this.crowdList.forEach((p, i) => {
      this.crowdBody.setColorAt(i, c.set(p.color));
      this.crowdHead.setColorAt(i, c.set(p.skin));
    });
    for (const m of [this.crowdBody, this.crowdHead, this.crowdHair]) { m.frustumCulled = false; this.loop.add(m); }
    this.dummy = new T.Object3D();
    this.excite = 0.3;
    this.#moveCrowd(true);
  }

  #moveCrowd(all) {
    const o = this.dummy;
    // 只更新鏡頭看得到的觀眾;頒獎畫面是往回看的
    const [ahead, behind] = this.mode === 'finish' ? [10, 60] : [70, 14];
    const at = this.rigs.map((g) => g.camera.position.z + this.#shift(g.camera.position.z));
    this.crowdList.forEach((p, i) => {
      if (!all && !at.some((z) => p.z < z + behind && p.z > z - ahead)) return;
      const hop = Math.max(0, Math.sin(this.time * 7 + p.ph)) * 0.3 * this.excite;
      o.scale.setScalar(p.k);
      o.position.set(p.x, 0.55 * p.k + hop, p.z); o.updateMatrix(); this.crowdBody.setMatrixAt(i, o.matrix);
      o.position.y = 1.3 * p.k + hop; o.updateMatrix(); this.crowdHead.setMatrixAt(i, o.matrix);
      o.position.y += 0.03; o.updateMatrix(); this.crowdHair.setMatrixAt(i, o.matrix);
    });
    this.crowdBody.instanceMatrix.needsUpdate = true;
    this.crowdHead.instanceMatrix.needsUpdate = true;
    this.crowdHair.instanceMatrix.needsUpdate = true;
  }

  /** 鏡頭在 z 時,循環場景要往前搬多少公尺(PERIOD 的倍數) */
  #shift(z) {
    if (this.mode === 'home') return 0;
    const lookingBack = this.mode === 'finish' ? 200 : 0; // 往回看時,後方要留足夠的景
    return Math.max(0, Math.floor((-z - lookingBack) / PERIOD)) * PERIOD;
  }

  #placeLoop(z) {
    const shift = this.#shift(z);
    if (shift === this.shifted && this.labelled === this.distance) return;
    this.shifted = shift; this.labelled = this.distance;
    this.loop.position.z = -shift;
    for (const { label, at } of this.labels) {
      const d = at + shift;
      label.visible = d > 0 && d < this.distance;
      if (label.visible) label.material.map = this.#number(d);
    }
  }

  #number(d) {
    if (!this.numbers.has(d)) {
      this.numbers.set(d, canvasTexture(128, 64, (g) => {
        g.fillStyle = '#fff8ec'; g.font = 'italic 800 62px "Barlow Condensed", sans-serif';
        g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(d), 62, 35);
      }));
    }
    return this.numbers.get(d);
  }

  #gate() {
    const g = (this.gate = new T.Group());
    const w = HALF_TRACK * 2 + 2.2;
    for (const s of [-1, 1]) {
      const p = new T.Mesh(new T.BoxGeometry(0.5, 4.6, 0.5), lambert(0xe0322b));
      p.position.set((s * w) / 2, 2.3, 0); g.add(p);
    }
    const sign = canvasTexture(1024, 160, (c, W, H) => {
      c.fillStyle = '#e0322b'; c.fillRect(0, 0, W, H);
      c.fillStyle = '#fff'; c.font = '900 118px "Noto TC Game", "PingFang TC", sans-serif';
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText('終', W / 2 - 130, H / 2 + 4); c.fillText('點', W / 2 + 130, H / 2 + 4);
      for (let x = 0; x < 8; x++) for (let y = 0; y < 4; y++) for (const o of [0, W - 200]) {
        c.fillStyle = (x + y) % 2 ? '#fff' : '#16243d'; c.fillRect(o + x * 25, y * 40, 25, 40);
      }
    });
    const board = new T.Mesh(new T.PlaneGeometry(w + 0.5, 1.45), new T.MeshBasicMaterial({ map: sign, side: T.DoubleSide }));
    board.position.set(0, 4.7, 0.28); g.add(board);
    const checker = canvasTexture(512, 64, (c, W, H) => {
      for (let x = 0; x < 32; x++) for (let y = 0; y < 4; y++) { c.fillStyle = (x + y) % 2 ? '#fff' : '#16243d'; c.fillRect(x * 16, y * 16, 16, 16); }
    });
    const line = new T.Mesh(new T.PlaneGeometry(HALF_TRACK * 2, 0.9), new T.MeshBasicMaterial({ map: checker }));
    line.rotation.x = -Math.PI / 2; line.position.y = 0.02; g.add(line);
    this.tape = new T.Mesh(new T.PlaneGeometry(HALF_TRACK * 2 + 1.7, 0.13), new T.MeshBasicMaterial({ color: 0xffffff, side: T.DoubleSide }));
    this.tape.position.set(0, 1.15, 0); g.add(this.tape);
    this.scene.add(g);
  }

  setDistance(d) { this.distance = d; this.gate.position.z = -d; this.tape.visible = true; }

  setRunners(defs) {
    for (const r of this.runners) this.scene.remove(r.root);
    this.runners = defs.map((d) => {
      const r = new Runner(d);
      r.root.position.x = laneX(d.lane);
      this.scene.add(r.root);
      return r;
    });
  }

  resize() {
    const w = window.innerWidth; const h = window.innerHeight;
    // 畫面解析度上限壓在 1.5 倍,把效能留給骨架辨識
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(w, h, false);
    this.width = w;
    this.height = h;
  }

  /** 直接切到新機位,不要滑過去 */
  cut() { this.snap = true; }

  /**
   * @param {{racers:Array, live:Array, moodOf:(r)=>string, focus:Array}} s
   *   live:每個跑道對應的真人手臂(沒有就 null);focus:鏡頭要跟的選手,兩位就分割畫面
   */
  update(dt, { racers, live, moodOf, focus }) {
    this.time += dt;
    racers.forEach((r, i) => {
      const m = this.runners[i];
      m.root.position.z = -r.pos;
      m.update(dt, this.time, r.speed, live[i], moodOf(r));
      if (r.pos >= this.distance) this.tape.visible = false;
    });
    if (focus.length !== this.views) { this.views = focus.length; this.snap = true; }

    const w = this.width / focus.length;
    focus.forEach((p, i) => this.#aim(this.rigs[i], p, dt, w / this.height));
    if (focus.length === 1) this.rigs[1].camera.position.copy(this.rigs[0].camera.position);
    this.snap = false;
    this.#moveCrowd(false);

    this.renderer.setScissorTest(focus.length > 1);
    focus.forEach((_, i) => {
      const { camera } = this.rigs[i];
      this.renderer.setViewport(i * w, 0, w, this.height);
      this.renderer.setScissor(i * w, 0, w, this.height);
      this.#placeLoop(camera.position.z);
      this.hills.position.set(camera.position.x, 0, camera.position.z);
      this.renderer.render(this.scene, camera);
    });
  }

  #aim(rig, p, dt, aspect) {
    const { eye, look, wantEye, wantLook, camera } = rig;
    const portrait = aspect < 1;
    const z = -p.pos;
    const x = laneX(p.lane);
    let fov = 50;
    let tau = 0.6;
    if (this.mode === 'home') {
      const sway = Math.sin(this.time * 0.25) * 0.5;
      // 橫式時把跑者擺在右半邊,左邊留給選單
      if (portrait) { wantEye.set(1.4 + sway, 1.9, -10); wantLook.set(0.1, -0.7, 0); fov = 56; } else { wantEye.set(4.4 + sway, 1.7, -7); wantLook.set(2.5, 1.0, 0); }
    } else if (this.mode === 'finish') {
      wantEye.set(x + (portrait ? 0.6 : 2.2) + Math.sin(this.time * 0.3) * 0.7, 1.9, z - 5.4);
      wantLook.set(x + (portrait ? 0 : 1.7), portrait ? 0.2 : 1.1, z);
      tau = 0.8;
    } else {
      const v = Math.min(1, p.speed / 10);
      wantEye.set(x, 2.75 - v * 0.35, z + 5.4 - v * 0.6);
      wantLook.set(x, 1.25, z - 6);
      fov = (portrait ? 64 : 52) + v * 16;
      tau = this.mode === 'race' ? 0.09 : 0.55;
    }
    const k = this.snap ? 1 : 1 - Math.exp(-dt / tau);
    if (this.mode === 'race' && !this.snap) {
      // z 軸緊跟跑者,其餘軸平滑,避免高速時鏡頭落後
      eye.z -= p.speed * dt; look.z -= p.speed * dt;
    }
    eye.lerp(wantEye, k); look.lerp(wantLook, k);
    camera.fov += (fov - camera.fov) * (this.snap ? 1 : 1 - Math.exp(-dt / 0.5));
    camera.aspect = aspect;
    camera.position.copy(eye);
    camera.lookAt(look);
    camera.updateProjectionMatrix();
  }
}
