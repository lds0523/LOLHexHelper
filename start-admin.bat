@echo off
:: Auto-elevate to Administrator using pure ASCII path
net session >nul 2>&1
if %errorlevel% neq 0 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
cd /d "%~dp0"
:: Stop any previous non-admin LOLHelper electron instance
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"name='electron.exe'\" | Where-Object { $_.ExecutablePath -like '*LOLHelper*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
