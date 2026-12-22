// 比賽規則:五個跑道、對手配速、名次與成績。純計算、不碰 DOM。

export const LANES = 5;

const RIVAL = {
  blue: { name: '阿豪', bib: '07', shirt: 0x2f6fde, hair: 0x1c1a1a, skin: 0xe9b48c },
  yellow: { name: '小魚', bib: '23', shirt: 0xf2b41b, hair: 0x4a2c1a, skin: 0xf4cba6 },
  green: { name: '石頭', bib: '15', shirt: 0x1f9d6b, hair: 0x2a211d, skin: 0xc98d63 },
  purple: { name: '妮妮', bib: '38', shirt: 0x9a4fd0, hair: 0x5b3420, skin: 0xf6d0ae },
};
const ME = { bib: '01', shirt: 0xe0322b, hair: 0x201713, skin: 0xf0bf96, isPlayer: true };

/** 五個跑道的選手。單人時玩家在中間,雙人時在第 2、4 道 */
export function lineup(players = 1) {
  const list = players === 2
    ? [RIVAL.yellow, { ...ME, name: '1P' }, RIVAL.purple, { ...ME, name: '2P', bib: '02', shirt: 0x2f6fde, hair: 0x4a2c1a }, RIVAL.green]
    : [RIVAL.blue, RIVAL.yellow, { ...ME, name: '你' }, RIVAL.green, RIVAL.purple];
  return list.map((who, lane) => ({ isPlayer: false, ...who, lane }));
}

/** 距離越長越難一直衝,對手也跟著放慢(400 公尺以內不變) */
export const stamina = (distance) => (distance >= 2000 ? 0.7 : distance >= 1500 ? 0.78 : distance >= 800 ? 0.88 : 1);
/** 雙人時,第一人衝線後最多再等幾秒 */
const waitFor = (distance) => Math.min(60, Math.max(15, distance / 40));

// 各難度對手的平均速度(公尺/秒),會打散到不同跑道
export const LEVELS = {
  easy: [2.4, 3.0, 3.6, 4.2],
  normal: [4.0, 4.7, 5.4, 6.2],
  hard: [5.8, 6.7, 7.6, 8.6],
};

const smooth = (dt, tau) => 1 - Math.exp(-dt / tau);

function shuffle(list, rand) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export class Race {
  constructor({ distance = 100, level = 'normal', players = 1, rand = Math.random } = {}) {
    this.distance = distance;
    this.time = 0;
    const paces = shuffle(LEVELS[level], rand);
    this.runners = lineup(players).map((who) => ({
      ...who,
      topSpeed: 0,
      pos: 0,
      speed: 0,
      finish: null,
      pace: who.isPlayer ? 0 : paces.pop() * stamina(distance) * (0.97 + rand() * 0.06),
      wobble: rand() * 6.28,
      react: 0.1 + rand() * 0.25,
    }));
    this.players = this.runners.filter((r) => r.isPlayer);
  }

  /** 玩家都衝線了,或雙人時落後的一方等太久 */
  get done() {
    const times = this.players.map((p) => p.finish).filter((t) => t !== null);
    return times.length === this.players.length || (times.length > 0 && this.time - Math.min(...times) > waitFor(this.distance));
  }

  /** @param {number[]} targets 每位玩家的目標速度(公尺/秒) */
  update(dt, targets) {
    const before = this.time;
    const front = Math.max(...this.players.map((p) => p.pos));
    this.time += dt;
    for (const r of this.runners) {
      let goal;
      if (r.finish !== null) goal = 0;
      else if (r.isPlayer) goal = targets[this.players.indexOf(r)] ?? 0;
      else if (this.time < r.react) goal = 0;
      else {
        // 微幅的橡皮筋:落後的對手加把勁、領先的稍微放鬆,最多 ±8%
        const gap = Math.max(-1, Math.min(1, (front - r.pos) / 15));
        goal = r.pace * (1 + 0.08 * gap + 0.05 * Math.sin(this.time * 0.9 + r.wobble));
      }
      const tau = r.finish !== null ? 0.9 : goal > r.speed ? 0.4 : 0.55;
      r.speed += (goal - r.speed) * smooth(dt, tau);
      if (r.speed < 0.05 && goal === 0) r.speed = 0;
      const from = r.pos;
      r.pos += r.speed * dt;
      if (r.finish === null && r.pos >= this.distance) {
        // 在這一格之內內插出真正的衝線時間,避免同一格衝線時名次算錯
        r.finish = before + dt * ((this.distance - from) / (r.pos - from));
      }
      if (r.finish === null) r.topSpeed = Math.max(r.topSpeed, r.speed);
    }
  }

  /** 目前名次排序(第一名在前);未完賽者以位置排序 */
  standings() {
    return [...this.runners].sort((a, b) => {
      if (a.finish !== null && b.finish !== null) return a.finish - b.finish;
      if (a.finish !== null) return -1;
      if (b.finish !== null) return 1;
      return b.pos - a.pos || a.lane - b.lane;
    });
  }

  rankOf(runner) { return this.standings().indexOf(runner) + 1; }
}

export const formatTime = (s) => {
  const total = Math.round(s * 100);
  const m = Math.floor(total / 6000);
  const rest = total - m * 6000;
  const sec = `${String(Math.floor(rest / 100)).padStart(m ? 2 : 1, '0')}.${String(rest % 100).padStart(2, '0')}`;
  return m ? `${m}:${sec}` : sec;
};

/** 比賽中的大時鐘:一分鐘內顯示到 0.1 秒,之後顯示 分:秒 */
export const formatClock = (s) => (s < 60 ? (Math.floor(s * 10) / 10).toFixed(1) : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`);

// 真的 42 公里要擺臂好幾個小時,所以馬拉松的路程縮成十分之一
const ROAD_SCALE = 10;
const MARATHONS = { 5: ['5K', 5], 10: ['10K', 10], 21: ['半馬', 21.0975], 42: ['全馬', 42.195] };

/** 依場地和距離,算出遊戲裡要跑幾公尺、怎麼稱呼、紀錄存在哪裡 */
export function course(venue, distance, km) {
  if (venue !== 'marathon') return { venue: 'track', distance, label: `${distance} 公尺`, key: String(distance), left: (m) => `還有 ${Math.ceil(m)} 公尺` };
  const [label, real] = MARATHONS[km];
  return {
    venue,
    distance: (real * 1000) / ROAD_SCALE,
    label: `馬拉松 ${label}`,
    key: `marathon-${km}`,
    left: (m) => (m * ROAD_SCALE >= 1000 ? `還有 ${((m * ROAD_SCALE) / 1000).toFixed(1)} 公里` : `還有 ${Math.ceil(m) * ROAD_SCALE} 公尺`),
  };
}
/** 遊戲裡每幾公尺是馬拉松的 1 公里 */
export const METERS_PER_KM = 1000 / ROAD_SCALE;
