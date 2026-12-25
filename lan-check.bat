@echo off
chcp 65001 >nul
echo ==========================================================
echo  ClassFlow 局域网连通性自检（教师端电脑运行）
echo ==========================================================
echo.
echo [1] 本机 IPv4 地址（学生端应访问下面的局域网 IP）：
ipconfig | findstr /C:"IPv4"
echo.
echo [2] 8080 端口监听状态：
netstat -ano | findstr ":8080" | findstr "LISTENING"
if errorlevel 1 echo [警告] 8080 未监听 —— 请先双击 start.bat 启动教师端
echo.
echo [3] 本机健康检查（应返回 ok:true）：
curl -s http://127.0.0.1:8080/api/health
echo.
echo.
echo ==========================================================
echo 判定标准：
echo   1) [1] 有 192.168.x.x / 10.x.x.x / 172.16-31.x.x
echo   2) [2] 有 LISTENING
echo   3) [3] 返回 ok:true
echo   三条全满足 = 程序正常；把 http://<局域网IP>:8080 发给学生设备
echo   学生设备必须与教师端连同一个 Wi-Fi（非访客网、未开 AP 隔离）
echo.
echo 若学生设备仍打不开，用管理员身份打开 PowerShell 放行防火墙：
echo   New-NetFirewallRule -DisplayName "ClassFlow 8080" -Direction Inbound -LocalPort 8080 -Protocol TCP -Action Allow
echo ==========================================================
pause
