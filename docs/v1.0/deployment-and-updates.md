# Deployment & Standalone APK Update Blueprint

This document specifies the architecture for building, signing, and distributing free local Android release APKs for **PVVault** (`com.pvvault.app`) over Tailscale or local Wi-Fi, with client-side SHA-256 integrity verification and Expo Continuous Native Generation (CNG) config plugins.

> **Status (Dec 2026):** Implemented and verified. Release APK builds signed via
> `~/.gradle/gradle.properties` credentials; `scripts/serve-update.mjs` publishes
> `update.json` + APKs with zero dependencies. See §6.2a for the one-command publisher.
> `web.output` is `"static"` — `"server"` (SSR) breaks the Android release bundle by
> pulling native-only modules into the server export.

---

## 1. Current State & Gap Analysis

An audit of the repository's build, plugin, and update files identifies the following baseline and gaps:

| Area | Current State | Gap / Required Action |
|---|---|---|
| **App config** ([`app.json`](../app.json)) | `version: "1.0.0"`, `android.package: "com.pvvault.app"`, `android.versionCode: 1`, `android.permissions: ["android.permission.REQUEST_INSTALL_PACKAGES"]`, `extra.updateManifestUrl: ""`. | `updateManifestUrl` is empty; no `network_security_config` plugin is registered. |
| **EAS config** ([`eas.json`](../eas.json)) | `preview` and `production` profiles configure `android.buildType: "apk"`. | Suitable for EAS cloud/local builds, but relies on EAS credentials/quotas unless built directly with local Gradle. |
| **Release signing** ([`android/app/build.gradle`](../android/app/build.gradle)) | `signingConfigs` only defines `debug` (`debug.keystore`); `buildTypes.release` sets `signingConfig signingConfigs.debug` and `defaultConfig` shows stale `versionName "0.1.0"`. | **Critical:** Signing release builds with the debug keystore prevents safe production distribution and breaks upgrades across build machines. Because `/android` is gitignored (CNG), release signing must be injected via an Expo config plugin or Gradle properties. |
| **Security plugin** ([`plugins/with-vault-security.js`](../plugins/with-vault-security.js)) | Uses `withAndroidManifest` to set `android:allowBackup="false"`. | Does not yet configure `android:networkSecurityConfig` or guarantee `REQUEST_INSTALL_PACKAGES` in prebuild output. |
| **Generated manifest** ([`android/app/src/main/AndroidManifest.xml`](../android/app/src/main/AndroidManifest.xml)) | Contains `INTERNET`, storage permissions, `android:allowBackup="false"`. | Missing `REQUEST_INSTALL_PACKAGES` (prebuild has not been re-run since `app.json` was updated) and missing `android:networkSecurityConfig`. |
| **APK updater** ([`src/lib/apk-updates.ts`](../src/lib/apk-updates.ts)) | Fetches `ApkUpdateManifest` (`https://` only), downloads APK via `File.downloadFileAsync` to `Paths.cache/apk-updates/`, checks `size >= 1024`, launches Android installer via `expo-intent-launcher`. | Does **not** verify APK SHA-256 checksums, `ApkUpdateManifest` has no `sha256` field, and `https://` requirement needs explicit Tailscale HTTPS or scoped LAN policy. |
| **Crypto primitives** ([`src/lib/crypto.ts`](../src/lib/crypto.ts)) | Exports `sha256File(uri)` which streams files in 1 MiB chunks (`QuickCrypto.createHash('sha256')`) and returns lowercase hex. | Already implemented and ready to be wired into `downloadAndInstallApk`. |
| **Settings UI** ([`src/app/(tabs)/settings.tsx`](../src/app/%28tabs%29/settings.tsx)) | **Standalone APK** section renders installed `versionName`/`versionCode`, progress %, release notes, **Check APK update**, and **Download & install** buttons. | Already wires errors from `downloadAndInstallApk` into `apkMessage`; minimal UI changes needed once `apk-updates.ts` verifies SHA-256. |

> **CNG Rule:** `.gitignore` excludes `/android` and `/ios`. Never treat manual edits inside `android/` as durable source of truth—express native changes as Expo config plugins in `plugins/` so `npx expo prebuild --clean` reproduces them deterministically.

---

## 2. Free Local Android Release APK Signing Setup

PVVault is distributed outside Google Play (sideloaded / self-hosted). Android enforces **signing certificate continuity**: an APK update (`versionCode` $N+1$) can only upgrade an installed app ($N$) if both APKs are signed with the exact same private key.

### 2.1 Generate a Dedicated Release Keystore (One-Time)

Using JDK 17's `keytool` (already required by [`development.md`](./development.md)), generate a PKCS12 keystore outside the repository (or in a gitignored path; `.gitignore` already ignores `*.jks`, `*.p12`, `*.key`, `*.pem`):

