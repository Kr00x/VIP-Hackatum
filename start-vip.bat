@echo off
title VIP - Virtual Interview Patient
cd /d "%~dp0"
echo.
echo  VIP - Virtual Interview Patient
echo  ===============================
where node >nul 2>nul
if errorlevel 1 (
  echo  Node.js is not installed on this PC.
  echo  Install the LTS version from https://nodejs.org , then double-click this file again.
  start "" https://nodejs.org/en/download
  pause
  exit /b 1
)
if not exist node_modules\three (
  echo  Installing dependencies...
  call npm install --no-audit --no-fund
)
if not exist .env copy .env.example .env >nul
findstr /r /c:"^OPENAI_API_KEY=sk-" .env >nul
if errorlevel 1 (
  echo.
  echo  No OpenAI key in .env yet.
  set /p VIP_KEY=  Paste the OpenAI API key here, then press Enter: 
  powershell -NoProfile -Command "$k=$env:VIP_KEY.Trim(); (Get-Content .env) -replace '^OPENAI_API_KEY=.*', ('OPENAI_API_KEY=' + $k) | Set-Content -Encoding ascii .env"
  echo  Key saved to .env
)
if not exist public\models\face_landmarker.task (
  echo  Downloading the webcam face model...
  node scripts\fetch-models.mjs
)
echo.
echo  Starting VIP on http://localhost:3000  - keep this window open, close it to stop.
start "" cmd /c "timeout /t 3 >nul & start http://localhost:3000"
node server\index.js
pause
