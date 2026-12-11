@echo off
rem APEX Blackwell Engineering Suite - read-only hardware diagnostic.
rem Right-click this file and choose "Run as administrator" for the full report
rem (Lenovo firmware WMI, Secure Boot and test-signing state need admin rights).
rem It changes nothing on the system. The result is a .zip on your Desktop.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Collect-LOQDiagnostics.ps1" %*
echo.
pause
