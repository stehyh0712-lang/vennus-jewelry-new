@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ============================================
echo  STEP 2: Forward Stripe webhooks to local API
echo ============================================
echo.
echo This script reads STRIPE_SECRET_KEY from
echo server\.env and starts a TEST-mode listener.
echo.
echo Keep this window OPEN while testing.
echo Copy the "whsec_..." secret it prints into
echo server\.env as STRIPE_WEBHOOK_SECRET.
echo.

setlocal EnableDelayedExpansion
set "ENVFILE=..\..\server\.env"
if not exist "%ENVFILE%" (
  echo ERROR: cannot find %ENVFILE%
  pause
  exit /b 1
)

set "SK="
for /f "usebackq tokens=1,* delims==" %%A in ("%ENVFILE%") do (
  if "%%A"=="STRIPE_SECRET_KEY" set "SK=%%B"
)
set "SK=%SK:"=%"

if not defined SK (
  echo ERROR: STRIPE_SECRET_KEY is empty in %ENVFILE%
  echo Fill in your sk_test_ key first, then run this script.
  pause
  exit /b 1
)

echo Using test key from .env: %SK:~0,10%...%SK:~-4%
echo Press any key to start listening...
pause
echo.
stripe.exe listen --api-key %SK% --forward-to localhost:3000/api/stripe/webhook --events checkout.session.completed,checkout.session.async_payment_succeeded,checkout.session.async_payment_failed,checkout.session.expired,charge.refunded
pause
