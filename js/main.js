import { SwingTracker, TapTracker, speedFromPower, MAX_SPEED } from './swing.js';
import { Race, ROSTER, formatTime } from './race.js';
import { PoseCamera, preload } from './pose.js';
import { World } from './world.js';
import * as sound from './audio.js';

const $ = (id) => document.getElementById(id);
const store = {
  get: (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* 私密瀏覽 */ } },
};

const HOLD_SECONDS = 0.9; // 舉手要停多久
const BARS = 14;

// ---------- 設定 ----------
const settings = { distance: 100, level: 'easy', sense: 1 };
for (const key of Object.keys(settings)) {
  const inputs = [...document.querySelectorAll(`input[name=${key}]`)];
  const saved = store.get(key, String(settings[key]));
  const pick = inputs.find((i) => i.value === saved) ?? inputs.find((i) => i.value === String(settings[key]));
  pick.checked = true;
  const read = (v) => { settings[key] = key === 'level' ? v : Number(v); };
  read(pick.value);
  inputs.forEach((i) => i.addEventListener('change', () => {
    read(i.value); store.set(key, i.value);
    if (key === 'distance') world?.setDistance(settings.distance);
  }));
}

// ---------- 狀態 ----------
let world = null;
let race = null;
let screen = 'home';
let phase = '';         // 比賽畫面的小階段:countdown | running | finished
let phaseTime = 0;
let countStep = -1;
let tracker = new SwingTracker();
let useCam = false;
let hold = 0;           // 舉手已維持的秒數
let mustLower = false;  // 要先放下手才能再觸發，避免衝線歡呼時誤按
let wakeLock = null;
const camera = new PoseCamera($('video'));
const camCtx = $('cam').getContext('2d');
let lastLandmarks = null;
let session = 0; // 使用者中途返回時，讓還在載入的流程作廢

function show(name) {
  screen = name;
  document.body.dataset.screen = name;
}

function setText(el, text) { if (el.textContent !== text) el.textContent = text; }

function newRace() {
  race = new Race({ distance: settings.distance, level: settings.level });
  world.setDistance(settings.distance);
}

function call(text) {
  $('call').replaceChildren(...(text ? [Object.assign(document.createElement('span'), { textContent: text })] : []));
}

async function keepAwake(on) {
  try {
    if (on && !wakeLock) {
      wakeLock = await navigator.wakeLock?.request('screen');
      wakeLock?.addEventListener('release', () => { wakeLock = null; });
    } else if (!on) await wakeLock?.release();
  } catch { /* 低電量模式會拒絕，不影響遊戲 */ }
}

// ---------- 流程 ----------
function goHome() {
  session++;
  camera.close();
  lastLandmarks = null;
  useCam = false;
  document.body.classList.remove('with-cam');
  keepAwake(false);
  sound.setCrowd(0);
  call('');
  newRace();
  world.mode = 'home'; world.cut();
  show('home');
}

async function goCamera() {
  const mine = ++session;
  sound.unlock();
  useCam = true;
  tracker = new SwingTracker();
  hold = 0; mustLower = false;
  document.body.classList.add('with-cam');
  newRace();
  world.mode = 'setup'; world.cut();
  show('setup');
  $('camNote').textContent = '請允許使用鏡頭';
  setText($('promptText'), '正在開啟鏡頭');
  try {
    await camera.open();
    if (mine !== session) { if (screen === 'home') camera.close(); return; }
    keepAwake(true);
    $('camNote').textContent = '';
    await camera.start((p) => {
      if (mine === session) $('camNote').textContent = p < 1 ? `下載動作辨識 ${Math.round(p * 100)}%` : '';
    });
    if (mine !== session) { if (screen === 'home') camera.close(); return; }
    $('camNote').textContent = '';
  } catch (err) {
    if (mine !== session) return;
    console.error(err);
    showError(err);
  }
}

function goTap() {
  session++;
  sound.unlock();
  camera.close();
  useCam = false;
  tracker = new TapTracker();
  document.body.classList.remove('with-cam');
  keepAwake(true);
  startCountdown();
}

function startCountdown() {
  newRace();
  phase = 'countdown'; phaseTime = 0; countStep = -1;
  world.mode = 'setup'; world.cut();
  setText($('coach'), '');
  buildRail();
  show('race');
}

