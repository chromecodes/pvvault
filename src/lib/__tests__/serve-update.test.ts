import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildManifest,
  createServeUpdateServer,
  extractChangelogNotes,
  isSafeReleaseFilename,
  parseApkFilename,
  parseRangeHeader,
  pickApkCandidate,
  resolveReleasePath,
  type ServeUpdateHandle,
} from '../../../scripts/serve-update-lib.mjs';

const APK_BODY = Buffer.from('0123456789abcdefghijklmnopqrstuvwxyz'); // 36 bytes
const APK_SHA = createHash('sha256').update(APK_BODY).digest('hex');

const CHANGELOG = `# Changelog

## [Unreleased]

## [1.2.4] - 2026-12-14

### Added
- Background work keeps running.

## [1.2.3] - 2026-12-14

### Added
- Preserved enhanced versions.
`;

describe('parseRangeHeader', () => {
  it('parses bounded, open-ended, and suffix ranges', () => {
    expect(parseRangeHeader('bytes=0-9', 100)).toEqual({ start: 0, end: 9 });
    expect(parseRangeHeader('bytes=90-', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRangeHeader('bytes=-10', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRangeHeader('bytes=-200', 100)).toEqual({ start: 0, end: 99 });
  });

  it('clamps an end past the last byte', () => {
    expect(parseRangeHeader('bytes=90-999', 100)).toEqual({ start: 90, end: 99 });
  });

  it('reports unsatisfiable ranges', () => {
    expect(parseRangeHeader('bytes=100-', 100)).toBe('unsatisfiable');
    expect(parseRangeHeader('bytes=100-200', 100)).toBe('unsatisfiable');
    expect(parseRangeHeader('bytes=-0', 100)).toBe('unsatisfiable');
    expect(parseRangeHeader('bytes=5-3', 100)).toBe('unsatisfiable');
    expect(parseRangeHeader('bytes=0-', 0)).toBe('unsatisfiable');
  });

  it('ignores missing, malformed, and multi-range headers', () => {
    expect(parseRangeHeader(undefined, 100)).toBeNull();
    expect(parseRangeHeader('', 100)).toBeNull();
    expect(parseRangeHeader('banana', 100)).toBeNull();
    expect(parseRangeHeader('bytes=0-9,20-29', 100)).toBeNull();
    expect(parseRangeHeader('items=0-9', 100)).toBeNull();
  });
});

describe('filename / manifest helpers', () => {
  it('parses version from PVVault-<name>-<code>.apk', () => {
    expect(parseApkFilename('PVVault-1.2.4-15.apk')).toEqual({ versionName: '1.2.4', versionCode: 15 });
    expect(parseApkFilename('PVVault-1.0.1-2.apk')).toEqual({ versionName: '1.0.1', versionCode: 2 });
    expect(parseApkFilename('random.apk')).toBeNull();
  });

  it('picks the highest code, newest mtime on ties, honoring an exact pin', () => {
    const c = [
      { file: 'PVVault-1.0.0-1.apk', code: 1, size: 1, mtime: 10 },
      { file: 'PVVault-1.2.4-15.apk', code: 15, size: 1, mtime: 5 },
      { file: 'PVVault-1.2.4b-15.apk', code: 15, size: 1, mtime: 20 },
    ];
    expect(pickApkCandidate(c)?.file).toBe('PVVault-1.2.4b-15.apk');
    expect(pickApkCandidate(c, 1)?.file).toBe('PVVault-1.0.0-1.apk');
    expect(pickApkCandidate([], 0)).toBeNull();
  });

  it('rejects unsafe release filenames and traversal', () => {
    expect(isSafeReleaseFilename('PVVault-1.2.4-15.apk')).toBe(true);
    for (const bad of ['../x.apk', 'a/b.apk', 'a\\b.apk', '..', 'x.txt', '']) {
      expect(isSafeReleaseFilename(bad)).toBe(false);
      expect(resolveReleasePath('/tmp/updates', bad)).toBeNull();
    }
    expect(resolveReleasePath('/tmp/updates', 'PVVault-1.2.4-15.apk')).toBe(
      path.join('/tmp/updates', 'releases', 'PVVault-1.2.4-15.apk'),
    );
  });

  it('builds a manifest with sha256, sizeBytes, and changelog notes', () => {
    const m = buildManifest({
      apk: { file: 'PVVault-1.2.4-15.apk', code: 15, size: APK_BODY.length, mtime: 1 },
      digest: APK_SHA,
      baseUrl: 'https://host.example/pvvault',
      changelogText: CHANGELOG,
    });
    expect(m).toMatchObject({
      versionCode: 15,
      versionName: '1.2.4',
      apkUrl: 'https://host.example/pvvault/releases/PVVault-1.2.4-15.apk',
      sha256: APK_SHA,
      sizeBytes: APK_BODY.length,
      minSupportedVersionCode: 1,
      mandatory: false,
    });
    expect(m.notes).toContain('Background work keeps running.');
    expect(m.notes).not.toContain('Preserved enhanced versions.');
  });

  it('prefers explicit --notes over the changelog', () => {
    const m = buildManifest({
      apk: { file: 'PVVault-1.2.4-15.apk', code: 15, size: 1, mtime: 1 },
      digest: APK_SHA,
      baseUrl: 'https://h/x',
      notes: 'explicit',
      changelogText: CHANGELOG,
    });
    expect(m.notes).toBe('explicit');
  });

  it('falls back to generic notes when the version is not in the changelog', () => {
    expect(extractChangelogNotes(CHANGELOG, '9.9.9')).toBe('');
    const m = buildManifest({
      apk: { file: 'PVVault-9.9.9-99.apk', code: 99, size: 1, mtime: 1 },
      digest: APK_SHA,
      baseUrl: 'https://h/x',
      changelogText: CHANGELOG,
    });
    expect(m.notes).toBe('Release 9.9.9 (build 99)');
  });
});

describe('serve-update HTTP server', () => {
  let dir: string;
  let handle: ServeUpdateHandle;
  let base: string;

  async function start() {
    handle = createServeUpdateServer({
      dir,
      baseUrl: 'https://host.example/pvvault',
      changelogPath: path.join(dir, 'CHANGELOG.md'),
      watch: false,
    });
    const port = await new Promise<number>((resolve) =>
      handle.server.listen(0, '127.0.0.1', () => resolve((handle.server.address() as AddressInfo).port)),
    );
    base = `http://127.0.0.1:${port}`;
  }

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'pvvault-updates-'));
    await mkdir(path.join(dir, 'releases'), { recursive: true });
    await writeFile(path.join(dir, 'CHANGELOG.md'), CHANGELOG);
    await writeFile(path.join(dir, 'releases', 'PVVault-1.2.4-15.apk'), APK_BODY);
    await start();
  });

  afterEach(async () => {
    await handle.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('serves /update.json with sha256/sizeBytes and changelog notes, no-store', async () => {
    const res = await fetch(`${base}/update.json`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const manifest = await res.json();
    expect(manifest.sha256).toBe(APK_SHA);
    expect(manifest.sizeBytes).toBe(APK_BODY.length);
    expect(manifest.versionName).toBe('1.2.4');
    expect(manifest.notes).toContain('Background work keeps running.');
    // Persisted manifest matches what was served (atomic write).
    const onDisk = JSON.parse(await readFile(path.join(dir, 'update.json'), 'utf8'));
    expect(onDisk).toEqual(manifest);
  });

  it('serves a full GET and HEAD for the APK', async () => {
    const res = await fetch(`${base}/releases/PVVault-1.2.4-15.apk`);
    expect(res.status).toBe(200);
    expect(res.headers.get('accept-ranges')).toBe('bytes');
    expect(res.headers.get('content-length')).toBe(String(APK_BODY.length));
    expect(Buffer.from(await res.arrayBuffer())).toEqual(APK_BODY);

    const head = await fetch(`${base}/releases/PVVault-1.2.4-15.apk`, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.headers.get('content-length')).toBe(String(APK_BODY.length));
    expect(await head.text()).toBe('');
  });

  it('answers Range: bytes=0-9 with 206 and Content-Range', async () => {
    const res = await fetch(`${base}/releases/PVVault-1.2.4-15.apk`, { headers: { Range: 'bytes=0-9' } });
    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe(`bytes 0-9/${APK_BODY.length}`);
    expect(res.headers.get('content-length')).toBe('10');
    expect(await res.text()).toBe('0123456789');

    const suffix = await fetch(`${base}/releases/PVVault-1.2.4-15.apk`, { headers: { Range: 'bytes=-4' } });
    expect(suffix.status).toBe(206);
    expect(await suffix.text()).toBe(APK_BODY.subarray(-4).toString());
  });

  it('answers unsatisfiable ranges with 416', async () => {
    const res = await fetch(`${base}/releases/PVVault-1.2.4-15.apk`, {
      headers: { Range: `bytes=${APK_BODY.length}-` },
    });
    expect(res.status).toBe(416);
    expect(res.headers.get('content-range')).toBe(`bytes */${APK_BODY.length}`);
  });

  it('returns 404 for traversal, unknown releases, and unknown paths', async () => {
    for (const p of [
      '/releases/..%2Fupdate.json',
      '/releases/%2e%2e%2Fsecret.apk',
      '/releases/PVVault-9.9.9-99.apk',
      '/nope',
    ]) {
      const res = await fetch(`${base}${p}`);
      expect(res.status, p).toBe(404);
    }
  });

  it('refreshes dynamically when a newer APK appears, keeping the old one servable', async () => {
    const before = await (await fetch(`${base}/update.json`)).json();
    expect(before.versionCode).toBe(15);

    const newer = Buffer.from('newer-apk-body-v2');
    await writeFile(path.join(dir, 'releases', 'PVVault-1.2.5-16.apk'), newer);

    const after = await (await fetch(`${base}/update.json`)).json();
    expect(after.versionCode).toBe(16);
    expect(after.versionName).toBe('1.2.5');
    expect(after.sha256).toBe(createHash('sha256').update(newer).digest('hex'));
    expect(after.notes).toBe('Release 1.2.5 (build 16)'); // not in changelog fixture

    // Rollback target: the previous APK is still served by name.
    const old = await fetch(`${base}/releases/PVVault-1.2.4-15.apk`);
    expect(old.status).toBe(200);
    expect(Buffer.from(await old.arrayBuffer())).toEqual(APK_BODY);
  });

  it('serves 503 on /update.json before any APK exists, then recovers', async () => {
    const emptyDir = await mkdtemp(path.join(tmpdir(), 'pvvault-empty-'));
    const empty = createServeUpdateServer({ dir: emptyDir, baseUrl: 'https://h/x', watch: false });
    const port = await new Promise<number>((resolve) =>
      empty.server.listen(0, '127.0.0.1', () => resolve((empty.server.address() as AddressInfo).port)),
    );
    try {
      const res = await fetch(`http://127.0.0.1:${port}/update.json`);
      expect(res.status).toBe(503);
      await mkdir(path.join(emptyDir, 'releases'), { recursive: true });
      await writeFile(path.join(emptyDir, 'releases', 'PVVault-1.0.0-1.apk'), APK_BODY);
      const ok = await fetch(`http://127.0.0.1:${port}/update.json`);
      expect(ok.status).toBe(200);
      expect((await ok.json()).versionCode).toBe(1);
    } finally {
      await empty.close();
      await rm(emptyDir, { recursive: true, force: true });
    }
  });
});
