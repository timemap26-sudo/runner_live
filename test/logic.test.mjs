import test from 'node:test';
import assert from 'node:assert/strict';
import { SwingTracker, TapTracker, assignPoses, speedFromPower, MAX_SPEED } from '../js/swing.js';
import { Race, course, formatTime, formatClock } from '../js/race.js';

let seed = 1;
const noise = (a) => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647 - 0.5) * 2 * a; };

/** 假的正面人像。hz=擺臂頻率,amp=手腕上下幅度(肩寬),size=肩寬占畫面高度 */
function person(t, { hz = 0, amp = 0.8, size = 0.25, jitter = 0.002, drift = 0, one = false, raise = false, noWrist = false } = {}) {
  const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0.9 }));
  const A = 4 / 3;
  const cx = 0.5 + drift * Math.sin(t * 2);
  const put = (i, x, y) => { lm[i] = { x: cx + x * size / A + noise(jitter), y: 0.35 + y * size + noise(jitter), visibility: 0.9 }; };
  put(0, 0, -0.7);
  for (const [s, k] of [[1, 0], [-1, 1]]) {
    const ph = Math.sin(2 * Math.PI * hz * t + k * Math.PI) * (one && k ? 0 : 1);
    put(11 + k, s * 0.5, 0);
    put(13 + k, s * 0.7, 0.75 + (ph * amp) / 5);
    put(15 + k, s * 0.5, raise ? -1.4 : 0.9 + (ph * amp) / 2);
    put(23 + k, s * 0.32, 1.45);
    if (noWrist) lm[15 + k].visibility = 0.1;
  }
  return lm;
}
function run(opts, { fps = 30, secs = 4, tr = new SwingTracker(), t0 = 0 } = {}) {
  for (let i = 0; i <= secs * fps; i++) tr.update(person(t0 + i / fps, opts), (t0 + i / fps) * 1000 + 1);
  return tr;
}
const speed = (opts, o) => speedFromPower(run(opts, o).power);

test('站著不動不會跑,就算有抖動或左右晃', () => {
  assert.equal(speed({}), 0);
  assert.equal(speed({ jitter: 0.004 }), 0);
  assert.ok(speed({ drift: 0.05 }) < 0.3);
});

test('擺越快跑越快,慢擺會動、全力擺接近極速', () => {
  const v = [1, 1.5, 2, 2.5, 3, 3.5].map((hz) => speed({ hz }));
  for (let i = 1; i < v.length; i++) assert.ok(v[i] >= v[i - 1], v.join());
  assert.ok(v[0] > 1 && v[0] < 4.5, `慢擺 ${v[0]}`);
  assert.ok(v[4] > 7, `快擺 ${v[4]}`);
  assert.ok(v.at(-1) <= MAX_SPEED);
});

test('站遠站近速度差不多', () => {
  const near = speed({ hz: 2, size: 0.35 });
  const far = speed({ hz: 2, size: 0.12, jitter: 0.001 });
  assert.ok(Math.abs(near - far) < 0.8, `${near} vs ${far}`);
});

test('影格率不同時速度差不多', () => {
  assert.ok(Math.abs(speed({ hz: 2 }, { fps: 30 }) - speed({ hz: 2 }, { fps: 15 })) < 1.3);
});

test('只甩一隻手比雙手慢很多', () => {
  assert.ok(speed({ hz: 2.5, one: true }) < speed({ hz: 2.5 }) * 0.45);
});

test('手腕出鏡時改用手肘,仍然跑得動', () => {
  assert.ok(speed({ hz: 2.5, noWrist: true }) > 1);
});

test('擺臂次數:2 Hz 擺 4 秒約 16 下', () => {
  const n = run({ hz: 2 }).swings;
  assert.ok(n >= 14 && n <= 17, String(n));
});

test('舉雙手才算舉手', () => {
  assert.equal(run({ raise: true }).raised, true);
  assert.equal(run({ hz: 2 }).raised, false);
});

test('人離開畫面後速度歸零,回來時不會暴衝', () => {
  const tr = run({ hz: 2.5 });
  for (let i = 1; i <= 90; i++) tr.update(null, 4001 + i * 33);
  assert.ok(tr.power < 0.05);
  assert.equal(tr.tracked, false);
  run({ size: 0.4 }, { tr, t0: 8, secs: 0.5 });
  assert.equal(speedFromPower(tr.power), 0);
});

test('點螢幕模式:要左右交替', () => {
  const go = (sides) => {
    const tr = new TapTracker();
    for (let i = 0; i < 180; i++) { if (i % 9 === 0) tr.tap(sides[(i / 9) % sides.length], i * 16.7); tr.tick(i * 16.7, 0.0167); }
    return tr;
  };
  assert.ok(speedFromPower(go(['left', 'right']).power) > 4);
  assert.equal(speedFromPower(go(['left']).power), 0);
});