function finish() {
  const me = race.player;
  const rank = race.rank;
  sound.fanfare(rank);
  const key = `best-${race.distance}${useCam ? '' : '-tap'}`;
  const best = Number(store.get(key, '0'));
  const isNew = !best || me.finish < best;
  if (isNew) store.set(key, String(me.finish));

  setText($('resRank'), String(rank));
  setText($('resLine'), `${race.distance} 公尺`);
  setText($('resTime'), formatTime(me.finish));
  $('resPb').classList.toggle('new', isNew);
  setText($('resPb'), !best ? '第一筆紀錄，下次就來破它' : isNew ? `破紀錄！快了 ${formatTime(best - me.finish)} 秒` : `個人最佳 ${formatTime(best)}`);
  setText($('resTop'), `${(race.topSpeed * 3.6).toFixed(1)} 公里/時`);
  setText($('resSwings'), `${tracker.swings} 下`);
  // 還沒衝線的對手，用平均配速估算完賽時間
  const rows = race.runners.map((r) => ({ r, t: r.finish ?? race.time + (race.distance - r.pos) / r.pace })).sort((a, b) => a.t - b.t);
  $('board').replaceChildren(...rows.map(({ r, t }, i) => {
    const li = document.createElement('li');
    if (r.isPlayer) li.className = 'me';
    const n = document.createElement('b'); n.textContent = i + 1;
    const dot = document.createElement('i'); dot.style.background = css(r.shirt);
    const time = document.createElement('em'); time.textContent = formatTime(t);
    li.append(n, dot, r.name, time);
    return li;
  }));
  phase = 'finished'; phaseTime = 0;
}

function showResult() {
  hold = 0; mustLower = true;
  world.mode = 'finish'; world.cut();
  show('result');
}

// ---------- 錯誤說明 ----------
const ERRORS = {
  NotAllowedError: ['鏡頭沒有開放', '請到 iPad 的「設定」→「App」→「Safari」→「相機」，改成「允許」或「詢問」，再回來按「再試一次」。\n如果是從 LINE 或其他 App 裡打開的，請改用 Safari 開啟這個網頁。'],
  NotFoundError: ['找不到鏡頭', '這台裝置沒有可用的鏡頭，可以改用點螢幕的方式玩。'],
  NotReadableError: ['鏡頭正在被使用', '請先關掉 FaceTime、相機或其他正在用鏡頭的 App,再試一次。'],
  NotSupportedError: ['這個瀏覽器不能用鏡頭', '請改用 Safari 開啟這個網頁。從 LINE 或其他 App 裡打開的網頁常常不能使用鏡頭。'],
  Ended: ['鏡頭中斷了', '鏡頭被系統或其他 App 關掉了，按「再試一次」重新開啟。'],
};
function showError(err) {
  const [title, text] = ERRORS[err.name] ?? ['動作辨識沒有載入成功', '請確認網路連線，再試一次。第一次需要下載約 15 MB。'];
  setText($('oopsTitle'), title);
  setText($('oopsText'), text);
  if (!$('oops').open) $('oops').showModal();
}
const cameraLost = (err) => { if (useCam) { show('setup'); phase = ''; call(''); showError(err); } };
camera.onEnded = () => cameraLost({ name: 'Ended' });
camera.onFailed = cameraLost;
$('oops').addEventListener('cancel', goHome);
$('oopsRetry').addEventListener('click', () => { $('oops').close(); goCamera(); });
$('oopsTap').addEventListener('click', () => { $('oops').close(); goTap(); });

// ---------- 按鈕 ----------
$('btnCamera').addEventListener('click', goCamera);
$('btnTap').addEventListener('click', goTap);
$('btnBack').addEventListener('click', goHome);
$('btnHome').addEventListener('click', goHome);
$('btnQuit').addEventListener('click', goHome);
$('btnAgain').addEventListener('click', () => { sound.unlock(); startCountdown(); });
const paintMute = () => { setText($('btnMute'), `聲音：${sound.isMuted() ? '關' : '開'}`); $('btnMute').setAttribute('aria-pressed', String(sound.isMuted())); };
$('btnMute').addEventListener('click', () => { sound.unlock(); sound.setMuted(!sound.isMuted()); paintMute(); });
paintMute();

