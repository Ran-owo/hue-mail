#!/usr/bin/env bash
# Build with Android 35 platform + build tools, JDK 17 or 21, Info-ZIP.
set -euo pipefail
cd "$(dirname "$0")"
sdk="${ANDROID_HOME:?Please set ANDROID_HOME to your Android SDK directory}"
tools="${BUILD_TOOLS:-$sdk/build-tools/35.0.0}"
jar="${ANDROID_JAR:-$sdk/platforms/android-35/android.jar}"
src=app/src/main
out="$PWD/out"
mkdir -p "$out"
tmp=$(mktemp -d "$out/compile-XXXXXXXX")
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp"/{gen,classes,dex}
"$tools/aapt2" compile --dir "$src/res" -o "$tmp/res.zip"
"$tools/aapt2" link --manifest "$src/AndroidManifest.xml" -I "$jar" --java "$tmp/gen" -o "$tmp/base.apk" "$tmp/res.zip"
mapfile -t sources < <(find "$src/java" "$tmp/gen" -name '*.java' | sort)
java -m jdk.compiler/com.sun.tools.javac.Main -encoding UTF-8 -g:none -source 8 -target 8 -Xlint:-options -bootclasspath "$jar" -cp "$tools/core-lambda-stubs.jar:libs/android-mail.jar:libs/android-activation.jar" -d "$tmp/classes" "${sources[@]}"
mapfile -t classes < <(find "$tmp/classes" -name '*.class' | sort)
"$tools/d8" --min-api 26 --release --lib "$jar" --output "$tmp/dex" "${classes[@]}" libs/*.jar
mkdir -p "$tmp/meta"
unzip -qo libs/android-mail.jar 'META-INF/mailcap' 'META-INF/javamail.*' 'META-INF/services/*' -d "$tmp/meta"
unzip -qo libs/android-activation.jar 'META-INF/*.default' -d "$tmp/meta"
for lib in android-activation android-mail; do
    for f in LICENSE NOTICE; do
        unzip -p "libs/$lib.jar" "META-INF/$f.md" > "$tmp/meta/META-INF/$lib-$f.md"
    done
done
(cd "$tmp/meta"; zip -qr "$tmp/base.apk" META-INF)
(cd "$tmp/dex"; zip -q "$tmp/base.apk" classes*.dex)
"$tools/zipalign" -f 4 "$tmp/base.apk" "$tmp/aligned.apk"
if [ -z "${SIGN_STORE:-}" ]; then
    echo "No signing key supplied. Generating a one-time test key."
    export KEY_PASS="$(openssl rand -hex 24)"
    SIGN_STORE="$tmp/test.p12"
    keytool -genkeypair -keystore "$SIGN_STORE" -alias mail -keyalg RSA -keysize 3072 -validity 10000 -storetype PKCS12 -storepass:env KEY_PASS -dname "CN=Personal test build" >/dev/null
fi
: "${KEY_PASS:?Set KEY_PASS for your signing key}"
"$tools/apksigner" sign --ks "$SIGN_STORE" --ks-key-alias mail --ks-pass env:KEY_PASS --v4-signing-enabled false --out "$out/hmail-2.3.1.apk" "$tmp/aligned.apk"
"$tools/zipalign" -c 4 "$out/hmail-2.3.1.apk"
"$tools/apksigner" verify --print-certs --verbose "$out/hmail-2.3.1.apk"
