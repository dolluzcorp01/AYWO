@echo off
rem Opens AYWO in the Android emulator on this computer: a phone in a window, clicked with the mouse. No cable needed.
rem AYWO's server must already be running on this computer. The first start takes a few minutes on a small laptop.
set SDK=%LOCALAPPDATA%\Android\Sdk
set ADB=%SDK%\platform-tools\adb.exe
set APK=%~dp0..\apps\app\android\app\build\outputs\apk\aywo-laptop.apk

"%ADB%" -e get-state >nul 2>&1
if errorlevel 1 (
  echo Starting the phone window. This can take a few minutes...
  rem The emulator prints a long running log in its own window. It starts minimised: nothing in it needs reading.
  start "AYWO phone log" /min "%SDK%\emulator\emulator.exe" -avd Medium_Phone_API_36.1 -memory 2048 -no-boot-anim
)

:wait
timeout /t 6 >nul
rem A freshly started emulator sometimes shows as "unauthorized" until the connection is started again.
"%ADB%" devices | findstr /c:"unauthorized" >nul && "%ADB%" kill-server >nul 2>&1
"%ADB%" -e shell getprop sys.boot_completed 2>nul | findstr /c:"1" >nul
if errorlevel 1 goto wait

"%ADB%" -e shell pm path in.aywo.app >nul 2>&1
if errorlevel 1 (
  if not exist "%APK%" (
    echo The AYWO app file for the emulator is missing. Ask Claude to build "aywo-laptop.apk" again.
    pause
    exit /b 1
  )
  echo Putting AYWO on the phone window...
  "%ADB%" -e install "%APK%" >nul
)

rem The app reaches the AYWO server (3000) and the picture storage (9000) on this computer.
"%ADB%" -e reverse tcp:3000 tcp:3000 >nul
"%ADB%" -e reverse tcp:9000 tcp:9000 >nul
"%ADB%" -e shell monkey -p in.aywo.app -c android.intent.category.LAUNCHER 1 >nul 2>&1

echo AYWO is opening in the phone window.
timeout /t 4 >nul