```bash
mkdir -p ~/.config/pvvault/keys
keytool -genkeypair -v \
  -storetype PKCS12 \
  -keystore ~/.config/pvvault/keys/pvvault-release.p12 \
  -alias pvvault-release \
  -keyalg RSA \
  -keysize 4096 \
  -validity 10000
```

- **Back up `pvvault-release.p12` and its passwords** in an offline password manager/encrypted backup. If the key is lost, existing users must uninstall (wiping the SQLCipher vault unless they exported an encrypted `.pvvault` backup first) before installing a newly signed build.
- Never commit `*.p12`, `*.jks`, `*.keystore`, or `gradle.properties` with credentials into git.

### 2.2 Provide Signing Credentials via Gradle Properties or Environment

Store credentials in `~/.gradle/gradle.properties` (user-global, never inside the repo) or export them in the build shell:

```properties
# ~/.gradle/gradle.properties
PVVAULT_STORE_FILE=/home/<user>/.config/pvvault/keys/pvvault-release.p12
PVVAULT_STORE_PASSWORD=<strong-store-password>
PVVAULT_KEY_ALIAS=pvvault-release
PVVAULT_KEY_PASSWORD=<strong-key-password>
```

Alternatively, pass them via environment variables (`PVVAULT_STORE_FILE`, `PVVAULT_STORE_PASSWORD`, `PVVAULT_KEY_ALIAS`, `PVVAULT_KEY_PASSWORD`) in CI/local release scripts.

### 2.3 Config Plugin for `android/app/build.gradle` (`with-release-signing.js`)

Because `npx expo prebuild --clean` regenerates `android/app/build.gradle` with `buildTypes.release.signingConfig signingConfigs.debug`, add a config plugin `plugins/with-release-signing.js` using `withAppBuildGradle` from `expo/config-plugins`:

1. Read `PVVAULT_STORE_FILE` / `PVVAULT_STORE_PASSWORD` / `PVVAULT_KEY_ALIAS` / `PVVAULT_KEY_PASSWORD` from Gradle `findProperty(...)` or `System.getenv(...)` at Gradle evaluation time (so secrets are **never** baked into generated source files).
2. Inject a `release` block inside `signingConfigs { ... }`:
   ```groovy
   signingConfigs {
       debug { ... }
       release {
           def storeFilePath = findProperty('PVVAULT_STORE_FILE') ?: System.getenv('PVVAULT_STORE_FILE')
           if (storeFilePath) {
               storeFile file(storeFilePath)
               storePassword(findProperty('PVVAULT_STORE_PASSWORD') ?: System.getenv('PVVAULT_STORE_PASSWORD'))
               keyAlias(findProperty('PVVAULT_KEY_ALIAS') ?: System.getenv('PVVAULT_KEY_ALIAS') ?: 'pvvault-release')
               keyPassword(findProperty('PVVAULT_KEY_PASSWORD') ?: System.getenv('PVVAULT_KEY_PASSWORD'))
           }
       }
   }
   ```
3. Guard `buildTypes.release` so release builds **fail fast** if the release keystore is missing rather than silently falling back to `debug.keystore` (which would break update compatibility):
   ```groovy
   buildTypes {
       release {
           if (!signingConfigs.release.storeFile?.exists()) {
               // Only enforce during release assembly tasks so debug/prebuild checks still work
               gradle.taskGraph.whenReady { graph ->
                   if (graph.allTasks.any { it.name.toLowerCase().contains('release') }) {
                       throw new GradleException('Missing PVVAULT_STORE_FILE for release APK signing.')
                   }
               }
           }
           signingConfig signingConfigs.release
           ...
       }
   }
   ```
4. Register `"./plugins/with-release-signing.js"` in `app.json` under `expo.plugins`.

### 2.4 Building the Release APK Locally (Free)

No EAS paid build minutes or Google Play account are needed:

```bash
# 1a. On a fresh checkout or when native deps/plugins/permissions changed ONLY:
npx expo prebuild --platform android --clean

# 1b. For normal version/code bumps on an existing android/ dir (keeps C++/.gradle caches):
npx expo prebuild --platform android

# 2. Compile & sign the standalone release APK (v1/v2/v3 APK signatures)
npm run build:release
```

Artifact output:
- `android/app/build/outputs/apk/release/app-release.apk`

> **Release properties already active in [`android/gradle.properties`](../android/gradle.properties):**
> `android.enableMinifyInReleaseBuilds=true` (R8 shrinking/obfuscation), `android.enablePngCrunchInReleaseBuilds=true`, `hermesEnabled=true`, `newArchEnabled=true`, `expo.sqlite.useSQLCipher=true`.

> **EAS Local Alternative:** `npx eas-cli build --local -p android --profile production` (uses `eas.json` `production` profile with `buildType: "apk"`) also works locally on Linux/macOS without cloud build queues, provided local credentials are configured in `credentials.json` (gitignored).

