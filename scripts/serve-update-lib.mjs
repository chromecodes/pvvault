/**
 * Testable core of scripts/serve-update.mjs (Node stdlib only).
 *
 * Pure helpers (range parsing, APK filename parsing, changelog notes, safe
 * release paths, manifest building) plus createServeUpdateServer(), which
 * owns the dynamic manifest state: it re-scans releases/ on fs.watch events,
 * on SIGHUP (wired by the CLI), and via a cheap stat-signature check on each
 * /update.json request, coalescing concurrent refreshes through one promise
 * chain and rewriting update.json atomically.
 */
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, readFile, stat, writeFile, rename } from 'node:fs/promises';
import { watch } from 'node:fs';
import path from 'node:path';

export const APK_MIME = 'application/vnd.android.package-archive';

/**
 * Parse a single-range `Range` header against a file size.
 * Returns:
 *  - { start, end }   inclusive byte range to serve with 206
 *  - 'unsatisfiable'  valid range syntax that cannot be satisfied (416)
 *  - null             no header / malformed / multi-range -> ignore (200)
 */
export function parseRangeHeader(header, size) {
  if (typeof header !== 'string' || !header.trim()) return null;
  if (size === 0) {
    // Any syntactically valid range on an empty file is unsatisfiable;
    // anything else is simply ignored.
    return /^bytes=\d*-\d*$/.test(header.trim()) ? 'unsatisfiable' : null;
  }
  const m = header.trim().match(/^bytes=(\d*)-(\d*)$/);
  if (!m) return null; // malformed, multi-range, or another unit: ignore
  const [, startStr, endStr] = m;
  if (startStr === '' && endStr === '') return null;

  if (startStr === '') {
    // Suffix range: last N bytes.
    const suffix = Number(endStr);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return 'unsatisfiable';
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }

  const start = Number(startStr);
  if (!Number.isSafeInteger(start) || start >= size) return 'unsatisfiable';
  let end = endStr === '' ? size - 1 : Number(endStr);
  if (!Number.isSafeInteger(end) || end < start) return 'unsatisfiable';
  end = Math.min(end, size - 1);
  return { start, end };
}

/** Parse `PVVault-1.2.4-15.apk` -> { versionName: '1.2.4', versionCode: 15 }. */
export function parseApkFilename(file) {
  const m = typeof file === 'string' ? file.match(/^(.*)-(\d+)\.apk$/) : null;
  if (!m) return null;
  const versionName = m[1].replace(/^PVVault-/, '') || '1.0.0';
  return { versionName, versionCode: Number(m[2]) };
}

/** Highest versionCode wins; newest mtime breaks ties. Exact pin if present. */
export function pickApkCandidate(candidates, wantedCode = 0) {
  if (!candidates || candidates.length === 0) return null;
  if (wantedCode > 0) {
    const exact = candidates.find((c) => c.code === wantedCode);
    if (exact) return exact;
  }
  return [...candidates].sort((a, b) => b.code - a.code || b.mtime - a.mtime)[0];
}

export function isSafeReleaseFilename(name) {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    name.endsWith('.apk') &&
    !name.includes('/') &&
    !name.includes('\\') &&
    !name.includes('\0') &&
    name !== '.' &&
    name !== '..' &&
    path.basename(name) === name
  );
}

/** Resolve a requested release name inside <dir>/releases, or null if unsafe. */
export function resolveReleasePath(dir, requested) {
  if (!isSafeReleaseFilename(requested)) return null;
  const releasesDir = path.resolve(dir, 'releases');
  const resolved = path.resolve(releasesDir, requested);
  if (path.dirname(resolved) !== releasesDir) return null;
  return resolved;
}

/**
 * Extract release notes for `versionName` from CHANGELOG.md text: the body of
 * the `## [<versionName>] ...` section up to the next `## ` heading.
 * Returns '' when the version has no section.
 */
