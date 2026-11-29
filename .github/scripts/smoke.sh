#!/usr/bin/env bash
# Pasang APK, buka layar utama, tunggu, lalu cek apakah aplikasi masih hidup.
set -u
APK=android/app/build/outputs/apk/release/app-release.apk
PKG=com.mnwspro.manual
adb install -r "$APK"
adb logcat -c
adb shell am start -W -n "$PKG/.MainActivity"
sleep 15
adb shell screencap -p /sdcard/smoke.png && adb pull /sdcard/smoke.png smoke.png || true
echo "===== CRASH BUFFER ====="
adb logcat -d -b crash
echo "===== RUNTIME ====="
adb logcat -d | grep -E "AndroidRuntime|FATAL EXCEPTION|$PKG" | tail -150
if adb shell pidof "$PKG" >/dev/null; then
  echo "SMOKE OK: aplikasi berjalan"
else
  echo "SMOKE GAGAL: aplikasi tidak berjalan (crash)"
  exit 1
fi
