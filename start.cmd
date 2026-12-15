@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Install Node.js 24 LTS first. & pause & exit /b 1)
if not exist node_modules\read-excel-file (
  call npm ci --no-fund --no-audit
  if errorlevel 1 (pause & exit /b 1)
)
echo Open http://127.0.0.1:3000 in your browser
node server.js
pause
