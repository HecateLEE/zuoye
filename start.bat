@echo off
chcp 65001 >nul
cd /d "%~dp0"
if "%CF_PORT%"=="" set CF_PORT=8080
echo 启动 ClassFlow 教师端局域网服务器（端口 %CF_PORT%）...
node server\server.js --port %CF_PORT% %*
pause
