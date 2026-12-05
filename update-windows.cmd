@echo off
setlocal
rem Dental Hub: update to the version in this folder (backs up first, goes back if the new version does not start)
rem Double click this file. It asks for administrator rights, then runs scripts\install-windows.ps1.
rem Options (for IT): see the param block at the top of scripts\install-windows.ps1, for example:  update-windows.cmd -Unattended
fltmc >nul 2>&1
if errorlevel 1 (
  echo Asking for administrator rights. Answer Yes in the window that opens.
  if "%~1"=="" (
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  ) else (
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -ArgumentList '%*' -Verb RunAs"
  )
  exit /b
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\install-windows.ps1" -Action update %*
exit /b %ERRORLEVEL%
