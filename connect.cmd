@echo off
setlocal
chcp 65001 >nul
powershell.exe -NoLogo -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0scripts\windows.ps1" -Connect
set "result=%ERRORLEVEL%"
if not "%result%"=="0" echo Connection stopped. See the message above.
pause
exit /b %result%
