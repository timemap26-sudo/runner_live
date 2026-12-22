import { SwingTracker, TapTracker, assignPoses, speedFromPower, MAX_SPEED } from './swing.js';
import { Race, course, formatTime, formatClock, METERS_PER_KM } from './race.js';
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
const settings = { players: 1, venue: 'track', distance: 100, km: 5, level: 'easy', sense: 1 };
for (const key of Object.keys(settings)) {
  const inputs = [...document.querySelectorAll(`input[name=${key}]`)];
  const saved = store.get(key, String(settings[key]));
  const pick = inputs.find((i) => i.value === saved) ?? inputs.find((i) => i.value === String(settings[key]));
  pick.checked = true;
  const read = (v) => { settings[key] = key === 'level' || key === 'venue' ? v : Number(v); };
  read(pick.value);
  inputs.forEach((i) => i.addEventListener('change', () => {
    read(i.value); store.set(key, i.value);
    if (world && screen === 'home') newRace();
  }));
}

// ---------- 狀態 ----------
let world = null;
let race = null;
let screen = 'home';
let phase = '';         // 比賽畫面的小階段:countdown | running | finished
let phaseTime = 0;
let countStep = -1;
let trackers = [];      // 每位玩家一個
let lastX = [null, null]; // 雙人時兩位玩家上次站的位置
let useCam = false;
let hold = 0;           // 舉手已維持的秒數
let mustLower = false;  // 要先放下手才能再觸發，避免衝線歡呼時誤按
let wakeLock = null;
const camera = new PoseCamera($('video'));
const camCtx = $('cam').getContext('2d');
let lastPoses = [];
let session = 0; // 使用者中途返回時，讓還在載入的流程作廢

function show(name) {
  screen = name;
  document.body.dataset.screen = name;
}

function setText(el, text) { if (el.textContent !== text) el.textContent = text; }

const duo = () => race.players.length === 2;
const makeTrackers = (Kind) => { trackers = race.players.map(() => new Kind()); lastX = [null, null]; };

let lineupChanged = true;
let route = null; // 這場比賽的路線,見 race.js 的 course()
function newRace() {
  const { level, players } = settings;
  route = course(settings.venue, settings.distance, settings.km);
  const { distance } = route;
  if (race?.players.length !== players) lineupChanged = true;
  race = new Race({ distance, level, players });
  if (world.venue !== route.venue) world.setVenue(route.venue);
  world.setDistance(distance);
  document.body.classList.toggle('marathon', route.venue === 'marathon');
  if (lineupChanged) { world.setRunners(race.runners); buildPanes(); lineupChanged = false; }
  document.body.classList.toggle('duo', players === 2);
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
  lastPoses = [];
  useCam = false;
  document.body.classList.remove('with-cam');
  keepAwake(false);
  sound.stopCheer();
  call('');
  newRace();
  world.mode = 'home'; world.excite = 0.3; world.cut();
  show('home');
}

async function goCamera() {
  const mine = ++session;
  sound.unlock();
  useCam = true;
  hold = 0; mustLower = false;
  document.body.classList.add('with-cam');
  newRace();
  makeTrackers(SwingTracker);
  camera.people = settings.players;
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
  newRace();
  makeTrackers(TapTracker);
  document.body.classList.remove('with-cam');
  keepAwake(true);
  startCountdown();
}

function startCountdown() {
  sound.stopCheer();
  newRace();
  phase = 'countdown'; phaseTime = 0; countStep = -1;
  world.mode = 'setup'; world.cut();
  panes.forEach((p) => { setText(p.coach, ''); p.hold = 0; p.noHands = 0; });
  buildRail();
  show('race');
}

