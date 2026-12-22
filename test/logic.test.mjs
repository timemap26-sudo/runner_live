import test from 'node:test';
import assert from 'node:assert/strict';
import { SwingTracker, TapTracker, speedFromPower, MAX_SPEED } from '../js/swing.js';
import { Race, PLAYER, formatTime } from '../js/race.js';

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
    while (!race.done) race.update(1 / 60, v);
    return race;
  };
  const r = play(5, 'easy');
  assert.ok(Math.abs(r.player.finish - 20.4) < 0.3, String(r.player.finish));
  assert.equal(r.rank, 1);
  assert.equal(play(3, 'hard').rank, 5);
  assert.equal(play(10, 'hard').rank, 1);
  assert.equal(r.runners[PLAYER].isPlayer, true);
});

test('時間格式', () => {
  assert.equal(formatTime(9.876), '9.88');
  assert.equal(formatTime(59.999), '1:00.00');
  assert.equal(formatTime(83.4), '1:23.40');
});
