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
# CI builds candidate bytes in a private temporary directory and never overwrites
# the published preview or its checksum. The default is version-specific; old releases remain untouched.
out=${NEXUS_APK_OUTPUT:-releases/NexusTower-0.6.2.apk}
if [[ -n ${NEXUS_APK_OUTPUT:-} ]]; then
  [[ "$out" = /* && "$out" == *.apk && ! -e "$out" ]] || { echo 'NEXUS_APK_OUTPUT must be an unused absolute APK path' >&2; exit 2; }
  [[ -d $(dirname "$out") ]] || { echo 'Output directory missing' >&2; exit 2; }
fi
sign_args=(--v4-signing-enabled false --ks "$KEYSTORE" --ks-pass "file:$PASSFILE")
if [[ -n ${KEY_ALIAS:-} ]]; then
  sign_args+=(--ks-key-alias "$KEY_ALIAS")
fi
if [[ -n ${KEY_PASSFILE:-} ]]; then
  sign_args+=(--key-pass "file:$KEY_PASSFILE")
fi
"$bt/apksigner" sign "${sign_args[@]}" --out "$out" "$tmp/aligned.apk"
"$bt/apksigner" verify --verbose --print-certs "$out"
"$bt/zipalign" -c 4 "$out"
if [[ -z ${NEXUS_APK_OUTPUT:-} ]]; then
  (cd releases && sha256sum NexusTower-0.6.2.apk > SHA256SUMS-062)
else
  sha256sum "$out"
fi
