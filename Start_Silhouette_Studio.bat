@echo off
chcp 65001 >nul
title Silhouette Studio - Pattern Maker (localhost:5173)
cd /d "%~dp0"

echo ========================================================
echo   Silhouette Studio — Генератор швейных лекал A4 (1:1)
echo ========================================================
echo.

:: Проверяем, установлен ли Node.js
where node >nul 2>nul
if errorlevel 1 (
    echo [ОШИБКА] Не найден Node.js. Установите Node.js с https://nodejs.org/
    pause
    exit /b 1
)

:: Если сервер уже запущен на порту 5173 (например, из IDE или второго окна) — просто открываем браузер
netstat -ano | findstr ":5173 " | findstr "LISTENING" >nul 2>nul
if not errorlevel 1 (
    echo Сервер уже работает на http://localhost:5173/
    echo Открываю приложение в браузере...
    start "" "http://localhost:5173/"
    timeout /t 2 >nul
    exit /b 0
)

:: Устанавливаем зависимости при первом запуске на новом ПК
if not exist "node_modules\" (
    echo Первый запуск: установка пакетов npm...
    call npm install
    if errorlevel 1 (
        echo [ОШИБКА] Не удалось установить пакеты npm.
        pause
        exit /b 1
    )
)

echo Запуск локального сервера на http://localhost:5173/ ...
echo Не закрывайте это окно во время работы с лекалами (можно свернуть).
echo Для остановки сервера просто закройте это окно или нажмите Ctrl+C.
echo.

call npx vite --port 5173 --strictPort --open

if errorlevel 1 (
    echo.
    echo [ОШИБКА] Сервер завершился с ошибкой.
    pause
)
