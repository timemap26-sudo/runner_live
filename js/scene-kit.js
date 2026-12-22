// 操場和馬拉松路線共用的尺寸與小工具。
import * as T from '../vendor/three.js';
import { LANES } from './race.js';

export const LANE_W = 1.45;
export const HALF_TRACK = (LANES * LANE_W) / 2;
export const FLAGS = [0xe0322b, 0xffc72c, 0x2f6fde, 0xffffff, 0x1f9d6b];
// 地面、看台、樹、校舍每 240 公尺重複一次,跟著鏡頭整段往前搬,距離再長也不會變重。
// 裡面所有間距都要能整除 PERIOD,搬動時才看不出接縫。
export const PERIOD = 240;

export function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export const lambert = (color, extra) => new T.MeshLambertMaterial({ color, ...extra });

/** 一次放很多個相同的物件。list: [x, y, z, sx, sy, sz, ry, color] */
export function scatter(scene, geo, mat, list) {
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
