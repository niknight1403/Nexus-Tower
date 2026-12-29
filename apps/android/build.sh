#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
bt=${BUILD_TOOLS:-${ANDROID_HOME:-}/build-tools/35.0.0}
platform=${ANDROID_JAR:-${ANDROID_HOME:-}/platforms/android-35/android.jar}
: "${KEYSTORE:?}" "${PASSFILE:?}"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp"/{classes,assets,dex} releases
cp dist/NexusTower.html "$tmp/assets/index.html"
"$bt/aapt2" compile --dir apps/android/res -o "$tmp/res.zip"
"$bt/aapt2" link -I "$platform" --manifest apps/android/AndroidManifest.xml -A "$tmp/assets" -o "$tmp/app.apk" "$tmp/res.zip"
compiler=(javac)
if [[ -n ${ECJ:-} ]]; then compiler=(java -jar "$ECJ"); fi
"${compiler[@]}" -source 8 -target 8 -classpath "$platform" -d "$tmp/classes" apps/android/src/*.java
"$bt/d8" --min-api 26 --lib "$platform" --output "$tmp/dex" "$tmp"/classes/de/niknight/nexustower/*.class
zip -qj "$tmp/app.apk" "$tmp/dex/classes.dex"
"$bt/zipalign" -f 4 "$tmp/app.apk" "$tmp/aligned.apk"
out=releases/NexusTower-0.5.0-preview.apk
"$bt/apksigner" sign --v4-signing-enabled false --ks "$KEYSTORE" --ks-pass "file:$PASSFILE" --out "$out" "$tmp/aligned.apk"
"$bt/apksigner" verify --verbose --print-certs "$out"
"$bt/zipalign" -c 4 "$out"
(cd releases && sha256sum NexusTower-0.5.0-preview.apk > SHA256SUMS-preview)