function finish() {
  phase = 'finished'; phaseTime = 0;
  // 還沒衝線的對手,用平均配速估算完賽時間;沒跑完的玩家排最後
  const eta = (r) => r.finish ?? (r.isPlayer ? Infinity : race.time + (race.distance - r.pos) / r.pace);
  const rows = race.runners.map((r) => ({ r, t: eta(r) })).sort((a, b) => a.t - b.t);
  $('board').replaceChildren(...rows.map(({ r, t }, i) => {
    const li = document.createElement('li');
    if (r.isPlayer) li.className = 'me';
    const n = document.createElement('b'); n.textContent = i + 1;
    const dot = document.createElement('i'); dot.style.background = css(r.shirt);
    const time = document.createElement('em'); time.textContent = t === Infinity ? '未完賽' : formatTime(t);
    li.append(n, dot, r.name, time);
    return li;
  }));
  $('resStats').replaceChildren(...race.players.flatMap((p, i) => {
    const who = duo() ? `${p.name} ` : '';
    return [[`${who}最高時速`, `${(p.topSpeed * 3.6).toFixed(1)}`], [`${who}擺臂`, `${trackers[i].swings} 下`]];
  }).map(([k, v]) => {
    const d = document.createElement('div');
    d.append(Object.assign(document.createElement('dt'), { textContent: k }), Object.assign(document.createElement('dd'), { textContent: v }));
    return d;
  }));

  const me = winner();
  setText($('resTime'), formatTime(me.finish));
  document.querySelector('.place').style.borderTopColor = css(me.shirt);
  const won = duo() || race.rankOf(me) === 1;
  world.excite = won ? 1.7 : 0.6; // 觀眾跟著跳起來
  if (duo()) {
    sound.fanfare(1); sound.cheer();
    const other = race.players.find((p) => p !== me);
    setText($('resPre'), ''); setText($('resPost'), '');
    setText($('resRank'), me.name);
    setText($('resLine'), `${me.name} 贏了！`);
    $('resPb').classList.remove('new');
    setText($('resPb'), other.finish === null ? `${other.name} 還沒跑完` : `快了 ${formatTime(other.finish - me.finish)} 秒`);
    return;
  }
  const rank = race.rankOf(me);
  sound.fanfare(rank);
  if (rank === 1) sound.cheer();
  const key = `best-${route.key}${useCam ? '' : '-tap'}`;
  const best = Number(store.get(key, '0'));
  const isNew = !best || me.finish < best;
  if (isNew) store.set(key, String(me.finish));
  setText($('resPre'), '第'); setText($('resPost'), '名');
  setText($('resRank'), String(rank));
  setText($('resLine'), route.label);
  $('resPb').classList.toggle('new', isNew);
  setText($('resPb'), !best ? '第一筆紀錄，下次就來破它' : isNew ? `破紀錄！快了 ${formatTime(best - me.finish)} 秒` : `個人最佳 ${formatTime(best)}`);
}

/** 玩家之中名次最前面的一位 */
const winner = () => race.standings().find((r) => r.isPlayer);

function showResult() {
  hold = 0; mustLower = true;
  setText($('againHint'), duo() ? '兩個人一起舉起雙手停 1 秒，也可以再比一次' : '舉起雙手停 1 秒，也可以再跑一次');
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

function tap(player, side) {
  if (screen !== 'race' || phase !== 'running' || useCam || !trackers[player]) return;
  trackers[player].tap(side, performance.now());
  const b = panes[player].taps[side];
  b.classList.add('hit'); setTimeout(() => b.classList.remove('hit'), 90);
}
const KEYS = { a: [0, 'left'], d: [0, 'right'], arrowleft: [1, 'left'], arrowright: [1, 'right'] };
addEventListener('keydown', (e) => {
  const hit = KEYS[e.key.toLowerCase()];
  if (hit && !e.repeat) tap(duo() ? hit[0] : 0, hit[1]); // 單人時兩組按鍵都能用
});
document.addEventListener('gesturestart', (e) => e.preventDefault()); // Safari 的雙指縮放
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && screen !== 'home') { keepAwake(true); if (useCam) $('video').play().catch(() => {}); }
});

// ---------- 鏡頭畫面 ----------
const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16]];
camera.onPose = (poses, t, aspect) => {
  if (!useCam) return;
  // 準備階段一律看站的位置分左右,開跑後才用上次的位置認人
  if (screen === 'setup') lastX = [null, null];
  lastPoses = duo() ? assignPoses(poses, lastX) : [poses[0] ?? null];
  trackers.forEach((tr, i) => tr.update(lastPoses[i] ?? null, t, aspect));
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
  lastPoses.forEach((lm, who) => {
    if (!lm) return;
    const ok = (i) => (lm[i].visibility ?? 1) > 0.4;
    const pt = (i) => [ox + lm[i].x * w, oy + lm[i].y * h];
    const color = css(race.players[who]?.shirt ?? 0xe0322b);
    camCtx.lineCap = 'round'; camCtx.lineWidth = 11; camCtx.strokeStyle = '#ffc72c';
    for (const [a, b] of BONES) if (ok(a) && ok(b)) { camCtx.beginPath(); camCtx.moveTo(...pt(a)); camCtx.lineTo(...pt(b)); camCtx.stroke(); }
    camCtx.fillStyle = color; camCtx.strokeStyle = '#fff'; camCtx.lineWidth = 5;
    for (const i of [15, 16]) if (ok(i)) { camCtx.beginPath(); camCtx.arc(...pt(i), 17, 0, 7); camCtx.fill(); camCtx.stroke(); }
    if (!duo()) return;
    const [nx, ny] = pt(0);
    const size = (trackers[who]?.scale ?? 0.2) * h;
    camCtx.save();
    camCtx.translate(nx, Math.max(30, ny - size * 0.75)); camCtx.scale(-1, 1); // 把字翻正
    camCtx.fillRect(-36, -26, 72, 52);
    camCtx.fillStyle = '#fff'; camCtx.font = 'italic 800 46px "Barlow Condensed", sans-serif';
    camCtx.textAlign = 'center'; camCtx.textBaseline = 'middle';
    camCtx.fillText(race.players[who].name, -2, 3);
    camCtx.restore();
  });
  camCtx.restore();
}

