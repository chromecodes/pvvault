#!/usr/bin/env bash
# Build a signed release APK for a specific ABI subset (default: arm64-v8a).
#
# android/gradle.properties builds all ABIs (armeabi-v7a,arm64-v8a,x86,x86_64)
# so `expo run:android` works on emulators; that yields a ~228 MiB universal
# APK. A -PreactNativeArchitectures override on the command line wins over
# gradle.properties without changing the emulator dev flow. Release
# builds run only via the 4 GiB scoped command in rules/build-rules.md;
# publishing follows rules/deployment.md.
#
# Usage: scripts/build-release-apk.sh [abi] [extra gradle args...]
#   abi defaults to arm64-v8a; pass x86_64 for an emulator release build.
set -euo pipefail

ABI="${1:-arm64-v8a}"
if [[ $# -gt 0 ]]; then shift; fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [[ ! -d android ]]; then
  echo "error: android/ not found — run 'npx expo prebuild --platform android' first (CNG)." >&2
  exit 1
fi
if [[ ! -x android/gradlew ]]; then
  echo "error: android/gradlew not executable/found under $ROOT/android" >&2
  exit 1
fi

echo "Building release APK for architectures: $ABI"
exec bash android/gradlew -p android assembleRelease "-PreactNativeArchitectures=$ABI" "$@"
