@echo off
chcp 65001 >nul
title NEON//DIVE — LAN Server
cd /d "%~dp0"
echo.
echo   NEON//DIVE  局域网联机服务端
echo   ----------------------------------------
node server.mjs
pause
