#!/usr/bin/env bash
# Smoke-test built mobile shells on iOS Simulator and Android Emulator.
# Usage: tools/mobile_smoke.sh [both|ios|android]

set -euo pipefail

PLATFORM="${1:-${PLATFORM:-both}}"
BUNDLE_ID="ca.pwcoffice.dailyoffice"
TMP_DIR="$(mktemp -d /tmp/pwc-mobile-smoke.XXXXXX)"
IOS_BOOTED_UDID=""
ANDROID_EMULATOR_PID=""
ANDROID_SERIAL=""

cleanup() {
  local rc=$?
  if [ -n "$ANDROID_EMULATOR_PID" ] && [ -n "$ANDROID_SERIAL" ]; then
    "${ADB_BIN:-adb}" -s "$ANDROID_SERIAL" emu kill >/dev/null 2>&1 || true
  fi
  if [ -n "$IOS_BOOTED_UDID" ]; then
    xcrun simctl shutdown "$IOS_BOOTED_UDID" >/dev/null 2>&1 || true
  fi
  rm -rf "$TMP_DIR"
  exit "$rc"
}
trap cleanup EXIT

run_ios_smoke() {
  echo "=== Mobile Smoke: iOS Simulator ==="
  local udid
  udid="$(xcrun simctl list devices booted | awk -F '[()]' '/iPhone/ {for (i=1; i<=NF; i++) if ($i ~ /^[0-9A-F]{8}-/) {print $i; exit}}')"
  if [ -z "$udid" ]; then
    udid="$(xcrun simctl list devices available | awk -F '[()]' '/iPhone 17 Pro / {for (i=1; i<=NF; i++) if ($i ~ /^[0-9A-F]{8}-/) {print $i; exit}}')"
    if [ -z "$udid" ]; then
      udid="$(xcrun simctl list devices available | awk -F '[()]' '/iPhone / {for (i=1; i<=NF; i++) if ($i ~ /^[0-9A-F]{8}-/) {print $i; exit}}')"
    fi
    if [ -z "$udid" ]; then
      echo "ERROR: No available iPhone simulator found." >&2
      exit 1
    fi
    echo "Booting iOS simulator $udid..."
    xcrun simctl boot "$udid"
    IOS_BOOTED_UDID="$udid"
    xcrun simctl bootstatus "$udid" -b
  else
    echo "Using already-booted iOS simulator $udid"
  fi

  local derived="$TMP_DIR/ios-derived"
  echo "Building Debug Simulator app..."
  xcodebuild \
    -project ios/App/App.xcodeproj \
    -scheme App \
    -configuration Debug \
    -destination "id=$udid" \
    -derivedDataPath "$derived" \
    build -quiet

  local app_path="$derived/Build/Products/Debug-iphonesimulator/App.app"
  if [ ! -d "$app_path" ]; then
    echo "ERROR: Built App.app not found at $app_path" >&2
    exit 1
  fi

  xcrun simctl terminate "$udid" "$BUNDLE_ID" >/dev/null 2>&1 || true
  xcrun simctl install "$udid" "$app_path"
  local launch_out
  launch_out="$(xcrun simctl launch "$udid" "$BUNDLE_ID")"
  echo "Launched: $launch_out"
  sleep 4

  if ! xcrun simctl spawn "$udid" launchctl list | awk -v id="$BUNDLE_ID" '$3 ~ id && $1 ~ /^[0-9]+$/ {found=1} END {exit !found}'; then
    echo "ERROR: $BUNDLE_ID process is not running after cold launch." >&2
    exit 1
  fi

  local log_out
  log_out="$(xcrun simctl spawn "$udid" log show --last 20s --style compact --predicate "process == \"App\"")"
  if echo "$log_out" | grep -qiE "fatal error|NSInternalInconsistencyException|UIScene.*nil"; then
    echo "ERROR: Fatal iOS launch log detected:" >&2
    echo "$log_out" >&2
    exit 1
  fi

  local png="$TMP_DIR/ios-smoke.png"
  xcrun simctl io "$udid" screenshot "$png"
  local size
  size="$(stat -f%z "$png")"
  if [ "$size" -lt 15000 ]; then
    echo "ERROR: iOS screenshot suspiciously small ($size bytes)." >&2
    exit 1
  fi
  echo "iOS screenshot OK ($size bytes), terminating app..."
  xcrun simctl terminate "$udid" "$BUNDLE_ID" >/dev/null 2>&1 || true
  echo "=== Mobile Smoke: iOS PASS ==="
}

