// 傳統 worker(非 module):MediaPipe 的 wasm 載入器需要 importScripts。
self.exports = {};
self.module = { exports: self.exports };
importScripts('../vendor/mediapipe/vision_bundle.classic.js');
const { PoseLandmarker } = Object.assign({}, self.exports, self.module.exports);

let landmarker = null;
let people = 1;

self.onmessage = async ({ data }) => {
  if (data.type === 'init') {
    try {
      landmarker = await PoseLandmarker.createFromOptions(data.fileset, {
        baseOptions: { modelAssetBuffer: data.model, delegate: data.delegate },
        runningMode: 'VIDEO',
        numPoses: 1,
      });
      self.postMessage({ type: 'ready' });
    } catch (err) {
      self.postMessage({ type: 'fail', message: String(err?.message ?? err) });
    }
    return;
  }
  if (data.type === 'frame') {
    try {
      if (data.people !== people) {
        await landmarker.setOptions({ numPoses: data.people });
        people = data.people;
      }
      const res = landmarker.detectForVideo(data.bitmap, data.t);
      self.postMessage({ type: 'pose', t: data.t, poses: res.landmarks });
    } catch (err) {
      self.postMessage({ type: 'error', message: String(err?.message ?? err) });
    } finally {
      data.bitmap.close();
    }
  }
};