// ---------- HUD ----------
const css = (hex) => `#${hex.toString(16).padStart(6, '0')}`;
let panes = [];
function buildPanes() {
  panes = race.players.map((player, i) => {
    const el = $('paneTpl').content.firstElementChild.cloneNode(true);
    const q = (sel) => el.querySelector(sel);
    el.style.setProperty('--shirt', css(player.shirt));
    q('.rank').dataset.who = player.name;
    const bars = Array.from({ length: BARS }, (_, k) => Object.assign(document.createElement('i'), { className: k >= BARS - 4 ? 'hot' : '' }));
    q('.bar').append(...bars);
    const taps = {};
    el.querySelectorAll('.taps button').forEach((b) => {
      taps[b.dataset.side] = b;
      b.addEventListener('pointerdown', () => tap(i, b.dataset.side));
    });
    return { el, bars, taps, rank: q('.v-rank'), coach: q('.v-coach'), speed: q('.v-speed'), hold: 0, noHands: 0 };
  });
  $('panes').replaceChildren(...panes.map((p) => p.el));
}

let dots = [];
function buildRail() {
  dots = race.runners.map((r) => {
    const d = document.createElement('i');
    d.style.background = css(r.shirt);
    if (r.isPlayer) d.className = 'me';
    return d;
  });
  $('rail').replaceChildren(...dots);
}

const KM5 = METERS_PER_KM * 5;
function coach(pane, me, tracker, dt) {
  // 快速擺動時手偶爾會漏抓一兩格,持續一秒看不到才提醒
  pane.noHands = tracker.hands[0] || tracker.hands[1] ? 0 : pane.noHands + dt;
  pane.hold -= dt;
  if (pane.hold > 0 && me.finish === null) return;
  let msg = '';
  const v = me.speed;
  const rank = race.rankOf(me);
  if (me.finish !== null) msg = duo() ? `到了！${formatTime(me.finish)} 秒` : '';
  else if (useCam && !tracker.shoulders) msg = duo() ? `看不到 ${me.name}` : '看不到你，站回鏡頭中間';
  else if (useCam && pane.noHands > 1) msg = '往後退一點，讓手入鏡';
  else if (race.time > 1.5 && v < 1) msg = useCam ? '擺動手臂，跑起來！' : '左右輪流點！';
  else if (race.distance >= 400 && me.pos > race.distance / 2 && me.pos < race.distance / 2 + 15) msg = '跑一半了！';
  else if (route.venue === 'marathon' && me.pos > KM5 && me.pos % KM5 < 12) msg = `${Math.floor(me.pos / KM5) * 5}K 到了！`;
  else if (race.distance - me.pos < Math.min(60, Math.max(20, race.distance / 20)) && rank > 1) msg = '最後衝刺！';
  else if (v > 8.5) msg = '超快！';
  if (msg !== pane.coach.textContent) { setText(pane.coach, msg); pane.hold = 0.8; }
}

function updateHud(dt) {
  race.players.forEach((me, i) => {
    const pane = panes[i];
    setText(pane.rank, String(race.rankOf(me)));
    setText(pane.speed, String(Math.round(me.speed * 3.6)));
    const lit = Math.round((me.speed / (MAX_SPEED * 0.92)) * BARS);
    pane.bars.forEach((b, k) => b.classList.toggle('on', k < lit));
    if (phase === 'running') coach(pane, me, trackers[i], dt); else setText(pane.coach, '');
  });
  const solo = duo() ? null : race.players[0].finish;
  setText($('clock'), solo !== null ? formatTime(solo) : formatClock(race.time));
  const left = Math.max(0, (race.distance - Math.max(...race.players.map((p) => p.pos))));
  setText($('remain'), left > 0 ? route.left(left) : '到終點了！');
  race.runners.forEach((r, i) => { dots[i].style.left = `${Math.min(1, r.pos / race.distance) * 100}%`; });
}

// ---------- 舉手手勢 ----------
function raiseHold(dt) {
  if (!trackers.every((t) => t.raised)) { mustLower = false; hold = Math.max(0, hold - dt * 2.5); return false; }
  if (mustLower) return false;
  hold += dt;
  if (hold < HOLD_SECONDS) return false;
  hold = 0;
  sound.ready();
  return true;
}