resolve_android_java_home() {
  local val="${JAVA_HOME:-}"
  if [ -n "$val" ] && ! "$val/bin/java" -version >/dev/null 2>&1; then
    val=""
  fi
  if [ -z "$val" ] && ! java -version >/dev/null 2>&1; then
    for candidate in \
      /opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home \
      "/Applications/Android Studio.app/Contents/jbr/Contents/Home"; do
      if "$candidate/bin/java" -version >/dev/null 2>&1; then
        val="$candidate"
        break
      fi
    done
  fi
  if [ -n "$val" ]; then
    export JAVA_HOME="$val"
  fi
}

run_android_smoke() {
  echo "=== Mobile Smoke: Android Emulator ==="
  resolve_android_java_home

  ADB_BIN="$(command -v adb || echo "$HOME/Library/Android/sdk/platform-tools/adb")"
  local emu_bin
  emu_bin="$(command -v emulator || echo "$HOME/Library/Android/sdk/emulator/emulator")"
  if [ ! -x "$ADB_BIN" ] || [ ! -x "$emu_bin" ]; then
    echo "ERROR: Android adb/emulator tools not found." >&2
    exit 1
  fi

  echo "Building Android assembleDebug..."
  (cd android && ./gradlew assembleDebug --quiet)

  local apk="android/app/build/outputs/apk/debug/app-debug.apk"
  if [ ! -f "$apk" ]; then
    echo "ERROR: Debug APK not found at $apk" >&2
    exit 1
  fi

  ANDROID_SERIAL="$("$ADB_BIN" devices | awk '$2=="device" && $1~/^emulator-/{print $1; exit}')"
  if [ -z "$ANDROID_SERIAL" ]; then
    local avd
    avd="$("$emu_bin" -list-avds | head -n 1)"
    if [ -z "$avd" ]; then
      echo "ERROR: No Android AVD found." >&2
      exit 1
    fi
    echo "Booting Android AVD '$avd'..."
    "$emu_bin" -avd "$avd" -no-window -no-audio -no-boot-anim -gpu swiftshader_indirect >/dev/null 2>&1 &
    ANDROID_EMULATOR_PID=$!

    local waited=0
    while [ "$waited" -lt 90 ]; do
      ANDROID_SERIAL="$("$ADB_BIN" devices | awk '$2=="device" && $1~/^emulator-/{print $1; exit}')"
      if [ -n "$ANDROID_SERIAL" ] && [ "$("$ADB_BIN" -s "$ANDROID_SERIAL" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ]; then
        break
      fi
      sleep 2
      waited=$((waited + 2))
    done
    if [ -z "$ANDROID_SERIAL" ] || [ "$("$ADB_BIN" -s "$ANDROID_SERIAL" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" != "1" ]; then
      echo "ERROR: Android emulator failed to boot within 90s." >&2
      exit 1
    fi
  else
    echo "Using already-running Android emulator $ANDROID_SERIAL"
  fi

  "$ADB_BIN" -s "$ANDROID_SERIAL" uninstall "$BUNDLE_ID" >/dev/null 2>&1 || true
  "$ADB_BIN" -s "$ANDROID_SERIAL" install -r "$apk" >/dev/null
  "$ADB_BIN" -s "$ANDROID_SERIAL" logcat -c
  "$ADB_BIN" -s "$ANDROID_SERIAL" shell am start -W -n "$BUNDLE_ID/.MainActivity" >/dev/null
  sleep 4

  if ! "$ADB_BIN" -s "$ANDROID_SERIAL" shell pidof "$BUNDLE_ID" >/dev/null 2>&1; then
    echo "ERROR: $BUNDLE_ID not running on Android after launch." >&2
    exit 1
  fi

  local png="$TMP_DIR/android-smoke.png"
  "$ADB_BIN" -s "$ANDROID_SERIAL" exec-out screencap -p > "$png"
  local size
  size="$(stat -f%z "$png")"
  if [ "$size" -lt 15000 ]; then
    echo "ERROR: Android screenshot suspiciously small ($size bytes)." >&2
    exit 1
  fi

  echo "Testing Android system back key..."
  "$ADB_BIN" -s "$ANDROID_SERIAL" shell input keyevent 4
  sleep 1

  if "$ADB_BIN" -s "$ANDROID_SERIAL" logcat -d | grep -A 3 "FATAL EXCEPTION" | grep -q "$BUNDLE_ID"; then
    echo "ERROR: FATAL EXCEPTION detected in Android logcat for $BUNDLE_ID" >&2
    exit 1
  fi

  "$ADB_BIN" -s "$ANDROID_SERIAL" shell am force-stop "$BUNDLE_ID" >/dev/null 2>&1 || true
  echo "Android screenshot OK ($size bytes), clean back-key exit."
  echo "=== Mobile Smoke: Android PASS ==="
}

case "$PLATFORM" in
  ios)
    run_ios_smoke
    ;;
  android)
    run_android_smoke
    ;;
  both)
    run_ios_smoke
    run_android_smoke
    ;;
  *)
    echo "Usage: $0 [both|ios|android]" >&2
    exit 2
    ;;
esac
