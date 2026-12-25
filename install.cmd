@echo off
setlocal
chcp 65001 >nul
powershell.exe -NoLogo -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0scripts\windows.ps1"
set "result=%ERRORLEVEL%"
if not "%result%"=="0" echo Setup stopped. See the message above.
pause
exit /b %result%
