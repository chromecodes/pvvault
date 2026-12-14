#!/usr/bin/env node
/**
 * Zero-dependency PVVault update server (Node stdlib only).
 *
 * Serves update.json + signed release APKs for the in-app standalone APK
 * updater over local Wi-Fi (`http://<lan-ip>:PORT`) or Tailscale
 * (`tailscale serve --bg --set-path /pvvault http://127.0.0.1:PORT`).
 *
 * Usage:
 *   node scripts/serve-update.mjs [--dir <updateDir>] [--port 8787]
 *                                  [--base-url https://host.ts.net/pvvault]
 *                                  [--name "1.0.1"] [--code 2] [--notes "..."]
 *                                  [--min-code 1] [--mandatory]
 *                                  [--changelog <path/to/CHANGELOG.md>]
 *
 * The update dir holds `releases/*.apk`. update.json is (re)generated
 * atomically whenever the picked APK (or the changelog) changes — at
 * startup, on releases/ edits (fs.watch), on SIGHUP, and lazily on
 * /update.json requests — from the highest `<name>-<code>.apk` present,
 * or the exact --code pin when present. Dropping a new APK into releases/
 * is therefore enough; no restart needed. Release notes come from --notes,
 * else the CHANGELOG.md section for the version (see
 * docs/v1.0/deployment-and-updates.md §6.2b), else a generic fallback.
 * `/releases/<file>` honors single HTTP byte ranges (206/416).
 */
import { mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { homedir, networkInterfaces } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServeUpdateServer } from './serve-update-lib.mjs';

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
    changelog: '',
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
    else if (k === '--changelog') args.changelog = next();
    else if (k === '--help' || k === '-h') {
      console.log('See header comment in scripts/serve-update.mjs');
      process.exit(0);
    }
  }
  return args;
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

function defaultChangelogPath(args) {
  if (args.changelog) return path.resolve(args.changelog);
  const inDir = path.join(args.dir, 'CHANGELOG.md');
  if (existsSync(inDir)) return inDir;
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  return path.join(scriptDir, '..', 'CHANGELOG.md');
}

async function main() {
  const args = parseArgs(process.argv);
  await mkdir(path.join(args.dir, 'releases'), { recursive: true });

  const base = args.baseUrl || `http://${localAddresses()[0] ?? '127.0.0.1'}:${args.port}`;
  const handle = createServeUpdateServer({
    dir: args.dir,
    baseUrl: base,
    name: args.name,
    code: args.code,
    notes: args.notes,
    minCode: args.minCode,
    mandatory: args.mandatory,
    changelogPath: defaultChangelogPath(args),
  });

  // Initial scan: hash + atomic manifest write. If no APK is present yet,
  // keep serving (503 on /update.json) so the systemd user service recovers
  // on its own once an APK lands in releases/ instead of crash-looping.
  try {
    await handle.refresh();
  } catch (err) {
    console.warn(`[serve-update] initial scan: ${err?.message ?? err} (will retry on change/request)`);
  }

  process.on('SIGHUP', () => {
    handle
      .refresh()
      .then((m) => console.log(`[serve-update] refreshed after SIGHUP: ${m.apkUrl}`))
      .catch((err) => console.warn(`[serve-update] SIGHUP refresh failed: ${err?.message ?? err}`));
  });

  handle.server.listen(args.port, '0.0.0.0', () => {
    const state = handle.getState();
    console.log(`Serving ${args.dir}`);
    console.log(`  update.json : ${base}/update.json`);
    if (state) {
      const { apk, manifest } = state;
      console.log(
        `  APK         : releases/${apk.file} (versionCode ${manifest.versionCode}, sha256 ${manifest.sha256.slice(0, 12)}…)`,
      );
    } else {
      console.log('  APK         : none yet — drop one into releases/ (503 until then)');
    }
    console.log(`  Bind        : 0.0.0.0:${args.port}`);
    for (const ip of localAddresses()) console.log(`  LAN URL     : http://${ip}:${args.port}/update.json`);
    console.log('For Tailscale: tailscale serve --bg --set-path /pvvault http://127.0.0.1:' + args.port);
    console.log('Then set extra.updateManifestUrl to https://<node>.<tailnet>.ts.net/pvvault/update.json');
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
