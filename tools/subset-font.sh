#!/bin/sh
# 把思源黑體 Black 縮成只含遊戲用到的字。改了介面文字後要重跑。
# 用法:tools/subset-font.sh NotoSansTC_900Black.ttf   (需要 pip install fonttools brotli)
set -e
cd "$(dirname "$0")/.."
cat index.html js/main.js js/world.js js/road.js js/race.js > /tmp/game-chars.txt
pyftsubset "$1" --text-file=/tmp/game-chars.txt --flavor=woff2 --layout-features='kern' --output-file=assets/fonts/noto-tc-game.woff2
rm /tmp/game-chars.txt
ls -l assets/fonts/noto-tc-game.woff2
