@echo off
chcp 65001>nul
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 goto nonode

rem 로그 폴더가 없으면 서버를 띄우는 스크립트가 로그를 못 써서 그냥 죽는다
if not exist "logs" mkdir "logs"

echo.
echo   관제소를 켜는 중입니다. 잠시 후 브라우저가 열립니다...
echo.
start "" wscript.exe "%~dp0scripts\open-console.vbs"
exit /b 0

:nonode
echo.
echo   Node.js가 없습니다.
echo   https://nodejs.org 에서 LTS 버튼을 눌러 먼저 설치해 주세요.
echo.
pause
exit /b 1
