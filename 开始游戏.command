#!/bin/bash
# 双击这个文件就能开始游戏（macOS）：启动本地服务器并打开浏览器。
cd "$(dirname "$0")" || exit 1

URL="http://localhost:8765"

if ! command -v node >/dev/null 2>&1; then
  echo
  echo "  没有找到 Node.js。"
  echo "  请先安装 Node.js（https://nodejs.org），"
  echo "  或者在本文件夹运行: python3 -m http.server 8765"
  echo
  read -r -p "  按回车键关闭…" _
  exit 1
fi

echo
echo "  纸上战争 3D"
echo "  浏览器马上会自动打开 $URL"
echo "  玩完后在这个窗口按 Ctrl+C 停止服务器。"
echo

node server.mjs --open
