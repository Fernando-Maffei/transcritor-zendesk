@echo off
rem Compila o ConectorAnyDesk.exe com o compilador C# que já vem no Windows (.NET Framework 4.x).
rem Não precisa instalar nada. Rode esta janela dentro da pasta conector-anydesk.
cd /d "%~dp0"
"%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:exe /r:System.Management.dll /r:System.Windows.Forms.dll ConectorAnyDesk.cs
if errorlevel 1 (echo. & echo Falhou a compilacao. & pause & exit /b 1)
echo ConectorAnyDesk.exe gerado.
