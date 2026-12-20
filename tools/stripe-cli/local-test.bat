@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ============================================
echo  Stripe local Test mode - Webhook forwarder
echo ============================================
echo.
echo Step 1: Login (only needed once; opens your browser)
echo   stripe.exe login
echo.
echo Step 2: Forward webhooks to local backend
echo   stripe.exe listen --forward-to localhost:3000/api/stripe/webhook --events checkout.session.completed,checkout.session.async_payment_succeeded,checkout.session.async_payment_failed,checkout.session.expired,charge.refunded
echo.
echo Copy the "whsec_..." secret printed by Step 2 into server/.env
echo as STRIPE_WEBHOOK_SECRET, then restart the backend.
echo.
echo Press any key to run Step 1 (login)...
pause >nul
stripe.exe login
echo.
echo Login done. Press any key to run Step 2 (listen)...
pause >nul
stripe.exe listen --forward-to localhost:3000/api/stripe/webhook --events checkout.session.completed,checkout.session.async_payment_succeeded,checkout.session.async_payment_failed,checkout.session.expired,charge.refunded
pause
