@echo off
rem 双击这个文件就能开始游戏（Windows）：启动本地服务器并打开浏览器。
cd /d "%~dp0"
node server.mjs --open
if errorlevel 1 (
  echo.
  echo   没有找到 Node.js。请先安装 https://nodejs.org
  echo   或在本文件夹运行: python -m http.server 8765
  pause
)