#### Release ABI selection (device APK size)

`android/gradle.properties` (generated by CNG prebuild — never hand-edit as the
source of truth) sets `reactNativeArchitectures=armeabi-v7a,arm64-v8a,x86,x86_64`
so `expo run:android` works on every emulator/device out of the box. That yields
a ~228 MiB universal release APK. For a physical-device release, override the
property on the Gradle command line (a `-P` property wins over
`gradle.properties`, and does not change the emulator dev flow):

```bash
# Smaller arm64-only device APK (the usual release target):
bash scripts/build-release-apk.sh            # defaults to arm64-v8a
# or directly:
cd android && ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a

# Emulator (x86_64) release/debug jar, if ever needed:
bash scripts/build-release-apk.sh x86_64
```

`scripts/build-release-apk.sh` is a thin wrapper: it requires a prebuilt
`android/` tree (run `npx expo prebuild --platform android` first on a fresh
checkout), forwards any architecture argument as
`-PreactNativeArchitectures=<value>`, and passes extra Gradle args through.
`npm run build:release` invokes it with the `arm64-v8a` default. Do **not**
narrow `reactNativeArchitectures` inside `gradle.properties` permanently:
that would break `expo run:android` against x86_64 emulators, which rely on
the all-ABI default.

#### Build memory limit (standing constraint on this host)

Release builds on this machine run inside a systemd user scope capped at
**4 GiB RAM + 1 GiB swap**. The host also runs other workloads (the operator's
own npm processes, the bb server), and uncapped or 8–12 GiB builds have
repeatedly OOM-killed the Gradle daemon, thrashed, and frozen the system.
Accepted trade-off: slower builds (single worker) in exchange for never
starving the host. Exact working invocation:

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

Heap allocation inside the 4 GiB budget is deliberate and was tuned by
failure (1.3.6/1.3.7 build history):

- **Gradle daemon `-Xmx2048m`** — 1 GiB thrashes and dies during R8
  (`Daemon will be stopped … JVM garbage collector is thrashing`); 2 GiB
  completes R8 comfortably.
- **Kotlin daemon `-Xmx512m`** — keeps the compiler daemon small; tasks run
  sequentially (`workers.max=1`, `parallel=false`), so Kotlin, native
  clang, R8 and the Metro bundler never peak at the same time.
- **Metro `--max-old-space-size=1024`** — the JS bundler is a second Node
  process inside the same scope; uncapped it pushes the total over 4 GiB
  during bundle rebuilds (daemon mysteriously “disappears”).
- Never run two builds at once (each gets its own scope and they contend
  for the same outputs/logs); stop stale daemons between attempts
  (`gradlew --stop`, kill leftover `KotlinCompileDaemon`).
- If the daemon is still OOM-killed, just rerun the same command:
  Gradle's incremental caches make the retry minutes, not a full rebuild.

Raise the cap only by explicit operator instruction, and only when no
other heavy process is running.

---

## 3. Expo Config Plugins: `REQUEST_INSTALL_PACKAGES` & `network_security_config`

Extend [`plugins/with-vault-security.js`](../plugins/with-vault-security.js) (or compose alongside a dedicated `plugins/with-apk-updater.js`) so every `expo prebuild` produces a hardened manifest and XML network policy.

### 3.1 `REQUEST_INSTALL_PACKAGES` Permission

- **Purpose:** Required on Android 8.0+ (API 26+) for an app to trigger `Intent.ACTION_VIEW` with `application/vnd.android.package-archive` and invoke the system package installer (`src/lib/apk-updates.ts`).
- **Current status:** Declared in `app.json` (`expo.android.permissions`), but absent from the stale `android/app/src/main/AndroidManifest.xml`.
- **Plugin guarantee:** Inside `withAndroidManifest`, idempotently ensure `<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />` exists in `manifest['uses-permission']` if Expo's built-in permissions mod didn't already emit it (or after running `npx expo prebuild`, verify it appears in `AndroidManifest.xml`).
- **Runtime UX:** Android grants `REQUEST_INSTALL_PACKAGES` via the per-app **"Install unknown apps"** toggle in system settings. When the user taps **Download & install** for the first time, Android prompts them to allow PVVault as an install source.

### 3.2 `network_security_config.xml` Plugin Design

Android 9+ (API 28+) disables cleartext HTTP (`cleartextTrafficPermitted="false"`) by default, which matches PVVault's privacy model. However, an explicit `res/xml/network_security_config.xml` is needed so security policy is auditable, version-controlled, and supports local/Tailscale update testing without weakening global transport security.

**Config plugin mechanics (`withDangerousMod` + `withAndroidManifest`):**

