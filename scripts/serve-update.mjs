#!/usr/bin/env node
/**
 * Zero-dependency PVVault update server (Node stdlib only).
 *
 * Serves update.json + the signed release APK for the in-app standalone APK
 * updater over local Wi-Fi (`http://<lan-ip>:PORT`) or Tailscale
 * (`tailscale serve --bg --set-path /pvvault http://127.0.0.1:PORT`).
 *
 * Usage:
 *   node scripts/serve-update.mjs [--dir <updateDir>] [--port 8787]
 *                                  [--base-url https://host.ts.net/pvvault]
 *                                  [--name "1.0.1"] [--code 2] [--notes "..."]
 *                                  [--min-code 1] [--mandatory]
 *
 * The update dir holds `releases/*.apk`; update.json is regenerated on every
 * start (atomically) from the newest APK with --code, or the highest
 * `<name>-<code>.apk` present.
 */
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, stat, writeFile, rename, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { networkInterfaces } from 'node:os';
import path from 'node:path';

function parseArgs(argv) {
  const args = {
    dir: path.join(homedir(), 'pvvault-updates'),
    port: 8787,
    baseUrl: '',
    name: '',
    code: 0,
    notes: '',
    minCode: 1,
    mandatory: false,
  };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    const next = () => argv[++i];
    if (k === '--dir') args.dir = next();
    else if (k === '--port') args.port = Number(next());
    else if (k === '--base-url') args.baseUrl = next().replace(/\/$/, '');
    else if (k === '--name') args.name = next();
    else if (k === '--code') args.code = Number(next());
    else if (k === '--notes') args.notes = next();
    else if (k === '--min-code') args.minCode = Number(next());
    else if (k === '--mandatory') args.mandatory = true;
    else if (k === '--help' || k === '-h') {
      console.log('See header comment in scripts/serve-update.mjs');
      process.exit(0);
    }
  }
  return args;
}

async function pickApk(dir, wantedCode) {
  const releasesDir = path.join(dir, 'releases');
  await mkdir(releasesDir, { recursive: true });
  const candidates = [];
  for (const f of await readdir(releasesDir)) {
    if (!f.endsWith('.apk')) continue;
    const m = f.match(/-(\d+)\.apk$/);
    const code = m ? Number(m[1]) : 0;
    const info = await stat(path.join(releasesDir, f));
    candidates.push({ file: f, code, size: info.size, mtime: info.mtimeMs });
  }
  if (candidates.length === 0) throw new Error(`No .apk files found in ${releasesDir}`);
  if (wantedCode > 0) {
    const exact = candidates.find((c) => c.code === wantedCode);
    if (exact) return exact;
    console.warn(`No APK with versionCode ${wantedCode}; falling back to newest.`);
  }
  candidates.sort((a, b) => b.code - a.code || b.mtime - a.mtime);
  return candidates[0];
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

function localAddresses() {
  const out = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const ni of list ?? []) {
      if (ni.family === 'IPv4' && !ni.internal) out.push(ni.address);
    }
  }
  return out;
}

const MIME = {
  '.json': 'application/json; charset=utf-8',
  '.apk': 'application/vnd.android.package-archive',
};

async function main() {
  const args = parseArgs(process.argv);
  await mkdir(args.dir, { recursive: true });

  const apk = await pickApk(args.dir, args.code);
  const apkName = apk.file.replace(/-(\d+)\.apk$/, (_, code) => `-${code}.apk`);
  const digest = await sha256File(path.join(args.dir, 'releases', apk.file));
  const nameMatch = apk.file.match(/^(.*)-(\d+)\.apk$/);
  const versionName = args.name || nameMatch?.[1]?.replace(/^PVVault-/, '') || '1.0.0';
  const versionCode = args.code > 0 ? args.code : nameMatch ? Number(nameMatch[2]) : 1;
  const base = args.baseUrl || `http://${localAddresses()[0] ?? '0.0.0.0'}:${args.port}`;

  const manifest = {
    versionCode,
    versionName,
    apkUrl: `${base}/releases/${encodeURIComponent(apk.file)}`,
    sha256: digest,
    sizeBytes: apk.size,
    notes: args.notes || `Release ${versionName} (build ${versionCode})`,
    minSupportedVersionCode: args.minCode,
    mandatory: args.mandatory,
  };

  // Atomic manifest write: clients never read a partially written update.json.
  const manifestPath = path.join(args.dir, 'update.json');
  await writeFile(`${manifestPath}.tmp`, JSON.stringify(manifest, null, 2));
  await rename(`${manifestPath}.tmp`, manifestPath);

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (url.pathname === '/update.json') {
        res.writeHead(200, {
          'Content-Type': MIME['.json'],
          'Cache-Control': 'no-store, max-age=0',
        });
        res.end(await writeFile2read(manifestPath));
        return;
      }
      const releasesPrefix = '/releases/';
      if (url.pathname.startsWith(releasesPrefix)) {
        const requested = decodeURIComponent(url.pathname.slice(releasesPrefix.length));
        if (requested !== apk.file || requested.includes('/') || requested.includes('..')) {
          res.writeHead(404).end('Not found');
          return;
        }
        const filePath = path.join(args.dir, 'releases', requested);
        res.writeHead(200, {
          'Content-Type': MIME['.apk'],
          'Content-Length': apk.size,
          'Cache-Control': 'public, max-age=31536000, immutable',
          'Accept-Ranges': 'bytes',
        });
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        createReadStream(filePath).on('error', () => res.destroy()).pipe(res);
        return;
      }
      res.writeHead(404).end('Not found');
    } catch (err) {
      res.writeHead(500).end(String(err?.message ?? err));
    }
  });

  async function writeFile2read(p) {
    const { readFile } = await import('node:fs/promises');
    return readFile(p);
  }

  server.listen(args.port, '0.0.0.0', () => {
    const ips = localAddresses();
    console.log(`Serving ${args.dir}`);
    console.log(`  update.json : ${base}/update.json`);
    console.log(`  APK         : releases/${apk.file} (versionCode ${versionCode}, sha256 ${digest.slice(0, 12)}…)`);
    console.log(`  Bind        : 0.0.0.0:${args.port}`);
    for (const ip of ips) console.log(`  LAN URL     : http://${ip}:${args.port}/update.json`);
    console.log('For Tailscale: tailscale serve --bg --set-path /pvvault http://127.0.0.1:' + args.port);
    console.log('Then set extra.updateManifestUrl to https://<node>.<tailnet>.ts.net/pvvault/update.json');
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