function tap(side) {
  if (screen !== 'race' || phase !== 'running' || useCam) return;
  tracker.tap(side, performance.now());
  const b = $(side === 'left' ? 'tapL' : 'tapR');
  b.classList.add('hit'); setTimeout(() => b.classList.remove('hit'), 90);
}
$('tapL').addEventListener('pointerdown', () => tap('left'));
$('tapR').addEventListener('pointerdown', () => tap('right'));
addEventListener('keydown', (e) => {
  if (e.repeat) return;
  if (e.key === 'ArrowLeft') tap('left');
  if (e.key === 'ArrowRight') tap('right');
});
document.addEventListener('gesturestart', (e) => e.preventDefault()); // Safari 的雙指縮放
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { sound.setCrowd(0); return; }
  if (screen !== 'home') { keepAwake(true); if (useCam) $('video').play().catch(() => {}); }
});

// ---------- 鏡頭畫面 ----------
const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16]];
camera.onPose = (lm, t, aspect) => {
  lastLandmarks = lm;
  if (useCam) tracker.update(lm, t, aspect);
};
function drawCam() {
  const { video } = camera;
  if (!camera.stream || video.readyState < 2) return;
  const W = 640; const H = 480;
  const s = Math.max(W / video.videoWidth, H / video.videoHeight);
  const w = video.videoWidth * s; const h = video.videoHeight * s;
  const ox = (W - w) / 2; const oy = (H - h) / 2;
  camCtx.save();
  camCtx.translate(W, 0); camCtx.scale(-1, 1); // 像照鏡子
  camCtx.drawImage(video, ox, oy, w, h);
  if (lastLandmarks) {
    const ok = (i) => (lastLandmarks[i].visibility ?? 1) > 0.4;
    const pt = (i) => [ox + lastLandmarks[i].x * w, oy + lastLandmarks[i].y * h];
    camCtx.lineCap = 'round'; camCtx.lineWidth = 11; camCtx.strokeStyle = '#ffc72c';
    for (const [a, b] of BONES) if (ok(a) && ok(b)) { camCtx.beginPath(); camCtx.moveTo(...pt(a)); camCtx.lineTo(...pt(b)); camCtx.stroke(); }
    camCtx.fillStyle = '#e0322b'; camCtx.strokeStyle = '#fff'; camCtx.lineWidth = 5;
    for (const i of [15, 16]) if (ok(i)) { camCtx.beginPath(); camCtx.arc(...pt(i), 17, 0, 7); camCtx.fill(); camCtx.stroke(); }
  }
  camCtx.restore();
}

// ---------- HUD ----------
const css = (hex) => `#${hex.toString(16).padStart(6, '0')}`;
$('bar').append(...Array.from({ length: BARS }, (_, i) => Object.assign(document.createElement('i'), { className: i >= BARS - 4 ? 'hot' : '' })));
let dots = [];
function buildRail() {
  dots = ROSTER.map((r, i) => {
    const d = document.createElement('i');
    d.style.background = css(r.shirt);
    if (race.runners[i].isPlayer) d.className = 'me';
    return d;
  });
  $('rail').replaceChildren(...dots);
}

let coachHold = 0;
function coach(dt) {
  coachHold -= dt;
  if (coachHold > 0) return;
  let msg = '';
  const v = race.player.speed;
  if (useCam && !tracker.shoulders) msg = '看不到你，站回鏡頭中間';
  else if (useCam && !tracker.hands[0] && !tracker.hands[1]) msg = '往後退一點，讓手入鏡';
  else if (race.time > 1.5 && v < 1) msg = useCam ? '擺動手臂，跑起來！' : '左右輪流點！';
  else if (race.distance - race.player.pos < 20 && race.rank > 1) msg = '最後衝刺！';
  else if (v > 8.5) msg = '超快！';
  if (msg !== $('coach').textContent) { setText($('coach'), msg); coachHold = 0.8; }
}

function updateHud(dt) {
  const me = race.player;
  setText($('rank'), String(race.rank));
  setText($('clock'), (me.finish ?? race.time).toFixed(me.finish ? 2 : 1));
  const kmh = String(Math.round(me.speed * 3.6));
  setText($('speed'), kmh);
  const left = Math.max(0, Math.ceil(race.distance - me.pos));
  setText($('remain'), left ? `還有 ${left} 公尺` : '到終點了！');
  const lit = Math.round((me.speed / (MAX_SPEED * 0.92)) * BARS);
  [...$('bar').children].forEach((b, i) => b.classList.toggle('on', i < lit));
  race.runners.forEach((r, i) => { dots[i].style.left = `${Math.min(1, r.pos / race.distance) * 100}%`; });
  if (phase === 'running') coach(dt); else setText($('coach'), '');
}