1. **`withDangerousMod` (`'android'`)**: Write `android/app/src/main/res/xml/network_security_config.xml` during prebuild.
2. **`withAndroidManifest`**: Set `app.$['android:networkSecurityConfig'] = '@xml/network_security_config'` on `<application>` (alongside `android:allowBackup="false"`).

#### Profile A — Strict HTTPS / Tailscale Serve (Recommended for Production)

When updates are served over Tailscale HTTPS (`https://<node>.<tailnet>.ts.net`) or any public/reverse-proxied HTTPS endpoint, **no cleartext traffic is permitted anywhere**:

```xml
<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="false">
    <trust-anchors>
      <certificates src="system" />
    </trust-anchors>
  </base-config>
</network-security-config>
```

- Tailscale Serve (`tailscale serve`) automatically provisions valid Let's Encrypt TLS certificates for `*.ts.net` domains, which Android's `<certificates src="system" />` trusts natively with zero custom CA installation.

#### Profile B — Scoped Local Wi-Fi / LAN Development or Offline Fallback

If an offline LAN environment cannot use Tailscale Serve or a trusted TLS cert and must serve over local HTTP or a local mDNS hostname (e.g., `pvvault-updates.local` or a static LAN host), **never** set `cleartextTrafficPermitted="true"` globally in `<base-config>`. Scope cleartext strictly via `<domain-config>`:

```xml
<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="false">
    <trust-anchors>
      <certificates src="system" />
    </trust-anchors>
  </base-config>

  <!-- Only permit cleartext for explicit local update/dev hosts when configured -->
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">pvvault-updates.local</domain>
    <!-- Optionally inject configured LAN/Tailscale IP or hostname at prebuild time from env/app.json -->
  </domain-config>
</network-security-config>
```

> **Important Android constraint:** `<domain>` entries in `network_security_config.xml` match exact hostnames or IPv4/IPv6 literals (not CIDR ranges like `192.168.1.0/24`). Inject the configured hostname/IP dynamically from `expo.extra.updateManifestUrl` (or an env var) in the config plugin when building a LAN-HTTP variant, and keep `cleartextTrafficPermitted="false"` everywhere else. Even over LAN HTTP, mandatory SHA-256 verification (Section 5) prevents tampered payloads from reaching the installer.

---

## 4. Tailscale & Local Wi-Fi APK Update Architecture

### 4.1 Transport Topologies

| Topology | Endpoint Example | Transport Security | Works Off-LAN? | `apk-updates.ts` HTTPS Gate |
|---|---|---|---|---|
| **Tailscale Serve (Recommended)** | `https://homebox.tail1234.ts.net/pvvault/update.json` | WireGuard tunnel + valid `.ts.net` TLS cert; ACL-restricted to your tailnet devices | Yes (direct P2P / DERP) | Satisfied natively (`https://`) |
| **LAN Reverse Proxy (Caddy + Local/Tailscale TLS)** | `https://pvvault.local:8443/update.json` | TLS on local Wi-Fi | No (LAN only) | Satisfied natively (`https://`) |
| **Plain LAN HTTP (Fallback)** | `http://192.168.1.50:8787/update.json` | Cleartext on local Wi-Fi (integrity still enforced by SHA-256 + APK signature) | No (LAN only) | Requires scoped LAN URL allowlist in `apk-updates.ts` + Profile B `network_security_config.xml` |