test('比賽:等速 5 m/s 跑 100 公尺約 20 秒,名次會依速度改變', () => {
  const play = (v, level) => {
    const race = new Race({ distance: 100, level, rand: () => 0.5 });
    while (!race.done) race.update(1 / 60, [v]);
    return race;
  };
  const rank = (x) => x.rankOf(x.players[0]);
  const r = play(5, 'easy');
  assert.ok(Math.abs(r.players[0].finish - 20.4) < 0.3, String(r.players[0].finish));
  assert.equal(r.rankOf(r.players[0]), 1);
  assert.equal(rank(play(3, 'hard')), 5);
  assert.equal(rank(play(10, 'hard')), 1);
});

test('時間格式', () => {
  assert.equal(formatTime(9.876), '9.88');
  assert.equal(formatTime(59.999), '1:00.00');
  assert.equal(formatTime(83.4), '1:23.40');
});

/** 把假人移到畫面的 x 位置(未鏡像) */
const at = (x, opts) => person(0, { size: 0.2, ...opts }).map((p) => ({ ...p, x: p.x + x - 0.5 }));
const centre = (lm) => lm && (lm[11].x + lm[12].x) / 2;

test('雙人:鏡像後左邊是 1P、右邊是 2P,與偵測順序無關', () => {
  for (const poses of [[at(0.75), at(0.25)], [at(0.25), at(0.75)]]) {
    const [p1, p2] = assignPoses(poses, [null, null]);
    assert.ok(centre(p1) > 0.7 && centre(p2) < 0.3);
  }
});

test('雙人:只看到一人時不會認錯,同一人被認成兩個時只算一個', () => {
  assert.deepEqual(assignPoses([at(0.25)], [null, null]).map(Boolean), [false, true]);
  assert.deepEqual(assignPoses([at(0.75)], [null, null]).map(Boolean), [true, false]);
  // 兩人都偏右站,1P 暫時不見:剩下的仍然是 2P
  assert.deepEqual(assignPoses([at(0.2)], [0.55, 0.85]).map(Boolean), [false, true]);
  assert.deepEqual(assignPoses([at(0.25), at(0.26)], [null, null]).map(Boolean), [false, true]);
  assert.deepEqual(assignPoses([], [0.3, 0.7]), [null, null]);
});

test('雙人比賽:各跑各的,兩人都到才結束,落後太久也會結束', () => {
  const race = new Race({ distance: 100, level: 'easy', players: 2, rand: () => 0.5 });
  const [a, b] = race.players;
  while (a.finish === null) race.update(1 / 60, [8, 5]);
  assert.equal(race.done, false);
  while (!race.done) race.update(1 / 60, [8, 5]);
  assert.ok(b.finish > a.finish && race.rankOf(a) < race.rankOf(b));

  const idle = new Race({ distance: 100, level: 'easy', players: 2 });
  while (!idle.done) idle.update(1 / 60, [8, 0]);
  assert.equal(idle.players[1].finish, null);
  assert.ok(idle.time < 40);
});

test('模型偶爾把左右認反時,站著不動仍然不會跑', () => {
  const swap = (lm) => { const o = [...lm]; for (const i of [11, 13, 15, 23]) [o[i], o[i + 1]] = [lm[i + 1], lm[i]]; return o; };
  // 平滑過的翻轉:中間會經過兩肩重疊的影格
  const mix = (a, b, k) => a.map((p, i) => ({ x: p.x + (b[i].x - p.x) * k, y: p.y + (b[i].y - p.y) * k, visibility: p.visibility }));
  const tr = new SwingTracker();
  let peak = 0;
  for (let i = 0; i < 240; i++) {
    const lm = person(i / 30, {});
    const k = [0, 0.25, 0.5, 0.75, 1, 1, 1, 0.75, 0.5, 0.25][Math.min(9, i % 40)] * (i % 40 < 10 ? 1 : 0);
    tr.update(mix(lm, swap(lm), k), i * 33.3 + 1);
    peak = Math.max(peak, tr.power);
  }
  assert.equal(speedFromPower(peak), 0, `power ${peak}`);
});

test('長距離:對手會放慢,但名次仍可分出;時鐘顯示分秒', () => {
  const pace = (distance) => new Race({ distance, level: 'normal', rand: () => 0.5 }).runners.filter((r) => !r.isPlayer).map((r) => r.pace);
  assert.deepEqual(pace(100), pace(400));
  assert.ok(Math.max(...pace(800)) < Math.max(...pace(400)));
  assert.ok(Math.max(...pace(1500)) < Math.max(...pace(800)));
  const race = new Race({ distance: 1500, level: 'easy', rand: () => 0.5 });
  while (!race.done) race.update(1 / 30, [5]);
  assert.ok(Math.abs(race.players[0].finish - 300) < 2);
  assert.equal(race.rankOf(race.players[0]), 1);
  assert.equal(formatClock(59.97), '59.9');
  assert.equal(formatClock(60), '1:00');
  assert.equal(formatClock(305.4), '5:05');
});

test('馬拉松路程縮成十分之一,紀錄和操場分開', () => {
  assert.equal(course('track', 400, 5).distance, 400);
  assert.equal(course('marathon', 400, 5).distance, 500);
  const full = course('marathon', 100, 42);
  assert.equal(full.distance, 4219.5);
  assert.equal(full.left(4219.5), '還有 42.2 公里');
  assert.equal(full.left(40), '還有 400 公尺');
  assert.notEqual(course('marathon', 100, 10).key, course('track', 100, 10).key);
});
