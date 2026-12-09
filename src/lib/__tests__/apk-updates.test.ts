import { beforeEach, describe, expect, it, vi } from 'vitest';
import Constants from 'expo-constants';
import {
  checkForApkUpdate,
  getApkManifestUrl,
  getNativeVersionInfo,
  isPrivateHttpHost,
  type ApkUpdateManifest,
} from '../apk-updates';

vi.mock('expo-constants', () => ({
  default: {
    expoConfig: { extra: { updateManifestUrl: '' }, android: { versionCode: 1 }, version: '1.0.0' },
  },
}));
vi.mock('expo-file-system', () => ({
  Directory: class {},
  File: class {},
  Paths: { cache: '/tmp' },
}));
vi.mock('expo-file-system/legacy', () => ({}));
vi.mock('expo-application', () => ({
  nativeBuildVersion: '1',
  nativeApplicationVersion: '1.0.0',
}));
vi.mock('../crypto', () => ({
  sha256File: vi.fn(async () => 'a'.repeat(64)),
}));
vi.mock('../store', () => ({
  useVaultStore: {
    getState: vi.fn(() => ({ apkUpdateUrl: '' })),
    setState: vi.fn(),
  },
}));

const VALID_SHA = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

function manifest(overrides: Partial<ApkUpdateManifest> = {}): ApkUpdateManifest {
  return {
    versionCode: 2,
    versionName: '1.0.1',
    apkUrl: 'https://host.example/app.apk',
    sha256: VALID_SHA,
    ...overrides,
  };
}

function setManifestUrl(url: string) {
  (Constants as unknown as { expoConfig: object }).expoConfig = {
    ...(Constants.expoConfig as object),
    extra: { updateManifestUrl: url },
  };
}

function mockFetch(body: unknown, ok = true, status = 200) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok, status, json: async () => body }))
  );
}

describe('isPrivateHttpHost', () => {
  it('allows plain HTTP only for private hosts', () => {
    expect(isPrivateHttpHost('http://192.168.1.50:8787/update.json')).toBe(true);
    expect(isPrivateHttpHost('http://10.0.0.2/update.json')).toBe(true);
    expect(isPrivateHttpHost('http://172.16.5.5/update.json')).toBe(true);
    expect(isPrivateHttpHost('http://100.64.0.1/update.json')).toBe(true);
    expect(isPrivateHttpHost('http://127.0.0.1:8787/update.json')).toBe(true);
    expect(isPrivateHttpHost('http://localhost:8787/update.json')).toBe(true);
    expect(isPrivateHttpHost('http://pvvault-updates.local/update.json')).toBe(true);
  });

  it('rejects public HTTP and accepts HTTPS anywhere', () => {
    expect(isPrivateHttpHost('http://example.com/update.json')).toBe(false);
    expect(isPrivateHttpHost('http://8.8.8.8/update.json')).toBe(false);
    expect(isPrivateHttpHost('http://11.0.0.1/update.json')).toBe(false);
    expect(isPrivateHttpHost('http://172.32.0.1/update.json')).toBe(false);
    expect(isPrivateHttpHost('http://100.128.0.1/update.json')).toBe(false);
    // HTTPS URLs are not "private HTTP" — they pass assertUrlPolicy separately.
    expect(isPrivateHttpHost('https://homebox.tail1234.ts.net/update.json')).toBe(false);
    expect(isPrivateHttpHost('http://192.168.1.0:8787/x')).toBe(true);
    expect(isPrivateHttpHost('http://192.169.1.0/x')).toBe(false);
    expect(isPrivateHttpHost('http://300.168.1.0/x')).toBe(false);
  });
});

describe('APK updates', () => {
  beforeEach(() => {
    setManifestUrl('');
    vi.unstubAllGlobals();
  });

  it('reports native version information', async () => {
    expect(await getNativeVersionInfo()).toEqual({ versionCode: 1, versionName: '1.0.0' });
  });

  it('reports unconfigured when no manifest URL is set', async () => {
    expect(getApkManifestUrl()).toBe('');
    const result = await checkForApkUpdate();
    expect(result.configured).toBe(false);
    expect(result.available).toBe(false);
    expect(result.versionCode).toBe(1);
  });

  it('offers the update when the manifest is newer', async () => {
    setManifestUrl('https://host.example/update.json');
    mockFetch(manifest());
    const result = await checkForApkUpdate();
    expect(result.configured).toBe(true);
    expect(result.available).toBe(true);
    expect(result.message).toContain('1.0.1');
  });

  it('reports up to date when the manifest is not newer', async () => {
    setManifestUrl('https://host.example/update.json');
    mockFetch(manifest({ versionCode: 1, versionName: '1.0.0' }));
    const result = await checkForApkUpdate();
    expect(result.available).toBe(false);
  });

  it('still offers an update when the installed build is below minSupportedVersionCode', async () => {
    setManifestUrl('https://host.example/update.json');
    mockFetch(manifest({ minSupportedVersionCode: 2 }));
    const result = await checkForApkUpdate();
    expect(result.available).toBe(true);
  });

  it('rejects a manifest without a valid sha256 digest', async () => {
    setManifestUrl('https://host.example/update.json');
    mockFetch(manifest({ sha256: 'tooshort' }));
    await expect(checkForApkUpdate()).rejects.toThrow(/sha256/);
  });

  it('rejects a manifest whose apkUrl violates the URL policy', async () => {
    setManifestUrl('https://host.example/update.json');
    mockFetch(manifest({ apkUrl: 'http://evil.example/app.apk' }));
    await expect(checkForApkUpdate()).rejects.toThrow(/HTTPS/);
  });

  it('rejects a public HTTP manifest URL', async () => {
    setManifestUrl('http://example.com/update.json');
    await expect(checkForApkUpdate()).rejects.toThrow(/HTTPS/);
  });

  it('allows a private LAN HTTP manifest URL', async () => {
    setManifestUrl('http://192.168.1.50:8787/update.json');
    mockFetch(manifest());
    const result = await checkForApkUpdate();
    expect(result.available).toBe(true);
  });

  it('surfaces server errors from the manifest fetch', async () => {
    setManifestUrl('https://host.example/update.json');
    mockFetch(null, false, 500);
    await expect(checkForApkUpdate()).rejects.toThrow('500');
  });
});