export function extractChangelogNotes(changelogText, versionName) {
  if (!changelogText || !versionName) return '';
  const lines = changelogText.split(/\r?\n/);
  const headingRe = new RegExp(`^##\\s+\\[${escapeRegExp(versionName)}\\]`);
  const start = lines.findIndex((l) => headingRe.test(l));
  if (start === -1) return '';
  const body = [];
  for (let i = start + 1; i < lines.length; i++) {
    if (/^##\s+/.test(lines[i])) break;
    body.push(lines[i]);
  }
  return body.join('\n').trim();
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function buildManifest({ apk, digest, baseUrl, name = '', code = 0, notes = '', minCode = 1, mandatory = false, changelogText = '' }) {
  const parsed = parseApkFilename(apk.file);
  const versionName = name || parsed?.versionName || '1.0.0';
  const versionCode = code > 0 ? code : parsed?.versionCode ?? 1;
  const resolvedNotes =
    notes || extractChangelogNotes(changelogText, versionName) || `Release ${versionName} (build ${versionCode})`;
  return {
    versionCode,
    versionName,
    apkUrl: `${String(baseUrl).replace(/\/$/, '')}/releases/${encodeURIComponent(apk.file)}`,
    sha256: digest,
    sizeBytes: apk.size,
    notes: resolvedNotes,
    minSupportedVersionCode: minCode,
    mandatory,
  };
}

/** List releases/*.apk with parsed versionCode + stat signature. */
export async function scanReleases(dir) {
  const releasesDir = path.join(dir, 'releases');
  let files;
  try {
    files = await readdir(releasesDir);
  } catch {
    return [];
  }
  const candidates = [];
  for (const f of files) {
    if (!isSafeReleaseFilename(f)) continue;
    try {
      const info = await stat(path.join(releasesDir, f));
      if (!info.isFile()) continue;
      candidates.push({ file: f, code: parseApkFilename(f)?.versionCode ?? 0, size: info.size, mtime: info.mtimeMs });
    } catch {
      // Vanished between readdir and stat (mid-publish); next scan sees it.
    }
  }
  return candidates;
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(file)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', () => resolve(hash.digest('hex')))
      .on('error', reject);
  });
}

