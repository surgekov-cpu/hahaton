@echo off
setlocal
cd /d "%~dp0"
if exist "%~dp0runtime\node.exe" set "PATH=%~dp0runtime;%PATH%"
where node >nul 2>nul || (echo Extract Node.js 24 Windows ZIP into runtime or add Node to user PATH. & pause & exit /b 1)
node -e "if (!(Number(process.versions.node.split('.')[0]) >= 24)) process.exit(1)"
if errorlevel 1 (echo Node.js 24 or newer is required. & pause & exit /b 1)
if not exist node_modules\read-excel-file (
  where npm >nul 2>nul || (echo Dependencies missing. Use the complete release or extract the full Node ZIP. & pause & exit /b 1)
  call npm ci --no-fund --no-audit
  if errorlevel 1 (pause & exit /b 1)
)
if not defined PORT set "PORT=3000"
echo Open http://127.0.0.1:%PORT% in your browser
node server.js
pause
