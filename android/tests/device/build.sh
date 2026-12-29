#!/usr/bin/env bash
# Build with Android 35 platform + build tools, JDK 17 or 21, Info-ZIP.
set -euo pipefail
cd "$(dirname "$0")/../.."
sdk="${ANDROID_HOME:?Please set ANDROID_HOME to your Android SDK directory}"
tools="${BUILD_TOOLS:-$sdk/build-tools/35.0.0}"
jar="${ANDROID_JAR:-$sdk/platforms/android-35/android.jar}"
src=app/src/main
out="$PWD/out"
mkdir -p "$out"
tmp=$(mktemp -d "$out/checks-XXXXXXXX")
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp"/{gen,classes,dex}
"$tools/aapt2" compile --dir "$src/res" -o "$tmp/res.zip"
"$tools/aapt2" link --manifest "$src/AndroidManifest.xml" -I "$jar" --java "$tmp/gen" -o "$tmp/base.apk" "$tmp/res.zip"
mapfile -t sources < <(find "$src/java" "$tmp/gen" -name '*.java' | sort)
java -m jdk.compiler/com.sun.tools.javac.Main -encoding UTF-8 -g:none -source 8 -target 8 -Xlint:-options -bootclasspath "$jar" -cp "$tools/core-lambda-stubs.jar:libs/android-mail.jar:libs/android-activation.jar" -d "$tmp/classes" "${sources[@]}" tests/device/DeviceChecks.java
"$tools/aapt2" link --manifest tests/device/AndroidManifest.xml -I "$jar" -o "$tmp/checks.apk"
mv "$tmp/classes/io/localmail/huemail/DeviceChecks.class" "$tmp/"
"$tools/d8" --min-api 26 --lib "$jar" --classpath "$tmp/classes" --output "$tmp/dex" "$tmp/DeviceChecks.class"
(cd "$tmp/dex"; zip -q "$tmp/checks.apk" classes.dex)
"$tools/zipalign" -f 4 "$tmp/checks.apk" "$tmp/aligned.apk"
"$tools/apksigner" sign --ks "$SIGN_STORE" --ks-key-alias mail --ks-pass env:KEY_PASS --v4-signing-enabled false --out out/hmail-checks.apk "$tmp/aligned.apk"
