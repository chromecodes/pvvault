import Constants from 'expo-constants';
import { Directory, File, Paths } from 'expo-file-system';
import * as LegacyFileSystem from 'expo-file-system/legacy';
import { sha256File } from './crypto';
import { useVaultStore } from './store';

export interface ApkUpdateManifest {
  versionCode: number;
  versionName: string;
  apkUrl: string;
  /** 64-character lowercase hex SHA-256 digest of the APK file. Required. */
  sha256: string;
  /** Exact expected byte length of the APK when known. Optional but verified when present. */
  sizeBytes?: number;
  notes?: string;
  minSupportedVersionCode?: number;
  mandatory?: boolean;
}

export interface NativeVersionInfo {
  versionCode: number;
  versionName: string;
}

export interface ApkCheckResult extends NativeVersionInfo {
  configured: boolean;
  available: boolean;
  manifest: ApkUpdateManifest | null;
  message: string;
}

/**
 * Resolves the update manifest URL: the runtime-editable store setting wins,
 * with app.json `extra.updateManifestUrl` as the baked-in fallback.
 */
export function getApkManifestUrl(): string {
  const runtime = useVaultStore.getState().apkUpdateUrl;
  if (runtime) return runtime.trim();
  const extra = Constants.expoConfig?.extra as { updateManifestUrl?: string } | undefined;
  return (extra?.updateManifestUrl ?? '').trim();
}

/**
 * Plain HTTP is only allowed for private hosts: RFC1918 LAN IPs, Tailscale
 * CGNAT range, mDNS `.local` names, and loopback. Anything else must use HTTPS.
 */
export function isPrivateHttpHost(url: string): boolean {
  if (!url.startsWith('http://')) return false;
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (host === 'localhost' || host.endsWith('.local')) return true;
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  const isIpv4 = [a, b, Number(m[3]), Number(m[4])].every((n) => n >= 0 && n <= 255);
  return (
    isIpv4 &&
    (a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 127 && b === 0))
  );
}

function assertUrlPolicy(url: string, label: string): void {
  if (url.startsWith('https://')) return;
  if (isPrivateHttpHost(url)) return;
  throw new Error(
    `${label} must use HTTPS, or plain HTTP on a private LAN/Tailscale/loopback host.`
  );
}

export async function getNativeVersionInfo(): Promise<NativeVersionInfo> {
  try {
    const Application = await import('expo-application');
    return {
      versionCode: Number.parseInt(Application.nativeBuildVersion ?? '1', 10) || 1,
      versionName: Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? '1.0.0',
    };
  } catch {
    return {
      versionCode: Number(Constants.expoConfig?.android?.versionCode ?? 1),
      versionName: Constants.expoConfig?.version ?? '1.0.0',
    };
  }
}

const SHA256_RE = /^[a-f0-9]{64}$/i;

async function fetchManifest(url: string): Promise<ApkUpdateManifest> {
  const response = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Update server returned ${response.status}`);
  const raw = (await response.json()) as Partial<ApkUpdateManifest>;
  if (
    typeof raw.versionCode !== 'number' ||
    !Number.isInteger(raw.versionCode) ||
    raw.versionCode < 1 ||
    typeof raw.versionName !== 'string' ||
    !raw.versionName ||
    typeof raw.apkUrl !== 'string'
  ) {
    throw new Error('Update manifest is invalid (versionCode, versionName and apkUrl are required).');
  }
  if (typeof raw.sha256 !== 'string' || !SHA256_RE.test(raw.sha256)) {
    throw new Error('Update manifest is invalid: a 64-hex sha256 digest is required.');
  }
  assertUrlPolicy(raw.apkUrl, 'APK URL');
  return raw as ApkUpdateManifest;
}

/**
 * Reads the hosted manifest and compares it to the installed native version.
 *
 * The update is offered when the manifest is strictly newer than the installed
 * build. An installed build older than the manifest's `minSupportedVersionCode`
 * is still offered the update (skipping intermediate versions), so the flag
 * never hides a legitimate upgrade path.
 */
export async function checkForApkUpdate(): Promise<ApkCheckResult> {
  const current = await getNativeVersionInfo();
  const url = getApkManifestUrl();
  if (!url) {
    return {
      ...current,
      configured: false,
      available: false,
      manifest: null,
      message: 'Set extra.updateManifestUrl in app.json to enable APK updates.',
    };
  }
  assertUrlPolicy(url, 'The update manifest URL');

  const manifest = await fetchManifest(url);
  const available = manifest.versionCode > current.versionCode;
  return {
    ...current,
    configured: true,
    available,
    manifest,
    message: available
      ? `Version ${manifest.versionName} (${manifest.versionCode}) is available.`
      : 'Your APK is up to date.',
  };
}

function cleanStaleApks(dir: Directory, keep: File): void {
  for (const entry of dir.list()) {
    const f = entry instanceof File ? entry : null;
    if (f && f.exists && f.uri.endsWith('.apk') && f.uri !== keep.uri) {
      try {
        f.delete();
      } catch {
        // Best effort: a locked or partially downloaded file must not block the install.
      }
    }
  }
}

/**
 * Downloads the signed APK to cache (streaming, with progress), verifies its
 * SHA-256 digest and size, then opens Android's package installer. The user
 * confirms installation in the system UI.
 */
export async function downloadAndInstallApk(
  manifest: ApkUpdateManifest,
  onProgress?: (ratio: number | null) => void
): Promise<void> {
  assertUrlPolicy(manifest.apkUrl, 'APK URL');

  const dir = new Directory(Paths.cache, 'apk-updates');
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  const safeName = manifest.versionName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const destination = new File(dir, `PVVault-${safeName}-${manifest.versionCode}.apk`);

  cleanStaleApks(dir, destination);

  await File.downloadFileAsync(manifest.apkUrl, destination, {
    idempotent: true,
    onProgress: (p) => {
      onProgress?.(p.totalBytes > 0 ? p.bytesWritten / p.totalBytes : null);
    },
  });
  if (!destination.exists || destination.size < 1024) {
    throw new Error('Downloaded APK is missing or invalid.');
  }
  if (typeof manifest.sizeBytes === 'number' && manifest.sizeBytes > 0 && destination.size !== manifest.sizeBytes) {
    destination.delete();
    throw new Error(
      `APK size mismatch: expected ${manifest.sizeBytes} bytes, got ${destination.size}. The download was deleted.`
    );
  }

  const actualHash = (await sha256File(destination.uri)).toLowerCase();
  const expectedHash = manifest.sha256.toLowerCase();
  if (actualHash !== expectedHash) {
    destination.delete();
    throw new Error('APK checksum verification failed. The downloaded file was deleted.');
  }

  const contentUri = await LegacyFileSystem.getContentUriAsync(destination.uri);
  const IntentLauncher = await import('expo-intent-launcher');
  await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
    data: contentUri,
    type: 'application/vnd.android.package-archive',
    flags: 0x10000000 | 0x00000001, // NEW_TASK + GRANT_READ_URI_PERMISSION
  });
}

/**
 * Opens the system screen where the user can grant PVVault permission to
 * install unknown apps (required before Android 8+ will accept sideloads).
 */
export async function openInstallPermissionSettings(): Promise<void> {
  const IntentLauncher = await import('expo-intent-launcher');
  await IntentLauncher.startActivityAsync(
    'android.settings.MANAGE_UNKNOWN_APP_SOURCES',
    { data: 'package:com.pvvault.app' }
  );
}
