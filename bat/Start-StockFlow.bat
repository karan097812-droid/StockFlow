@echo off
setlocal

cd /d "%~dp0.."

where node >nul 2>&1
if errorlevel 1 (
    echo Node.js is not installed or is not available in PATH.
    pause
    exit /b 1
)

where npm >nul 2>&1
if errorlevel 1 (
    echo npm is not available in PATH.
    pause
    exit /b 1
)

echo Starting StockFlow...
echo Frontend: http://127.0.0.1:3000
echo Backend:  http://127.0.0.1:8000
echo.

start "StockFlow" cmd /k "npm run dev"
timeout /t 8 /nobreak >nul
start "" "http://127.0.0.1:3000"
