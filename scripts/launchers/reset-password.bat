@echo off
REM PlayPlay — admin password reset launcher (Windows)
setlocal
cd /d "%~dp0..\.."
node scripts\reset-password.mjs %*
pause
