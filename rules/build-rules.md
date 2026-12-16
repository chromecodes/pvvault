# Build rules

Standing constraints for building on this host. Deployment process lives in
[`docs/v1.0/deployment-and-updates.md`](../docs/v1.0/deployment-and-updates.md)
and the shipping rule in [`deployment.md`](./deployment.md); this file only
holds the build rules.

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
