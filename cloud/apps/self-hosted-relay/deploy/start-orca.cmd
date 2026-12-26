@echo off
setlocal
powershell.exe -NoLogo -NoProfile -File "%~dp0deploy\start-orca.ps1"
if errorlevel 1 pause