// ---------- 舉手手勢 ----------
function raiseHold(dt) {
  if (!tracker.raised) { mustLower = false; hold = Math.max(0, hold - dt * 2.5); return false; }
  if (mustLower) return false;
  hold += dt;
  if (hold < HOLD_SECONDS) return false;
  hold = 0;
  sound.ready();
  return true;
}

// ---------- 主迴圈 ----------
const COUNT = [['各就各位', 0], ['預備', 1.3], ['跑！', 2.5]];
let last = performance.now();

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000); // 切到背景再回來時不會一次跳很遠
  last = now;
  phaseTime += dt;
  if (!useCam && tracker.tick) tracker.tick(now, dt);

  if (useCam && (screen === 'setup' || screen === 'race')) drawCam();

  if (screen === 'setup' && useCam) {
    const ready = camera.running && camera.seen;
    if (camera.running) setText($('camNote'), ready ? '' : '動作辨識準備中');
    const checks = [tracker.shoulders, ...tracker.hands];
    [...$('checks').children].forEach((li, i) => li.classList.toggle('ok', ready && checks[i]));
    if (ready) {
      setText($('promptText'), !tracker.shoulders ? '把 iPad 立好，退後兩步站到鏡頭前' : '舉起雙手停 1 秒，準備起跑');
      if (raiseHold(dt)) startCountdown();
    } else if (camera.stream) setText($('promptText'), '把 iPad 立好，退後兩步站到鏡頭前');
    $('holdFill').style.transform = `scaleX(${Math.min(1, hold / HOLD_SECONDS)})`;
  }

  if (screen === 'race') {
    if (phase === 'countdown') {
      const next = COUNT.findLastIndex(([, at]) => phaseTime >= at);
      if (next !== countStep) {
        countStep = next;
        call(COUNT[next][0]);
        if (next < 2) { sound.beep(); if (next === 1) sound.setCrowd(0.25); } else {
          sound.gun();
          phase = 'running'; phaseTime = 0;
          tracker.resetSwings();
          world.mode = 'race';
          world.playerModel.onStep = sound.step;
        }
      }
    } else {
      if (phase === 'running' && phaseTime > 0.8) call('');
      race.update(dt, phase === 'running' ? speedFromPower(tracker.power, settings.sense) : 0);
      sound.setCrowd(0.35 + 0.65 * Math.max(0, race.player.pos / race.distance - 0.5) * 2);
      world.excite = 0.3 + 0.7 * (race.player.pos / race.distance);
      if (phase === 'running' && race.done) { finish(); call('到了！'); }
      if (phase === 'finished' && phaseTime > 1.8) { call(''); showResult(); }
    }
    updateHud(dt);
  }

  if (screen === 'result') {
    race.update(dt, 0);
    sound.setCrowd(Math.max(0, 1 - phaseTime / 8));
    if (useCam && phaseTime > 3 && raiseHold(dt)) startCountdown();
    $('againFill').style.transform = `scaleX(${Math.min(1, hold / HOLD_SECONDS)})`;
  }

  const live = screen === 'home' || (screen === 'result' && race.rank <= 3) || !tracker.tracked ? null : tracker;
  world.update(dt, {
    racers: race.runners,
    live: live && phase !== 'countdown' ? live : live && useCam ? live : null,
    moodOf: (r) => {
      if (screen === 'home') return 'warmup';
      if (screen === 'result' && r.isPlayer && race.rank <= 3) return 'cheer';
      return 'run';
    },
  });
}

// ---------- 啟動 ----------
async function boot() {
  // 場景裡的號碼布和看板是畫在 canvas 上的，要等字型好了再畫
  await Promise.race([
    Promise.all([document.fonts.load('900 40px "Noto TC Game"', '擺臂終點'), document.fonts.load('italic 800 40px "Barlow Condensed"', '0123')]),
    new Promise((r) => setTimeout(r, 2500)),
  ]).catch(() => {});
  try {
    world = new World($('world'));
  } catch (err) {
    console.error(err);
    setText($('btnCamera'), '這個瀏覽器無法顯示 3D 畫面');
    $('btnCamera').disabled = $('btnTap').disabled = true;
    return;
  }
  world.setRunners(ROSTER.map((r, lane) => ({ ...r, lane, isPlayer: lane === 2 })));
  addEventListener('resize', () => world.resize());
  goHome();
  requestAnimationFrame((t) => { last = t; frame(t); });
  preload().catch(() => {}); // 先在背景下載，按下開始時就不用等
}
boot();

// 自動測試用
window.__game = { get state() { return { screen, phase, race, tracker, engine: camera.engine?.kind, fps: camera.fps }; } };
