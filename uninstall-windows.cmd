@echo off
setlocal
rem Dental Hub: remove the program (the data folder is kept unless you type DELETE)
rem Double click this file. It asks for administrator rights, then runs scripts\install-windows.ps1.
rem Options (for IT): see the param block at the top of scripts\install-windows.ps1, for example:  uninstall-windows.cmd -Unattended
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
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\install-windows.ps1" -Action uninstall %*
exit /b %ERRORLEVEL%
