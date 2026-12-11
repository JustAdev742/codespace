@echo off
rem APEX Blackwell Engineering Suite - installer for the current Windows user.
rem Double-click it. No administrator rights are needed and it changes no GPU, CPU,
rem Windows or firmware setting. See Install-APEX.ps1 for exactly what it does.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Install-APEX.ps1" %*
echo.
pause
