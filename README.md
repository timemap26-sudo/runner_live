# 擺臂衝刺

用 iPad 鏡頭玩的跑步遊戲:手臂擺越快,就跑越快。

**開始玩:https://timemap26-sudo.github.io/runner_live/**(請用 Safari 開啟)

## 怎麼玩

1. 選距離(100/200/400/800/1500 公尺)和對手,按「開啟鏡頭,上跑道」,允許使用鏡頭。
2. 把 iPad 立好,退後兩步,讓肩膀和雙手都入鏡。
3. 舉起雙手停 1 秒就會開始倒數,不用走回去按螢幕。
4. 左右擺動手臂往前衝。衝線後再舉一次手就能重跑。

**雙人對決**:人數選「雙人對決」,兩個人左右並排、退後三步。畫面左邊是 1P、右邊是 2P,螢幕會左右分割,各看各的跑道。兩個人一起舉手就開始。

**戶外馬拉松**:可以選 5K、10K、半馬或全馬,沿路經過市區、河濱、稻田和海邊。路程縮成十分之一,全馬大約要擺臂 15 分鐘。

覺得太難或太容易跑快,可以在開始畫面調整「擺臂靈敏度」。沒有鏡頭時可以改成左右輪流點螢幕(或按 ← →;雙人時 1P 用 A/D、2P 用 ← →)。

鏡頭畫面只在裝置上辨識,不會錄影或上傳;網頁的 CSP 也擋掉了所有對外連線。

## 開發

純靜態網頁,不需要建置。鏡頭只能在 `https` 或 `localhost` 使用。

```bash
python3 -m http.server 8000
```

```bash
node --test
```

| 檔案 | 內容 |
| --- | --- |
| `js/swing.js` | 骨架點 → 擺臂力道 → 跑速。手感要調整改這裡的 `speedFromPower` |
| `js/race.js` | 對手配速、名次、計時 |
| `js/pose.js`、`js/pose-worker.js` | 鏡頭與 MediaPipe 骨架辨識 |
| `js/world.js`、`js/runner.js` | three.js 場景、鏡頭與跑者 |
| `js/road.js` | 馬拉松的四段戶外風景 |
| `js/scene-kit.js` | 兩種場景共用的尺寸與工具 |
| `js/main.js` | 流程與介面 |

第三方檔案都放在 `vendor/`,不依賴 CDN:MediaPipe Tasks Vision 0.10.21 與 pose_landmarker_lite(Apache-2.0)、three.js 0.188(MIT)。MediaPipe 刻意停在 0.10.21,因為 1.x 會把使用統計傳給 Google。字型是思源黑體與 Barlow Condensed(SIL OFL)。

獲勝的歡呼鼓掌剪自 KentVideoProduction 的 [Applause](https://freesound.org/people/KentVideoProduction/sounds/199277/)(CC0)。

- 改了介面文字:重跑 `tools/subset-font.sh`,否則新字會用系統字型顯示。
- 更新分享預覽圖:用 1200×630 的視窗開啟 `tools/share-image.html`,截圖存成 `assets/share.jpg`。
- 需要 three.js 的其他功能:在 `tools/three-entry.js` 加上名稱,再執行 `npx esbuild tools/three-entry.js --bundle --minify --format=esm --outfile=vendor/three.js`(需先安裝 `three`)。
