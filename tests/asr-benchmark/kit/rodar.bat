@echo off
rem Roda a bancada (rodar.ps1) sem precisar mudar a politica de scripts do PowerShell.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0rodar.ps1"
