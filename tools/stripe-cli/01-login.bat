@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ============================================
echo  STEP 1: Stripe CLI login
echo ============================================
echo.
echo A browser window will open. Sign in to your
echo Stripe account and click "Allow"/"Connect".
echo.
echo When it says "Authenticated" you are done.
echo.
pause
stripe.exe login
echo.
echo ============================================
echo  Login finished. You can close this window.
echo  Next: run 02-listen.bat
echo ============================================
pause