**Why Tailscale Serve is the primary recommendation:**
1. The update server binds only to `127.0.0.1` on the developer's machine (never exposed to the public internet).
2. Tailscale handles authentication (only devices logged into the user's tailnet can reach `*.ts.net`).
3. Over local Wi-Fi, Tailscale automatically establishes a direct WireGuard path over LAN without hair-pinning through the internet, while still providing valid `https://` certificates.
4. `src/lib/apk-updates.ts` already enforces `https://` for both `updateManifestUrl` and `apkUrl`, so Tailscale Serve requires **no relaxing** of TLS checks.

*(If plain LAN HTTP fallback is explicitly desired later, restrict `apk-updates.ts` to allow `http://` **only** for RFC1918 IPs `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, Tailscale CGNAT `100.64.0.0/10`, or `.local` mDNS hostnames, and require `sha256` on every manifest.)*

### 4.2 End-to-End Update Flow

```
┌───────────────────────────┐         ┌──────────────────────────────────────┐
│  Settings Screen          │         │  Self-Hosted Update Server           │
│  (settings.tsx)           │         │  (127.0.0.1:8787 + Tailscale Serve)  │
└─────────────┬─────────────┘         └──────────────────┬───────────────────┘
              │ Tap "Check APK update"                   │
              ▼                                          │
┌───────────────────────────┐   1. GET update.json       │
│  checkForApkUpdate()      │───────────────────────────▶│
│  (src/lib/apk-updates.ts) │◀───────────────────────────│
└─────────────┬─────────────┘   versionCode, apkUrl,     │
              │                 sha256, sizeBytes        │
              │ Compare manifest.versionCode             │
              │   > current.versionCode                  │
              │ Validate sha256 (64-hex)                 │
              ▼                                          │
  Tap "Download & install"                               │
              │                                          │
              ▼                                          │
┌───────────────────────────┐   2. Stream APK            │
│  downloadAndInstallApk()  │───────────────────────────▶│
│  File.downloadFileAsync() │◀───────────────────────────┘
│  -> cache/apk-updates/    │
└─────────────┬─────────────┘
              │ 3. Verify size (>= 1024 & exact sizeBytes if set)
              │ 4. Stream SHA-256 via sha256File() (src/lib/crypto.ts)
              │
         ┌────┴────┐
   Match │         │ Mismatch
         ▼         ▼
┌─────────────┐  ┌──────────────────────────────────────┐
│ Content URI │  │ Delete file from cache               │
│ + Intent    │  │ Throw checksum mismatch error        │
│ ACTION_VIEW │  │ (displayed in Settings apkMessage)   │
└──────┬──────┘  └──────────────────────────────────────┘
       │
       ▼
┌────────────────────────────────────────────────────────┐
│ Android PackageInstaller                               │
│ - Verifies APK v2/v3 signature matches installed app   │
│ - Prompts user to confirm upgrade                      │
│ - Preserves app sandbox, SQLCipher DB & Keystore keys  │
└────────────────────────────────────────────────────────┘
```

---

## 5. SHA-256 Verification & Manifest Schema

### 5.1 Extended Manifest Schema (`update.json`)

Extend [`docs/update-manifest.example.json`](./update-manifest.example.json) and `ApkUpdateManifest` in [`src/lib/apk-updates.ts`](../src/lib/apk-updates.ts) with mandatory `sha256` (and optional `sizeBytes`):

```json
{
  "versionCode": 2,
  "versionName": "1.0.1",
  "apkUrl": "https://homebox.tail1234.ts.net/pvvault/releases/PVVault-1.0.1-2.apk",
  "sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  "sizeBytes": 48291840,
  "notes": "Hotfix: improved story ordering and reduced gallery lag.",
  "minSupportedVersionCode": 1,
  "mandatory": false
}
```

| Field | Type | Required | Validation Rule |
|---|---|---|---|
| `versionCode` | `number` (integer) | Yes | Must be integer `> 0`; update offered when `versionCode > current.versionCode` and `minSupportedVersionCode <= current.versionCode`. |
| `versionName` | `string` | Yes | Semver display string (e.g., `"1.0.1"`). |
| `apkUrl` | `string` | Yes | HTTPS URL (or scoped LAN URL if explicitly enabled). |
| `sha256` | `string` | **Yes** | 64-character hex SHA-256 digest (`/^[a-f0-9]{64}$/i`), normalized to lowercase. |
| `sizeBytes` | `number` | No | Exact expected byte length of the APK when present. |
| `notes` | `string` | No | Rendered in **Settings → Standalone APK**. |
| `minSupportedVersionCode` | `number` | No | Floor `versionCode` eligible for direct upgrade (defaults to `0`). |
| `mandatory` | `boolean` | No | Displays a `Required` badge in [`settings.tsx`](../src/app/%28tabs%29/settings.tsx). |

### 5.2 Streaming Client Verification Design

PVVault already has a zero-allocation streaming SHA-256 helper in [`src/lib/crypto.ts`](../src/lib/crypto.ts#L64-L78):

```ts
export async function sha256File(uri: string): Promise<string> {
  const file = new File(uri);
  const handle = file.open(FileMode.ReadOnly);
  try {
    const hash = QuickCrypto.createHash('sha256');
    while ((handle.offset ?? 0) < (handle.size ?? 0)) {
      const chunk = await handle.readBytes(CHUNK_SIZE); // 1 MiB
      if (chunk.length === 0) break;
      hash.update(Buffer.from(chunk));
    }
    return hash.digest('hex');
  } finally {
    handle.close();
  }
}
```

**Integration contract for `src/lib/apk-updates.ts`:**

1. **`fetchManifest(url)`**: Reject manifests missing a valid 64-hex `sha256` (fail before offering the update in the UI).
2. **`downloadAndInstallApk(manifest, onProgress)`**:
   - Download into `Paths.cache/apk-updates/PVVault-${safeName}-${manifest.versionCode}.apk`.
   - Verify `destination.exists && destination.size >= 1024` (and `destination.size === manifest.sizeBytes` if provided).
   - Compute `const actualHash = (await sha256File(destination.uri)).toLowerCase()`.
   - Compare against `manifest.sha256.toLowerCase()` (constant-length comparison).
   - **On mismatch:** Immediately delete `destination` (`destination.delete()`), and throw `new Error('APK checksum verification failed. The downloaded file was deleted.')`. Never invoke `getContentUriAsync` or `IntentLauncher`.
   - **On match:** Proceed to `LegacyFileSystem.getContentUriAsync(destination.uri)` and `IntentLauncher.startActivityAsync('android.intent.action.VIEW', ...)`.
3. **Cache hygiene:** Before downloading a new update, clean up stale `.apk` files in `Paths.cache/apk-updates/` so failed or superseded installers do not accumulate in cache.

### 5.3 Layered Security Guarantees

1. **Transport (TLS / Tailscale WireGuard):** Prevents passive eavesdropping and tampering in flight.
2. **SHA-256 Digest (`sha256File`):** Guarantees byte-for-byte integrity of the downloaded file before Android's installer ever touches it (protects against truncated downloads, proxy corruption, or compromised static hosts).
3. **Android APK Signature Verification (OS Kernel / PackageManager):** Even if an attacker modified both `update.json` and the APK on the server, Android refuses to install an upgrade over `com.pvvault.app` unless the APK is signed by the developer's private `pvvault-release` keystore.

---

## 6. Self-Hosted Update Server Design

### 6.1 Directory Layout

Serve a single static directory (e.g., `~/pvvault-updates/`):

```text
~/pvvault-updates/
├── update.json
└── releases/
    ├── PVVault-1.0.0-1.apk
    └── PVVault-1.0.1-2.apk
```

### 6.2 Recommended Serving Stack (Loopback + Tailscale Serve)

Run the zero-dependency publisher/server bound to loopback (`127.0.0.1:8787`) and expose it only to your tailnet over HTTPS via `tailscale serve`:

```bash
node scripts/serve-update.mjs --dir ~/pvvault-updates --port 8787 \
  --base-url https://<node>.<tailnet>.ts.net/pvvault

# Expose via Tailscale HTTPS (persists in background)
tailscale serve --bg --set-path /pvvault http://127.0.0.1:8787
```

> **Operational note (2026-12-14):** the server must run as a **linger-enabled
> systemd user service**, not a hand-started terminal process. A hand-started
> instance died with a host reboot while the `tailscale serve` route stayed
> up, so every `/pvvault/*` request returned **502 Bad Gateway** for hours.
> Fix: `~/.config/systemd/user/pvvault-update.service` (ExecStart runs
> `serve-update.mjs`, `Restart=on-failure`) + `sudo loginctl enable-linger
> <user>`. Verify with
> `curl -s https://<node>.<tailnet>.ts.net/pvvault/update.json`.

**Production-grade static headers (Caddy example for LAN or Tailscale):**

```caddyfile
# Caddyfile (bind to localhost behind tailscale serve, or local interface with TLS)
:8787 {
  root * /home/<user>/pvvault-updates
  file_server

  @manifest path /update.json
  header @manifest Cache-Control "no-store, max-age=0"

  @apk path *.apk
  header @apk Content-Type "application/vnd.android.package-archive"
  header @apk Cache-Control "public, max-age=31536000, immutable"
}
```

- `Cache-Control: no-store` on `update.json` prevents Android HTTP caches from serving stale version metadata.
- Immutable versioned filenames (`PVVault-<versionName>-<versionCode>.apk`) allow safe caching and resume/range requests (`Accept-Ranges: bytes`).

### 6.2a Zero-Dependency Publisher (`scripts/serve-update.mjs`)

The repo ships a stdlib-only Node server that computes the SHA-256, writes
`update.json` atomically, and serves the directory — no `npx serve`, Python, or
Caddy required:

```bash
# After ./gradlew assembleRelease, copy the APK into ~/pvvault-updates/releases/
node scripts/serve-update.mjs \
  --dir ~/pvvault-updates \
  --base-url https://homebox.tail1234.ts.net/pvvault \
  --port 8787
```

It picks the newest `releases/*.apk`, emits `update.json` with `sha256`/
`sizeBytes`, serves `/update.json` with `Cache-Control: no-store` and
`/releases/<file>` as `application/vnd.android.package-archive` (immutable,
`Accept-Ranges: bytes`), and prints the LAN/Tailscale URLs. Flags: `--name`,
`--code`, `--notes`, `--min-code`, `--mandatory`, `--changelog <path>`.
Expose it with `tailscale serve --bg --set-path /pvvault http://127.0.0.1:8787`.

### 6.2b Update server: HTTP Range, dynamic manifest refresh, safe paths

Design (implemented in `scripts/serve-update.mjs` + the pure/testable helpers in
`scripts/serve-update-lib.mjs`; covered by `src/lib/__tests__/serve-update.test.ts`):

1. **Byte ranges (`/releases/<file>`)** — the server advertises
   `Accept-Ranges: bytes`, so it must honor `Range`:
   - No `Range` header → `200` with the full body (`HEAD` → headers only).
   - Single range (`bytes=<start>-<end>`, `bytes=<start>-`, `bytes=-<suffix>`)
     → `206 Partial Content`, `Content-Range: bytes <start>-<end>/<size>`,
     `Content-Length: <end-start+1>`, streamed from that offset. Open-ended
     ends clamp to the last byte; suffix ranges serve the last N bytes.
   - Unsatisfiable (start ≥ size, suffix `0`, `start > end`, empty file) →
     `416 Range Not Satisfiable` with `Content-Range: bytes */<size>`.
   - Malformed headers and multi-range requests are ignored (full `200`),
     which RFC 9110 permits; only single ranges are implemented.
2. **Dynamic manifest** — `update.json` is no longer generated only once at
   startup. A `refresh()` re-scans `releases/`, re-picks the APK (exact
   `--code` pin when present, else highest `<name>-<code>.apk`, newest mtime
   tiebreak), rehashes **only if the picked file's size/mtime changed**, and
   rewrites `update.json` atomically (unique temp file + `rename`). Refresh
   is triggered by: a debounced `fs.watch` on `releases/` and on the
   changelog, `SIGHUP` (`kill -HUP <pid>`), and a cheap stat-signature check
   on each `/update.json` request (directory listing + stats only — no rehash
   when nothing changed). Refreshes are serialized through one promise chain,
   so concurrent triggers coalesce instead of racing the manifest write. A
   failed refresh (e.g. no APK yet, or a copy still in flight) keeps serving
   the last good manifest; with no manifest yet, `/update.json` returns `503`
   until the first successful scan, instead of the process exiting. Publishing
   a new APK is therefore just dropping/renaming it into `releases/` (prefer
   copying to a non-`.apk` temp name and renaming, so a scan never hashes a
   half-copied file); no restart is needed. Any existing safe
   `releases/*.apk` (not just the picked one) is served, so older builds stay
   installable for rollback.
3. **Release notes** — when `--notes` is omitted, the notes are extracted from
   the CHANGELOG section for the picked version (`## [<versionName>] …` up to
   the next `## ` heading) when a changelog is found (`--changelog`, else
   `CHANGELOG.md` in the update dir, else the repo `CHANGELOG.md` next to
   `scripts/`). Falls back to `Release <versionName> (build <versionCode>)`.
4. **Safe paths** — a requested release name must be a bare `.apk` filename:
   no `/`, `\`, `..`, or NUL, and the resolved path must stay inside
   `releases/`; anything else is `404`. Unknown files are also `404`.
5. **Startup with no APK** — the server now starts and serves `503` on
   `/update.json` (rather than exiting) so the long-lived
   `pvvault-update.service` recovers by itself once an APK appears in
   `releases/`; the watcher/request check above picks it up.

Pure helpers (`parseRangeHeader`, `parseApkFilename`, `pickApkCandidate`,
`buildManifest`, `extractChangelogNotes`, `isSafeReleaseFilename`,
`resolveReleasePath`, `scanReleases`) live in `serve-update-lib.mjs` so Vitest
can unit-test range parsing, manifest generation, and full HTTP responses
against an ephemeral port without spawning the CLI.

> **Plugin note:** cleartext hosts are owned solely by
> `plugins/with-vault-security.js` (`extra.cleartextHttpHosts` in `app.json`,
> plus any `http://` manifest host). The older standalone
> `plugins/with-tailscale-cleartext.js` was unused (never registered in
> `app.json`, and it patched the XML `with-vault-security` now generates) and
> has been removed; do not re-add a second writer for
> `network_security_config.xml`.

### 6.3 Atomic Release Publishing Flow

When cutting a new release:

1. Bump versions following SemVer + monotonic Android build codes:
   - `expo.version` (and `package.json` `"version"`): **Major (`X.0.0`)** for breaking/schema-breaking releases; **Minor (`X.Y.0`)** when a new feature is added; **Patch (`X.Y.Z`)** for bug fixes/small improvements.
   - `expo.android.versionCode`: increment by `+1` on **every** release APK (never reset on major/minor bumps).
   - `expo.runtimeVersion`: align with `expo.version` when native code/config changes (or per release).
   - Add a `## [<version>] - YYYY-MM-DD` section to `CHANGELOG.md` so `serve-update.mjs` extracts the release notes automatically.
2. Ensure `expo.extra.updateManifestUrl` in `app.json` points to your Tailscale Serve URL, e.g.:
   ```json
   "extra": {
     "updateManifestUrl": "https://hameed-ideapad-gaming-3-15ihu6.tail0b74af.ts.net/pvvault/update.json"
   }
   ```
3. Run pre-flight checks (`npx tsc --noEmit && npx expo lint && npx vitest run`).
4. Sync native metadata **without `--clean`** by default (`npx expo prebuild --platform android`, or skip `prebuild` if `app.json` did not change). Only run `npx expo prebuild --platform android --clean` when native packages, `modules/*`, `plugins/*`, permissions, cleartext hosts, or Expo SDK changed (or to clear stale native state). Then build and sign the release APK:
   ```bash
   npm run build:release
   # Or universal 4-ABI build:
   # cd android && ./gradlew assembleRelease
   ```
5. Verify the APK signature (`apksigner verify`), then copy the APK into `~/pvvault-updates/releases/` via a non-`.apk` temp filename and rename atomically so the `pvvault-update.service` watcher never hashes a half-written file:

```bash
VERSION_NAME=$(node -p "require('./app.json').expo.version")
VERSION_CODE=$(node -p "require('./app.json').expo.android.versionCode")
DEST_DIR="$HOME/pvvault-updates"
APK_NAME="PVVault-${VERSION_NAME}-${VERSION_CODE}.apk"

mkdir -p "$DEST_DIR/releases"
cp android/app/build/outputs/apk/release/app-release.apk "$DEST_DIR/releases/${APK_NAME}.tmp"
mv "$DEST_DIR/releases/${APK_NAME}.tmp" "$DEST_DIR/releases/${APK_NAME}"
```

`pvvault-update.service` (`scripts/serve-update.mjs`) detects the new `.apk`, computes `sha256` and `sizeBytes`, extracts notes from `CHANGELOG.md`, and atomically writes `update.json.tmp` → `update.json`. (If running without `serve-update.mjs` on a static host like Caddy, generate `update.json.tmp` with `sha256sum` + `wc -c` and `mv` it into place.)

6. Verify the live endpoint (`curl -fsSL https://<node>.<tailnet>.ts.net/pvvault/update.json`) and confirm `sha256` matches `sha256sum "$DEST_DIR/releases/${APK_NAME}"`.

---

## 7. Verification Commands & Pre-Release Checklist

Run these checks after implementing the plugins, signing setup, and SHA-256 verification code.

### 7.1 TypeScript, Lint, Unit Tests & Expo Health

```bash
npx tsc --noEmit
npx expo lint
npx vitest run
npx expo-doctor
```

### 7.2 CNG Prebuild & Manifest / Network Security Inspection

```bash
# Regenerate android/ cleanly via plugins
npx expo prebuild --platform android --clean

# Confirm REQUEST_INSTALL_PACKAGES, allowBackup="false", and networkSecurityConfig are present
grep -nE "REQUEST_INSTALL_PACKAGES|allowBackup|networkSecurityConfig" \
  android/app/src/main/AndroidManifest.xml

# Confirm network_security_config.xml was generated
cat android/app/src/main/res/xml/network_security_config.xml
```

### 7.3 Keystore & Signed APK Verification

```bash
# Inspect release keystore fingerprint
keytool -list -v \
  -keystore ~/.config/pvvault/keys/pvvault-release.p12 \
  -alias pvvault-release

# Build release APK
cd android && ./gradlew assembleRelease && cd ..

# Verify APK v2/v3 signature and confirm it is NOT signed by Android Debug
"$ANDROID_HOME"/build-tools/*/apksigner verify --verbose --print-certs \
  android/app/build/outputs/apk/release/app-release.apk

# Compute SHA-256 digest and compare with update.json
sha256sum android/app/build/outputs/apk/release/app-release.apk
```

### 7.4 Tailscale & Update Server Verification

```bash
# Check Tailscale Serve route
tailscale serve status

# Verify manifest JSON, headers, and APK reachability
curl -fsSL -D - https://<machine>.<tailnet>.ts.net/pvvault/update.json
curl -fsSI https://<machine>.<tailnet>.ts.net/pvvault/releases/PVVault-1.0.1-2.apk
```

### 7.5 End-to-End Device Verification (`adb`)

```bash
# 1. Install initial signed v1 APK (versionCode 1)
adb install android/app/build/outputs/apk/release/app-release.apk

# 2. Confirm installed package version and permission declaration
adb shell dumpsys package com.pvvault.app | grep -E "versionCode|versionName|REQUEST_INSTALL_PACKAGES"

# 3. Functional checks on device (with Tailscale connected):
#    - Positive test: publish v2 (versionCode 2) -> Settings -> Standalone APK ->
#      Check APK update -> Download & install -> grant "Install unknown apps" if asked ->
#      confirm upgrade preserves existing vault items and SQLCipher DB.
#    - Negative test (SHA-256): alter 1 hex char of sha256 in update.json ->
#      tap Download & install -> confirm error is shown, installer does NOT open,
#      and cached APK is deleted.
#    - Negative test (signing key): serve APK signed with debug.keystore ->
#      checksum passes if updated, but Android PackageInstaller rejects upgrade.
```
