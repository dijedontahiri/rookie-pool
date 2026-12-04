#!/bin/bash
set -euo pipefail
src="$(cd "$(dirname "$0")" && pwd)"
out="${1:?Supply an empty, disposable output directory}"
sdk="${ANDROID_SDK_ROOT:?Set the path to the existing Android SDK}"
platform="$sdk/platforms/android-35/android.jar"
build="$sdk/build-tools/${ROOKIE_ANDROID_BUILD_TOOLS:-36.1.0}"
mkdir -p "$out/classes" "$out/dex"
"$build/aapt2" link -I "$platform" --manifest "$src/AndroidManifest.xml" -o "$out/unsigned.apk"
javac -source 8 -target 8 -bootclasspath "$platform" -d "$out/classes" "$src/ControllerBrowser.java"
"$build/d8" --release --min-api 26 --lib "$platform" --output "$out/dex" "$out/classes/org/rookie/qa/controller/ControllerBrowser.class"
jar uf "$out/unsigned.apk" -C "$out/dex" classes.dex
"$build/zipalign" -f 4 "$out/unsigned.apk" "$out/aligned.apk"
keytool -genkeypair -alias qa -keyalg RSA -keysize 2048 -validity 7 -keystore "$out/test-only.jks" \
  -storepass rookieDeviceQA -keypass rookieDeviceQA -dname 'CN=ROOKIE local emulator QA' -noprompt
"$build/apksigner" sign --ks "$out/test-only.jks" --ks-pass pass:rookieDeviceQA --out "$out/controller.apk" "$out/aligned.apk"
"$build/apksigner" verify "$out/controller.apk"
