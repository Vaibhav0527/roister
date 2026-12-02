@echo off
setlocal
cd /d "%~dp0"
if not exist ".env" copy /y ".env.example" ".env" >nul
if exist ".work\python\pypdf" set "PYTHONPATH=%CD%\.work\python;%PYTHONPATH%"
if not exist "node_modules\react\package.json" (
  call npm install
  if errorlevel 1 goto failed
)
if defined DATABASE_URL goto checkpg
findstr /R "^DATABASE_URL=." ".env" >nul || goto build
:checkpg
if not exist "node_modules\pg\package.json" (
  call npm install
  if errorlevel 1 goto failed
)
:build
call npm run build
if errorlevel 1 goto failed
if /I "%~1"=="test" (
  call npm test
  if errorlevel 1 goto failed
  exit /b 0
)
echo Open http://localhost:3000 or the port configured in .env
call npm start
if not errorlevel 1 exit /b 0
:failed
echo Check the error above.
pause
exit /b 1