// ---------- 準備畫面 ----------
const STAND = { 1: '把 iPad 立好，退後兩步站到鏡頭前', 2: '兩個人左右並排，退後三步站到鏡頭前' };
function setupPrompt() {
  const missing = trackers.findIndex((t) => !t.shoulders);
  if (!duo()) return missing < 0 ? '舉起雙手停 1 秒，準備起跑' : STAND[1];
  if (trackers.every((t) => !t.shoulders)) return STAND[2];
  return missing < 0 ? '兩個人一起舉起雙手，停 1 秒' : `還沒看到 ${race.players[missing].name}，請站到${missing ? '右' : '左'}邊`;
}
function paintChecks(ready) {
  const items = duo()
    ? race.players.map((p, i) => [`${p.name} ${i ? '右' : '左'}邊`, trackers[i].shoulders && trackers[i].hands.every(Boolean)])
    : [['肩膀', trackers[0].shoulders], ['左手', trackers[0].hands[0]], ['右手', trackers[0].hands[1]]];
  const ul = $('checks');
  if (ul.children.length !== items.length) ul.replaceChildren(...items.map(() => document.createElement('li')));
  items.forEach(([text, ok], i) => { setText(ul.children[i], text); ul.children[i].classList.toggle('ok', ready && ok); });
}

// ---------- 主迴圈 ----------
const COUNT = [['各就各位', 0], ['預備', 1.3], ['跑！', 2.5]];
let last = performance.now();

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000); // 切到背景再回來時不會一次跳很遠
  last = now;
  phaseTime += dt;
  if (!useCam) trackers.forEach((t) => t.tick(now, dt));

  if (useCam && (screen === 'setup' || screen === 'race')) drawCam();

  if (screen === 'setup' && useCam) {
    const ready = camera.running && camera.seen;
    if (camera.running) setText($('camNote'), ready ? '' : '動作辨識準備中');
    paintChecks(ready);
    if (ready) {
      setText($('promptText'), setupPrompt());
      if (raiseHold(dt)) startCountdown();
    } else if (camera.stream) setText($('promptText'), STAND[settings.players]);
    $('holdFill').style.transform = `scaleX(${Math.min(1, hold / HOLD_SECONDS)})`;
  }

  if (screen === 'race') {
    if (phase === 'countdown') {
      const next = COUNT.findLastIndex(([, at]) => phaseTime >= at);
      if (next !== countStep) {
        countStep = next;
        call(COUNT[next][0]);
        if (next < 2) { sound.beep(); } else {
          sound.go();
          phase = 'running'; phaseTime = 0;
          trackers.forEach((t) => t.resetSwings());
          world.mode = 'race';
        }
      }
    } else {
      if (phase === 'running' && phaseTime > 0.8) call('');
      race.update(dt, phase === 'running' ? trackers.map((t) => speedFromPower(t.power, settings.sense)) : []);
      if (phase === 'running') world.excite = 0.3 + 0.7 * Math.min(1, winner().pos / race.distance);
      if (phase === 'running' && race.done) { finish(); call('到了！'); }
      if (phase === 'finished' && phaseTime > 1.8) { call(''); showResult(); }
    }
    updateHud(dt);
  }

  if (screen === 'result') {
    race.update(dt, []);
    if (useCam && phaseTime > 3 && raiseHold(dt)) startCountdown();
    $('againFill').style.transform = `scaleX(${Math.min(1, hold / HOLD_SECONDS)})`;
  }

  const cheering = screen === 'result' ? race.players.filter((p) => (duo() ? p === winner() : race.rankOf(p) <= 3)) : [];
  const live = race.runners.map((r) => {
    if (!r.isPlayer || screen === 'home' || cheering.includes(r)) return null;
    const t = trackers[race.players.indexOf(r)];
    return t?.tracked && (useCam || phase !== 'countdown') ? t : null;
  });
  const split = duo() && screen === 'race';
  world.update(dt, {
    racers: race.runners,
    live,
    focus: split ? race.players : [duo() && screen !== 'result' ? race.runners[2] : winner()],
    moodOf: (r) => {
      if (screen === 'home') return 'warmup';
      if (cheering.includes(r)) return 'cheer';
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
  addEventListener('resize', () => world.resize());
  goHome();
  requestAnimationFrame((t) => { last = t; frame(t); });
  preload().catch(() => {}); // 先在背景下載，按下開始時就不用等
}
boot();

// 自動測試用
window.__game = { get state() { return { screen, phase, race, trackers, engine: camera.engine?.kind, fps: camera.fps }; } };
