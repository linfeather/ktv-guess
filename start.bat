@echo off
rem KTV guess-the-song party game: starts a small local web server and opens the game.
rem YouTube refuses to play inside a page opened by double-clicking index.html,
rem so the page has to come from http://localhost.
setlocal
cd /d "%~dp0"
set PORT=8765
set RUN=

rem Started twice? If the game is already being served, just open it again.
where powershell >nul 2>nul
if errorlevel 1 goto pick
:probe
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 -Uri 'http://127.0.0.1:%PORT%/js/core.js'; if ($r.Content -match 'KTVCore') { exit 0 } else { exit 2 } } catch { if ($_.Exception.Response) { exit 2 } else { exit 1 } }" >nul 2>nul
set RC=%errorlevel%
if "%RC%"=="0" goto already
if "%RC%"=="2" goto nextport
goto pick

:already
echo.
echo  The game is already running at http://localhost:%PORT%/ - opening it again.
echo.
if not defined KTV_NO_BROWSER start "" http://localhost:%PORT%/
ping -n 3 127.0.0.1 >nul
exit /b 0

:nextport
rem Another program answers on this port, so try the next one.
set /a PORT+=1
if %PORT% lss 8770 goto probe
echo.
echo  Ports 8765 to 8769 are all used by other programs. Close one of them and run this file again.
echo.
pause
exit /b 1

:pick
py -3 -c "import sys" >nul 2>nul
if not errorlevel 1 set RUN=py -3 -m http.server %PORT% --bind 127.0.0.1
if defined RUN goto run

python -c "import sys" >nul 2>nul
if not errorlevel 1 set RUN=python -m http.server %PORT% --bind 127.0.0.1
if defined RUN goto run

node -e "0" >nul 2>nul
if not errorlevel 1 set RUN=node serve.js %PORT%
if defined RUN goto run

echo.
echo  This needs Python or Node.js, and neither was found on this computer.
echo  Install Python from https://www.python.org/downloads/ and run this file again.
echo.
pause
exit /b 1

:run
echo.
echo  KTV game is running at http://localhost:%PORT%/
echo  Keep this window open while you play. Close it to stop.
echo.
if not defined KTV_NO_BROWSER start "" /b cmd /c "ping -n 2 127.0.0.1 >nul & start http://localhost:%PORT%/"
%RUN%
echo.
echo  The game server has stopped.
pause
