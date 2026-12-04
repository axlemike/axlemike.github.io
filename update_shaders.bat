@echo off
REM Updates the Shadertoys page from a Shadertoy export.
REM 1. On shadertoy.com, export your public shaders.
REM 2. Put the .json file in shadertoys\import\
REM 3. Run this file. Add --all to re-render every preview.
REM Needs Node 22+ and Chrome or Edge.

where node >nul 2>nul
if not %ERRORLEVEL%==0 (
    echo Node.js not found. Install it from https://nodejs.org and try again.
    pause
    exit /b 1
)

node "%~dp0tools\update_shaders.mjs" %*
if %ERRORLEVEL%==0 (
    echo.
    echo Done. Run serve.bat to check the page, then commit.
) else (
    echo.
    echo Finished with errors, see above.
)
pause
