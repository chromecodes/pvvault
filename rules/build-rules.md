# Build rules

Standing constraints for building on this host. Shipping rule:
[`deployment.md`](./deployment.md); this file only holds the build rules.

Read this file **only** when the task actually builds a release APK.
Ordinary bug fixes and features do not need it (see `AGENTS.md` routing).

## Memory limit: 4 GiB, always

Release builds run inside a systemd scope capped at **4 GiB RAM + 1 GiB
swap**, single worker. The host runs other workloads (operator npm
processes, bb server); uncapped or 8–12 GiB builds have OOM-killed the
Gradle daemon and frozen the system. Slower is fine.

```bash
bash android/gradlew -p android --stop   # clear any stale daemon first
systemd-run --user --scope -p MemoryMax=4G -p MemorySwapMax=1G bash -c \
  'export NODE_OPTIONS=--max-old-space-size=1024; \
   ANDROID_HOME=$HOME/Android/Sdk ANDROID_SDK_ROOT=$HOME/Android/Sdk \
   npm run build:release -- arm64-v8a \
     -Pkotlin.daemon.jvmargs=-Xmx512m \
     -Dorg.gradle.workers.max=1 -Dorg.gradle.parallel=false \
     -Dorg.gradle.jvmargs=-Xmx2048m'
```

Heap budget inside the cap (tuned by failure, 1.3.6/1.3.7):

- Gradle daemon `-Xmx2048m` — 1 GiB thrashes and dies during R8; 2 GiB completes it.
- Kotlin daemon `-Xmx512m`; sequential tasks (`workers.max=1`,
  `parallel=false`) so Kotlin, clang, R8 and Metro never peak together.
- Metro `--max-old-space-size=1024` — uncapped bundler pushes the scope
  over 4 GiB during bundle rebuilds and the daemon “disappears”.

## Operating rules

- Never run two builds at once; stop stale daemons between attempts
  (`gradlew --stop`, kill leftover `KotlinCompileDaemon`).
- If the daemon is OOM-killed, rerun the same command — incremental caches
  make the retry minutes, not a full rebuild.
- Plain `npm run build:release` only on an idle host with nothing else
  running.
- Raise the cap only by explicit operator instruction, only when idle.

## Build & sign locally (moved from AGENTS.md)

Signing credentials live outside the repo in `~/.gradle/gradle.properties` (`PVVAULT_STORE_FILE`, `PVVAULT_STORE_PASSWORD`, `PVVAULT_KEY_ALIAS`, `PVVAULT_KEY_PASSWORD`) pointing to `~/.config/pvvault/keys/pvvault-release.p12`. `plugins/with-release-signing.js` fails release tasks if the keystore is missing so builds never fall back to `debug.keystore`.

- Do **not** narrow `reactNativeArchitectures` in `android/gradle.properties`; `npm run build:release` passes `-PreactNativeArchitectures=arm64-v8a` on the CLI while keeping `x86_64` working for `npx expo run:android`.
- Verify the APK signature and output before publishing (rule 4 in
  [`deployment.md`](./deployment.md)):

  ```bash
  "$ANDROID_HOME"/build-tools/*/apksigner verify --verbose --print-certs \
    android/app/build/outputs/apk/release/app-release.apk
  ```