async function writeManifestAtomic(manifestPath, manifest) {
  const tmp = `${manifestPath}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(tmp, JSON.stringify(manifest, null, 2));
  await rename(tmp, manifestPath);
}

/**
 * Create the update HTTP server (not yet listening).
 *
 * Options: { dir, baseUrl, name, code, notes, minCode, mandatory,
 *            changelogPath, watch = true }
 * Returns { server, refresh, ensureFresh, getManifest, getState, close }.
 * `refresh()` forces a re-scan; `ensureFresh()` only rehashes when the stat
 * signature (picked APK size/mtime + changelog size/mtime + options) changed.
 */
export function createServeUpdateServer(options) {
  const opts = {
    name: '',
    code: 0,
    notes: '',
    minCode: 1,
    mandatory: false,
    changelogPath: '',
    watch: true,
    ...options,
  };
  const releasesDir = path.join(opts.dir, 'releases');
  const manifestPath = path.join(opts.dir, 'update.json');

  let current = null; // { apk, manifest, signature }
  let refreshChain = Promise.resolve();
  const watchers = [];

  async function changelogSignature() {
    if (!opts.changelogPath) return null;
    try {
      const info = await stat(opts.changelogPath);
      return `${info.size}:${info.mtimeMs}`;
    } catch {
      return null;
    }
  }

  async function computeSignature(apk, changelogSig) {
    return JSON.stringify([
      apk?.file ?? '',
      apk?.size ?? 0,
      apk?.mtime ?? 0,
      changelogSig,
      opts.name,
      opts.code,
      opts.notes,
      opts.minCode,
      opts.mandatory,
      opts.baseUrl,
    ]);
  }

  async function doRefresh() {
    const candidates = await scanReleases(opts.dir);
    const apk = pickApkCandidate(candidates, opts.code);
    const changelogSig = await changelogSignature();
    const signature = await computeSignature(apk, changelogSig);
    if (current && signature === current.signature) return current.manifest;

    if (!apk) {
      if (current) return current.manifest; // keep serving last good manifest
      throw new Error(`No .apk files found in ${releasesDir}`);
    }

    let changelogText = '';
    if (opts.changelogPath) {
      try {
        changelogText = await readFile(opts.changelogPath, 'utf8');
      } catch {
        changelogText = '';
      }
    }
    const digest = await sha256File(path.join(releasesDir, apk.file));
    const manifest = buildManifest({ apk, digest, ...opts, changelogText });
    await writeManifestAtomic(manifestPath, manifest);
    current = { apk, manifest, signature };
    return manifest;
  }

  function refresh() {
    refreshChain = refreshChain.then(doRefresh, doRefresh);
    return refreshChain;
  }

  async function ensureFresh() {
    try {
      return await refresh();
    } catch (err) {
      if (current) return current.manifest;
      throw err;
    }
  }

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');

      if (url.pathname === '/update.json') {
        let manifest;
        try {
          manifest = await ensureFresh();
        } catch {
          res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end('No release available yet');
          return;
        }
        const body = JSON.stringify(manifest, null, 2);
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': Buffer.byteLength(body),
          'Cache-Control': 'no-store, max-age=0',
        });
        res.end(req.method === 'HEAD' ? undefined : body);
        return;
      }

      const prefix = '/releases/';
      if (url.pathname.startsWith(prefix)) {
        let requested;
        try {
          requested = decodeURIComponent(url.pathname.slice(prefix.length));
        } catch {
          res.writeHead(404).end('Not found');
          return;
        }
        const filePath = resolveReleasePath(opts.dir, requested);
        if (!filePath) {
          res.writeHead(404).end('Not found');
          return;
        }
        let info;
        try {
          info = await stat(filePath);
        } catch {
          res.writeHead(404).end('Not found');
          return;
        }
        if (!info.isFile()) {
          res.writeHead(404).end('Not found');
          return;
        }

        const headers = {
          'Content-Type': APK_MIME,
          'Cache-Control': 'public, max-age=31536000, immutable',
          'Accept-Ranges': 'bytes',
        };
        const range = parseRangeHeader(req.headers.range, info.size);
        if (range === 'unsatisfiable') {
          res.writeHead(416, { ...headers, 'Content-Range': `bytes */${info.size}`, 'Content-Length': 0 });
          res.end();
          return;
        }
        if (range) {
          res.writeHead(206, {
            ...headers,
            'Content-Range': `bytes ${range.start}-${range.end}/${info.size}`,
            'Content-Length': range.end - range.start + 1,
          });
          if (req.method === 'HEAD') {
            res.end();
            return;
          }
          createReadStream(filePath, { start: range.start, end: range.end })
            .on('error', () => res.destroy())
            .pipe(res);
          return;
        }
        res.writeHead(200, { ...headers, 'Content-Length': info.size });
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        createReadStream(filePath).on('error', () => res.destroy()).pipe(res);
        return;
      }

      res.writeHead(404).end('Not found');
    } catch (err) {
      if (!res.headersSent) res.writeHead(500);
      res.end(String(err?.message ?? err));
    }
  });

  if (opts.watch) {
    let debounce = null;
    const schedule = () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        refresh().catch((err) => console.warn(`[serve-update] refresh failed: ${err?.message ?? err}`));
      }, 150);
    };
    try {
      watchers.push(watch(releasesDir, { persistent: false }, schedule));
    } catch {
      // releases/ may not exist yet; ensureFresh on request still covers it.
    }
    if (opts.changelogPath) {
      try {
        watchers.push(watch(opts.changelogPath, { persistent: false }, schedule));
      } catch {
        // Changelog may not exist yet; request-time check still covers it.
      }
    }
  }

  async function close() {
    for (const w of watchers) w.close();
    await new Promise((resolve) => server.close(() => resolve()));
  }

  return {
    server,
    refresh,
    ensureFresh,
    close,
    getManifest: () => current?.manifest ?? null,
    getState: () => current,
  };
}
