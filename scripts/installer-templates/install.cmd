@echo off
setlocal EnableExtensions
rem TUTREX per-user installer for Windows. No administrator rights required.
rem PATH is modified only if you explicitly answer yes at the prompt below.
set "SCRIPT_DIR=%~dp0"
if exist "%SCRIPT_DIR%runtime\node.exe" goto :runtime_ok
echo ERROR: bundled runtime not found next to this installer. Extract the full release archive first.
exit /b 1
:runtime_ok
if exist "%SCRIPT_DIR%app\dist\cli.js" goto :app_ok
echo ERROR: TUTREX application files not found next to this installer. Extract the full release archive first.
exit /b 1
:app_ok
if defined TUTREX_INSTALL_ROOT goto :root_from_env
if defined TUTREX_HOME goto :root_from_home
set "INSTALL_ROOT=%LOCALAPPDATA%\TUTREX\install"
goto :root_done
:root_from_env
set "INSTALL_ROOT=%TUTREX_INSTALL_ROOT%"
goto :root_done
:root_from_home
set "INSTALL_ROOT=%TUTREX_HOME%\install"
:root_done
echo TUTREX will be installed per-user at:
echo   %INSTALL_ROOT%
echo No administrator privileges are required. Your projects and global Skills library are not touched.
set /p INSTALL_CHOICE=Install now? [y/N]:
if /i "%INSTALL_CHOICE%"=="y" goto :install_yes
echo Installation cancelled. Nothing was changed.
exit /b 0
:install_yes
set /p PATH_CHOICE=Add the TUTREX bin folder to your USER PATH so tutrex works in new terminals? [y/N]:
set "EXTRA_ARGS="
if /i not "%PATH_CHOICE%"=="y" goto :do_install
set "EXTRA_ARGS=--modify-path --approve"
:do_install
"%SCRIPT_DIR%runtime\node.exe" "%SCRIPT_DIR%app\dist\cli.js" self-install --source "%SCRIPT_DIR%." %EXTRA_ARGS%
if errorlevel 1 goto :install_failed
echo.
echo Verifying installation...
call "%INSTALL_ROOT%\bin\tutrex.cmd" --version
if errorlevel 1 goto :verify_failed
echo.
echo TUTREX installed successfully.
echo Next steps:
echo   tutrex doctor
echo   tutrex init my-first-project
echo   cd my-first-project
echo   opencode
exit /b 0
:install_failed
echo Installation FAILED. Your previous installation, if any, was preserved.
exit /b 1
:verify_failed
echo Verification failed. Previous version preserved - see docs/INSTALLATION.md troubleshooting.
exit /b 1
