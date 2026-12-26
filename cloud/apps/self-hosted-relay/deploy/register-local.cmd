@echo off
setlocal
powershell.exe -NoLogo -NoProfile -File "%~dp0deploy\register-local.ps1"
pause
