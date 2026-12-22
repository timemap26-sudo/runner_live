// 馬拉松的戶外路線:市區 → 河濱 → 稻田 → 海邊,每段 240 公尺,依序輪流。
// 每段的座標從 z = 0(進入)到 z = -PERIOD(離開),由 world.js 搬到正確的位置。
import * as T from '../vendor/three.js';
import { canvasTexture, FLAGS, HALF_TRACK, lambert, PERIOD, scatter } from './scene-kit.js';

export const THEMES = 4;
const EDGE = HALF_TRACK + 0.8; // 馬路邊緣
const SKIN = [0xf0c39a, 0xe0a87c, 0xf6d3b3];

function plane(parent, w, l, mat, x, y, z = -PERIOD / 2) {
  const m = new T.Mesh(new T.PlaneGeometry(w, l), mat);
  m.rotation.x = -Math.PI / 2;
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}
function box(parent, w, h, d, mat, x, y, z) {
  const m = new T.Mesh(new T.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}
/** 每隔 step 公尺呼叫一次,左右兩側都要 */
function along(step, from, fn) {
  for (let z = -from, i = 0; z > -PERIOD; z -= step, i++) for (const s of [-1, 1]) fn(z, s, i);
}

const repeating = (tex, x, y) => { tex.wrapS = tex.wrapT = T.RepeatWrapping; tex.repeat.set(x, y); return tex; };

export function buildRoad() {
  let seed = 11;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const between = (a, b) => a + rnd() * (b - a);

  const M = {
    asphalt: lambert(0x5d636b), white: new T.MeshBasicMaterial({ color: 0xf7f4ea }), yellow: new T.MeshBasicMaterial({ color: 0xffc72c }),
    trunk: lambert(0x7b5a42), tint: lambert(0xffffff), facet: lambert(0xffffff, { flatShading: true }),
    pole: lambert(0xb9bec2), water: lambert(0x4a9fc4), foam: new T.MeshBasicMaterial({ color: 0xf2fbfb }),
  };
  const G = {
    cube: new T.BoxGeometry(1, 1, 1), trunk: new T.CylinderGeometry(0.16, 0.24, 1, 7), ball: new T.IcosahedronGeometry(1, 1),
    pole: new T.CylinderGeometry(0.06, 0.08, 1, 6), cone: new T.ConeGeometry(1, 1, 8), roof: new T.ConeGeometry(1, 1, 4),
  };

  function section(groundColor) {
    const group = new T.Group();
    const crowd = [];
    plane(group, 420, PERIOD, lambert(groundColor), 0, -0.03);
    plane(group, EDGE * 2, PERIOD, M.asphalt, 0, 0);
    for (const s of [-1, 1]) plane(group, 0.13, PERIOD, M.white, s * (EDGE - 0.35), 0.014);
    const dashes = [];
    for (let z = -2; z > -PERIOD; z -= 8) dashes.push([0, 0.012, z, 0.14, 0.004, 3]);
    scatter(group, G.cube, M.yellow, dashes);
    return { group, crowd };
  }
  const people = (sec, z, s, n, gap = 1) => {
    for (let k = 0; k < n; k++) sec.crowd.push({ x: s * (EDGE + 1.2 + (k % 2) * 0.9), z: z - k * gap + rnd() * 0.4, k: between(0.85, 1.1), ph: rnd() * 6.28, color: pick(FLAGS), skin: pick(SKIN) });
  };
  const trees = (group, spots, colors) => {
    scatter(group, G.trunk, M.trunk, spots.map(([x, z, k]) => [x, 1.3 * k, z, k, 2.6 * k, k]));
    scatter(group, G.ball, M.facet, spots.flatMap(([x, z, k]) => [0, 1].map((j) => [x + between(-0.7, 0.7) * k, (3.1 + j * 0.8) * k, z + between(-0.7, 0.7) * k, 1.5 * k, 1.25 * k, 1.5 * k, rnd() * 6, colors[j]])));
  };
  /** 椰子樹:一根高樹幹加一圈葉子 */
  const palms = (group, spots) => {
    scatter(group, G.trunk, M.trunk, spots.map(([x, z, k]) => [x, 2.6 * k, z, 0.8 * k, 5.2 * k, 0.8 * k]));
    const leaf = new T.BoxGeometry(0.4, 0.06, 2.3);
    leaf.translate(0, 0, 1.1); leaf.rotateX(0.42);
    scatter(group, leaf, M.tint, spots.flatMap(([x, z, k]) => Array.from({ length: 7 }, (_, i) => [x, 5.25 * k, z, k, k, k, (i / 7) * 6.283, i % 2 ? 0x3f8f4a : 0x56a552])));
  };
  /** 補給站:鋪藍布的長桌、水杯和招牌 */
  const station = (sec, z) => {
    const x = EDGE + 1.1;
    box(sec.group, 1, 0.85, 7, lambert(0x2f6fde), x, 0.43, z);
    const cups = [];
    for (let i = 0; i < 26; i++) cups.push([x + ((i % 2) - 0.5) * 0.45, 0.95, z - 3.2 + i * 0.25, 0.13, 0.2, 0.13]);
    scatter(sec.group, G.cube, M.white, cups);
    scatter(sec.group, new T.PlaneGeometry(3, 1.1), new T.MeshBasicMaterial({ map: label('補給站', '#2f6fde', 384, 140) }), [[x + 1.2, 3, z + 3.62], [x + 1.2, 3, z + 3.48, 1, 1, 1, Math.PI]]);
    for (const dx of [-1.3, 1.3]) box(sec.group, 0.1, 3.5, 0.1, M.pole, x + 1.2 + dx, 1.75, z + 3.55);
    for (let k = 0; k < 6; k++) sec.crowd.push({ x: x + 1.1, z: z - 2.8 + k * 1.1, k: between(0.95, 1.1), ph: rnd() * 6.28, color: 0xffc72c, skin: pick(SKIN) });
  };

  // ---------- 市區 ----------
  const city = section(0xcdc6b8);
  {
    const { group } = city;
    for (const s of [-1, 1]) box(group, 4.2, 0.14, PERIOD, lambert(0xe6dfd0), s * (EDGE + 2.6), 0.05, -PERIOD / 2);
    const facade = (floors) => canvasTexture(256, 64 * floors, (g, w, h) => {
      g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
      for (let f = 0; f < floors; f++) for (let c = 0; c < 4; c++) {
        const y = f * 64;
        const shop = f === floors - 1;
        g.fillStyle = shop ? '#4b5870' : '#7fa3b5'; g.fillRect(c * 64 + 9, y + (shop ? 8 : 14), 46, shop ? 56 : 34);
        if (!shop) { g.fillStyle = '#d5e6ea'; g.fillRect(c * 64 + 9, y + 14, 21, 34); g.fillStyle = '#cfc7b8'; g.fillRect(c * 64 + 5, y + 50, 54, 5); }
      }
    });
    const walls = [0xf3e2c4, 0xe9c9b1, 0xcfdcd6, 0xe8d8e0, 0xf5efe2, 0xd8c7a6, 0xc9d6e2];
    const low = []; const high = [];
    along(10, 5, (z, s) => {
      const tall = rnd() < 0.3;
      const h = tall ? between(19, 27) : between(9, 13);
      (tall ? high : low).push([s * (EDGE + 10), h / 2, z, 10, h, 9.6, 0, pick(walls)]);
    });
    scatter(group, G.cube, new T.MeshLambertMaterial({ map: facade(3) }), low);
    scatter(group, G.cube, new T.MeshLambertMaterial({ map: facade(7) }), high);
    // 伸出來的直式招牌
    const shops = [['早餐', '#e0322b'], ['書店', '#1f7a55'], ['藥局', '#2f6fde'], ['豆花', '#b5552a'], ['麵館', '#c4502f'], ['冰果', '#9a4fd0']];
    const board = new T.PlaneGeometry(1.5, 3);
    const spots = shops.map(() => []);
    along(10, 9.6, (z, s, i) => spots[(i * 2 + (s > 0 ? 1 : 0)) % shops.length].push([s * (EDGE + 4.1), between(4.6, 6), z]));
    shops.forEach(([text, bg], i) => scatter(group, board, new T.MeshBasicMaterial({ map: label(text, bg, 128, 256, true) }), spots[i].flatMap(([x, y, z]) => [[x, y, z], [x, y, z, 1, 1, 1, Math.PI]]))); // 正反兩面都要讀得懂
    const spotsTree = [];
    along(20, 14, (z, s) => { spotsTree.push([s * (EDGE + 3.6), z, 0.8]); });
    trees(group, spotsTree, [0x4c9a4c, 0x3f8a45]);
    along(12, 14, (z, s) => people(city, z, s, 9, 1.05));
    station(city, -170);
  }

  // ---------- 河濱 ----------
  const river = section(0x79b95c);
  {
    const { group } = river;
    plane(group, 70, PERIOD, M.water, -55, -0.01);
    plane(group, 1.2, PERIOD, lambert(0xd9cfb4), -19.8, 0);
    // 對岸的樓房
    const far = [];
    for (let z = -6; z > -PERIOD; z -= 13) { const h = between(8, 26); far.push([-98, h / 2, z, 10, h, between(7, 12), 0, pick([0xdfe6ea, 0xcbd8df, 0xe8e0d2, 0xbccbd4])]); }
    scatter(group, G.cube, M.tint, far);
    // 右邊的堤防
    const levee = box(group, 15, 0.5, PERIOD, lambert(0x8fc76f), 19, 2.6, -PERIOD / 2);
    levee.rotation.z = 0.42;
    box(group, 5, 0.5, PERIOD, lambert(0xd8d2c4), 28, 5.8, -PERIOD / 2);
    // 跨河大橋,從橋下跑過去
    const red = lambert(0xd8412f);
    box(group, 150, 1.4, 9, lambert(0xe9e4da), -30, 9.2, -120);
    for (const x of [-9, 11, -40, -75]) box(group, 1.8, 8.6, 6, lambert(0xd2ccc0), x, 4.3, -120);
    for (const z of [-116, -124]) {
      const arch = new T.Mesh(new T.TorusGeometry(26, 0.6, 6, 28, Math.PI), red);
      arch.scale.y = 0.55; arch.position.set(-42, 9.8, z); group.add(arch);
      const hangers = [];
      for (let i = 1; i < 12; i++) { const x = -26 + i * (52 / 12); const h = Math.sqrt(26 * 26 - x * x) * 0.55; hangers.push([-42 + x, 9.8 + h / 2, z, 1.6, h, 1.6]); }
      scatter(group, G.pole, red, hangers);
    }
    const boats = [[-34, -40], [-46, -95], [-38, -180], [-60, -215]];
    scatter(group, G.cube, M.tint, boats.map(([x, z], i) => [x, 0.4, z, 1.5, 0.8, 5, 0.2, FLAGS[i]]));
    scatter(group, G.roof, M.white, boats.map(([x, z]) => [x, 3.2, z, 1.6, 4.6, 0.25]));
    const spots = [];
    along(11, 6, (z, s) => { if (Math.abs(z + 120) > 9) spots.push([s < 0 ? -between(12, 17) : EDGE + between(4, 6), z, between(0.8, 1.15)]); });
    trees(group, spots, [0x63ab52, 0x4c9a4c]);
    along(40, 20, (z, s) => people(river, z, s, 6));
    station(river, -70);
  }

  // ---------- 稻田 ----------
  const farm = section(0xa08a56);
  {
    const { group } = farm;
    const rows = canvasTexture(64, 64, (g) => {
      g.fillStyle = '#fff'; g.fillRect(0, 0, 64, 64);
      g.fillStyle = '#c3cfa6'; for (let x = 0; x < 64; x += 16) g.fillRect(x, 0, 6, 64);
    });
    const field = new T.PlaneGeometry(1, 1);
    field.rotateX(-Math.PI / 2);
    const plots = [];
    for (const s of [-1, 1]) for (let c = 0; c < 5; c++) for (let z = -10; z > -PERIOD; z -= 20) plots.push([s * (EDGE + 12 + c * 19.5), 0.03, z, 18, 1, 18.6, 0, pick([0x8cc152, 0x7db548, 0xb7cf5a, 0xe3c84f, 0x9ccc65])]);
    scatter(group, field, new T.MeshLambertMaterial({ map: repeating(rows, 5, 1) }), plots);
    // 靠近路邊的稻子做成立體,有經過的感覺
    const rice = [];
    along(1.5, 1, (z, s) => { for (let k = 0; k < 2; k++) rice.push([s * (EDGE + 3.6 + k * 1.3 + rnd() * 0.4), 0.35, z + rnd() * 0.6, 0.32, 0.75, 0.32, rnd() * 3, pick([0x9ccc55, 0xc9cf58, 0x86bb4a])]); });
    scatter(group, new T.ConeGeometry(1, 1, 5), M.tint, rice);
    // 農舍
    const homes = [[-26, -45], [30, -85], [-38, -150], [25, -205]];
    scatter(group, G.cube, M.tint, homes.map(([x, z]) => [x, 1.8, z, 8, 3.6, 10, 0, 0xf5ead6]));
    scatter(group, G.roof, M.facet, homes.map(([x, z]) => [x, 4.6, z, 7.6, 2.2, 8.6, Math.PI / 4, 0xb5472f]));
    // 電線桿
    const poles = [];
    for (let z = -15; z > -PERIOD; z -= 30) poles.push([-(EDGE + 2.4), 3.6, z, 1.5, 7.2, 1.5]);
    scatter(group, G.pole, lambert(0x9a938a), poles);
    scatter(group, G.cube, lambert(0x9a938a), poles.map(([x, , z]) => [x, 6.7, z, 1.8, 0.12, 0.12]));
    for (const dx of [-0.8, 0.8]) box(group, 0.03, 0.03, PERIOD, lambert(0x4b4b4b), -(EDGE + 2.4) + dx, 6.8, -PERIOD / 2);
    palms(group, Array.from({ length: 12 }, (_, i) => [EDGE + 2.3, -8 - i * 20, between(0.95, 1.2)]));
    along(60, 34, (z, s) => people(farm, z, s, 5));
    station(farm, -125);
  }

  // ---------- 海邊 ----------
  const coast = section(0x86bd62);
  {
    const { group } = coast;
    plane(group, 16, PERIOD, lambert(0xf0dca8), EDGE + 10, -0.02);
    plane(group, 190, PERIOD, M.water, EDGE + 112, -0.01);
    plane(group, 1.6, PERIOD, M.foam, EDGE + 17.4, 0);
    plane(group, 0.5, PERIOD, M.foam, EDGE + 21, 0.005);
    // 左邊的岩壁
    const rocks = [];
    for (let z = -4; z > -PERIOD; z -= 8) rocks.push([-between(25, 31), between(0, 2), z, between(6, 9), between(6, 13), between(6, 8), rnd() * 6, pick([0x8d9a7a, 0x7f9a68, 0x9aa08a])]);
    scatter(group, G.ball, M.facet, rocks);
    // 燈塔
    const tower = new T.Mesh(new T.CylinderGeometry(1.5, 2.3, 13, 16), lambert(0xffffff)); tower.position.set(-15.5, 6.5, -150); group.add(tower);
    for (const [y, r] of [[4, 2.05], [9, 1.75]]) { const band = new T.Mesh(new T.CylinderGeometry(r, r + 0.13, 1.7, 16), lambert(0xe0322b)); band.position.set(-15.5, y, -150); group.add(band); }
    const lamp = new T.Mesh(new T.CylinderGeometry(1.1, 1.1, 1.8, 12), M.yellow); lamp.position.set(-15.5, 13.9, -150); group.add(lamp);
    const cap = new T.Mesh(new T.ConeGeometry(1.7, 1.4, 12), lambert(0xe0322b)); cap.position.set(-15.5, 15.5, -150); group.add(cap);
    // 陽傘和帆船
    const shade = [];
    for (let z = -12, i = 0; z > -PERIOD; z -= 17, i++) shade.push([EDGE + between(7, 13), 2.2, z, 1.7, 0.8, 1.7, 0, FLAGS[i % FLAGS.length]]);
    scatter(group, G.cone, M.facet, shade);
    scatter(group, G.pole, M.white, shade.map(([x, , z]) => [x, 1, z, 0.7, 2, 0.7]));
    const boats = [[42, -30], [60, -90], [38, -140], [75, -190], [50, -225]];
    scatter(group, G.cube, M.tint, boats.map(([x, z], i) => [x, 0.4, z, 1.6, 0.9, 5, 0.3, FLAGS[(i + 1) % 5]]));
    scatter(group, G.roof, M.white, boats.map(([x, z]) => [x, 4, z, 2, 6, 0.3]));
    const spots = [];
    along(16, 7, (z, s) => { if (s < 0 && Math.abs(z + 150) < 5) return; spots.push([s < 0 ? -between(9, 12) : EDGE + 3, z, between(0.95, 1.25)]); });
    palms(group, spots);
    along(40, 12, (z, s) => people(coast, z, s, 6));
    station(coast, -205);
  }

  // 里程牌:一次最多看到前方幾面,由 world.js 移動並換字
  const signs = Array.from({ length: 3 }, () => {
    const group = new T.Group();
    const x = -(EDGE + 1.3);
    box(group, 0.12, 2.6, 0.12, M.pole, x, 1.3, -0.08);
    const board = new T.Mesh(new T.PlaneGeometry(1.9, 0.95), new T.MeshBasicMaterial({ map: canvasTexture(4, 4, () => {}) }));
    board.position.set(x, 2.6, 0);
    group.add(board);
    return { group, board };
  });
  return { sections: [city, river, farm, coast], signs };
}

function label(text, bg, w, h, vertical = false) {
  return canvasTexture(w, h, (g) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#fff'; g.lineWidth = 6; g.strokeRect(7, 7, w - 14, h - 14);
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    const size = vertical ? w * 0.74 : h * 0.62;
    g.font = `900 ${size}px "Noto TC Game", "PingFang TC", sans-serif`;
    if (vertical) [...text].forEach((ch, i) => g.fillText(ch, w / 2, (h * (i + 0.5)) / text.length + 4));
    else g.fillText(text, w / 2, h / 2 + 4);
  });
}
