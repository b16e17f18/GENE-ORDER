@echo off
chcp 65001 >nul
setlocal
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\go-launcher.ps1" setup
set "GO_EXIT_CODE=%ERRORLEVEL%"
if not "%GO_EXIT_CODE%"=="0" pause
exit /b %GO_EXIT_CODE%
