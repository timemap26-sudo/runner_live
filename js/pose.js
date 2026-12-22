// 鏡頭 + 骨架偵測。影像只在這台裝置上處理,不會上傳。

const DIR = new URL('../vendor/mediapipe/', import.meta.url).href;
const SIMD_TEST = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
]);
// 伺服器可能用 gzip 傳,Content-Length 不可靠,所以直接寫解壓後的大小來算進度
const SIZE = { simd: 9574032, nosimd: 9448638, model: 5777746 };

let assets = null;
let loaded = 0;
let total = SIZE.simd + SIZE.model;
const progressListeners = new Set();

async function download(name) {
  const res = await fetch(DIR + name);
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  const chunks = [];
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    for (const fn of progressListeners) fn(Math.min(1, loaded / total));
  }
  return new Blob(chunks, { type: name.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream' });
}

/** 預先下載辨識模型;失敗後再呼叫會重試 */
export function preload() {
  if (!assets) {
    const simd = WebAssembly.validate(SIMD_TEST);
    const base = simd ? 'vision_wasm_internal' : 'vision_wasm_nosimd_internal';
    loaded = 0;
    total = (simd ? SIZE.simd : SIZE.nosimd) + SIZE.model;
    assets = Promise.all([download(`${base}.wasm`), download('pose_landmarker_lite.task')]).then(
      async ([wasm, model]) => ({
        fileset: { wasmLoaderPath: `${DIR}${base}.js`, wasmBinaryPath: URL.createObjectURL(wasm) },
        model: new Uint8Array(await model.arrayBuffer()),
      }),
    );
    assets.catch(() => { assets = null; });
  }
  return assets;
}

function workerEngine({ fileset, model }, delegate) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./pose-worker.js', import.meta.url));
    const fail = (msg) => { clearTimeout(timer); worker.terminate(); reject(new Error(msg)); };
    const timer = setTimeout(() => fail('worker timeout'), 25000);
    worker.onerror = (e) => fail(e.message || 'worker error');
    worker.onmessage = ({ data }) => {
      if (data.type === 'fail') return fail(data.message);
      if (data.type !== 'ready') return;
      clearTimeout(timer);
      let pending = null;
      const settle = (err, poses) => {
        const p = pending;
        pending = null;
        if (!p) return;
        clearTimeout(p.timer);
        if (err) p.reject(new Error(err)); else p.resolve(poses);
      };
      worker.onerror = (e) => settle(e.message || 'worker error');
      worker.onmessage = ({ data: d }) => settle(d.type === 'error' ? d.message : null, d.poses);
      resolve({
        kind: `worker/${delegate}`,
        detect: async (video, t, people) => {
          const bitmap = await createImageBitmap(video);
          return new Promise((ok, no) => {
            // 第一次辨識要編譯 shader,可能要好幾秒
            pending = { resolve: ok, reject: no, timer: setTimeout(() => settle('detect timeout'), 20000) };
            worker.postMessage({ type: 'frame', bitmap, t, people }, [bitmap]);
          });
        },
        dispose: () => worker.terminate(),
      });
    };
    worker.postMessage({ type: 'init', fileset, model, delegate });
  });
}

async function mainEngine({ fileset, model }, delegate) {
  const { PoseLandmarker } = await import('../vendor/mediapipe/vision_bundle.mjs');
  const landmarker = await PoseLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetBuffer: model, delegate },
    runningMode: 'VIDEO',
    numPoses: 1,
  });
  let current = 1;
  return {
    kind: `main/${delegate}`,
    detect: async (video, t, people) => {
      if (people !== current) { await landmarker.setOptions({ numPoses: people }); current = people; }
      return landmarker.detectForVideo(video, t).landmarks;
    },
    dispose: () => landmarker.close(),
  };
}

// 依序嘗試:舊版 iPadOS 的 worker 沒有 WebGL,就退回主執行緒,最後用 CPU
const ENGINES = [
  (files) => workerEngine(files, 'GPU'),
  (files) => mainEngine(files, 'GPU'),
  (files) => mainEngine(files, 'CPU'),
];
const forced = new URLSearchParams(location.search).get('engine'); // 除錯用:?engine=0|1|2
let engineIndex = forced in ENGINES ? Number(forced) : 0;
let engine = null;

async function getEngine() {
  const files = await preload();
  while (!engine) {
    try {
      engine = await ENGINES[engineIndex](files);
    } catch (err) {
      console.warn('pose engine:', err.message);
      if (engineIndex === ENGINES.length - 1) throw err;
      engineIndex++;
    }
  }
  return engine;
}

/** 載入成功但一直辨識失敗時,換下一種引擎 */
async function nextEngine() {
  if (engineIndex === ENGINES.length - 1) return engine;
  engine?.dispose();
  engine = null;
  engineIndex++;
  return getEngine();
}

export class PoseCamera {
  constructor(video) {
    this.video = video;
    this.stream = null;
    this.running = false;
    this.people = 1;
    this.generation = 0;
    this.onPose = () => {};
    this.onEnded = () => {};
    this.onFailed = () => {};
    this.seen = false; // 是否已經成功辨識過至少一次
    this.fps = 0;
  }

  async open() {
    if (this.stream?.active) return;
    if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('no camera api'), { name: 'NotSupportedError' });
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
    });
    this.stream.getVideoTracks()[0].addEventListener('ended', () => { this.close(); this.onEnded(); });
    this.video.srcObject = this.stream;
    await this.video.play();
  }

  async start(onProgress) {
    progressListeners.add(onProgress);
    try { this.engine = await getEngine(); } finally { progressListeners.delete(onProgress); }
    if (!this.running) { this.running = true; this.#loop(++this.generation); }
  }

  async #loop(mine) {
    const v = this.video;
    let lastFrame = -1;
    let lastT = 0;
    let failures = 0;
    // 關掉再開時舊迴圈可能還在等結果,用編號讓它自己結束
    const alive = () => this.running && mine === this.generation;
    while (alive()) {
      await new Promise((r) => requestAnimationFrame(r));
      if (v.readyState < 2 || v.currentTime === lastFrame || document.hidden) continue;
      lastFrame = v.currentTime;
      const t = Math.max(performance.now(), lastT + 1); // MediaPipe 要求時間遞增
      if (lastT) this.fps += (1000 / (t - lastT) - this.fps) * 0.1;
      lastT = t;
      try {
        const poses = await this.engine.detect(v, t, this.people);
        failures = 0;
        this.seen = true;
        if (alive()) this.onPose(poses, t, v.videoWidth / v.videoHeight);
      } catch (err) {
        if (!alive()) return;
        console.warn('pose:', err.message);
        if (++failures < 3 && !/timeout/.test(err.message)) continue;
        failures = 0;
        try { this.engine = await nextEngine(); } catch (e) { this.close(); this.onFailed(e); }
      }
    }
  }

  close() {
    this.running = false;
    this.stream?.getTracks().forEach((tr) => tr.stop());
    this.stream = null;
    this.video.srcObject = null;
  }
}
