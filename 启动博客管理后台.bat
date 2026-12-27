@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo  正在启动 Sakura Admin 春日手帖管理后台...
echo  请保持此窗口开启，浏览器访问 http://localhost:4322
echo.
call npm.cmd run admin
pause
