import { Buffer } from 'buffer';
import jpeg from 'jpeg-js';
import { Asset } from 'expo-asset';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { File } from 'expo-file-system';
import { loadTensorflowModel, type TfliteModel } from 'react-native-fast-tflite';
import { parseExif } from './exif';
import { diag } from './diag-log';
import { vaultEnhancedDir } from './vault';
import { MODEL_ASSET } from './upscale-model-asset';
import { backgroundDelay } from './background-keepalive';
import {
  BandAccumulator,
  UPSCALE_TILE,
  UPSCALE_TILE_OUT,
  UPSCALE_DEFAULT_MAX_OUTPUT_PIXELS,
  UpscaleAbortedError,
  UpscaleTooLargeError,
  bandOverlapRows,
  checkUpscaleCaps,
  applyOrientation,
  extractTile,
  planTiles,
  tileWeightProfile,
} from './upscale-core';

/**
 * On-device 2× upscaling (Real-ESRGAN x2plus, fp16 TFLite, CPU/XNNPACK).
 *
 * Pipeline per image (v1.2 execution plan §A, locked):
 *   1. Read source bytes → EXIF orientation (jpeg-js strips it — normalize
 *      BEFORE tiling).
 *   2. Decode to RGBA via jpeg-js (non-JPEG sources are transcoded to JPEG
 *      by ImageManipulator first — it cannot encode raw RGBA, only transcode).
 *   3. Tile 192×192 with 8 px overlap; per tile: extract NHWC [0,1] input
 *      (two preallocated Float32Arrays reused across the whole loop), run the
 *      model, clamp to [0,1], linear-blend into the output band.
 *   4. Finalize output rows band-by-band into ONE preallocated RGBA buffer
 *      (≤16 MB for a 4 MP output) — never a full-size float accumulator.
 *   5. Single jpeg-js encode() → `pvvault/enhanced/<id>.x2.jpg`.
 *
 * Safety: input hard cap 8 MP (refused, never attempted), output budget
 * 4 MP by default, `setImmediate` yield between tiles (RN 0.86 timer-stall
 * immune), cooperative cancel via UpscaleAbortedError at tile boundaries.
 * The stored original is never modified — the enhanced version is kept
 * alongside it (since 1.2.3) as a preserved extended version the viewer can
 * toggle, share and export.
 */

/** JPEG quality for the upscaled output. */
const OUTPUT_JPEG_QUALITY = 92;

/**
 * Preserved enhanced versions. Durable (app documents dir, NOT the cache) so
 * they survive restarts, are never swept by the OS, and ride along in vault
 * backups. Files are named `<itemId>.x2.jpg`; existence IS the state.
 */
export const UPSCALED_DIR = vaultEnhancedDir;

/** Where a finished 2× output for an item lives. */
export function upscaledFileFor(itemId: string): File {
  return new File(UPSCALED_DIR, `${itemId}.x2.jpg`);
}

let modelPromise: Promise<TfliteModel> | null = null;

function yieldToUI(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof setImmediate === 'function') setImmediate(resolve);
    else setTimeout(resolve, 0);
  });
}

/**
 * Resolves the bundled .tflite to a real file:// path (fast-tflite's native
 * AssetLoader rejects protocol-less release-build asset URIs — 1.0.4 lesson).
 * CPU/XNNPACK delegate only for 1.2 (locked decision — no android-gpu).
 */
async function resolveModelSource(): Promise<{ url: string }> {
  const asset = Asset.fromModule(MODEL_ASSET);
  if (!asset.downloaded || !asset.localUri) {
    await asset.downloadAsync();
  }
  const url = asset.localUri ?? asset.uri;
  if (!url.startsWith('file://')) {
    throw new Error(`Model asset URI is not a file:// path: ${url}`);
  }
  return { url };
}

function getModel(): Promise<TfliteModel> {
  if (!modelPromise) {
    modelPromise = resolveModelSource()
      .then((source) => loadTensorflowModel(source, []))
      .then((model) => {
        const shape = model.inputs[0]?.shape;
        if (!shape || shape[1] !== UPSCALE_TILE || shape[2] !== UPSCALE_TILE) {
          throw new Error(`Unexpected upscale model input shape: ${JSON.stringify(shape)}`);
        }
        return model;
      })
      .catch((e) => {
        modelPromise = null;
        throw e;
      });
  }
  return modelPromise;
}

/** Fail closed: the viewer hides Enhance entirely when this is false. */
export async function isUpscaleModelReady(): Promise<boolean> {
  try {
    await getModel();
    return true;
  } catch {
    return false;
  }
}

export interface UpscaleProgress {
  /** Tiles completed. */
  tile: number;
  /** Total tiles for this image (plan: show tile COUNTS, not % alone). */
  tiles: number;
}

export interface UpscaleOptions {
  scale?: number;
  /** Vault item id — names the output `pvvault/enhanced/<id>.x2.jpg`. */
  id: string;
  onProgress?: (p: UpscaleProgress) => void;
  /** Cooperative cancel — polled at tile boundaries only. */
  shouldAbort?: () => boolean;
  /** Output pixel budget (default 4 MP → 16 MB RGBA). */
  maxOutputPixels?: number;
  /** Pacing sleep between tiles, ms (thermal pacing, phase 3 runner). */
  tileDelayMs?: number;
  /**
   * Thermal pacing provider between tiles. Returns the delay in ms, or null
   * to STOP until recovery (runner rechecks in 30 s). Phase 3 wires the
   * native headroom module; the default never paces.
   */
  pacing?: () => Promise<number | null>;
}

export interface UpscaleResult {
  uri: string;
  width: number;
  height: number;
  tiles: number;
  durationMs: number;
}

/** Reads bytes for the model input. Non-JPEG sources are transcoded first. */
async function loadDecodableJpegBytes(uri: string): Promise<{ bytes: Uint8Array; transcoded: boolean }> {
  const raw = await fetch(uri).then((r) => r.bytes());
  if (raw.length >= 2 && raw[0] === 0xff && raw[1] === 0xd8) {
    return { bytes: raw, transcoded: false };
  }
  // ImageManipulator bakes EXIF orientation into its output during render,
  // so transcoded sources skip the manual orientation step (orientation=1).
  const rendered = await ImageManipulator.manipulate(uri).renderAsync();
  const saved = await rendered.saveAsync({ compress: 1, format: SaveFormat.JPEG });
  const bytes = await fetch(saved.uri).then((r) => r.bytes());
  diag.info('upscale', 'source transcoded to JPEG', { bytes: bytes.length });
  return { bytes, transcoded: true };
}

/**
 * Runs the full tiled 2× upscale for one image.
 * Throws UpscaleTooLargeError / UpscaleAbortedError; any model error
 * propagates to the caller (fail closed — the viewer keeps the original).
 */
export async function upscaleImage(uri: string, opts: UpscaleOptions): Promise<UpscaleResult> {
  const scale = opts.scale ?? 2;
  if (scale !== 2) throw new Error('Only scale=2 (x2plus model) is supported in 1.2');
  const t0 = Date.now();

  // ---- caps (before any decode — the biggest memory decision) ----
  // Dimensions may be unknown here; the authoritative check runs after the
  // header-less jpeg decode below. This early check uses them when known via
  // a cheap re-decode-free path is not available, so caps run on decoded size.
  const { bytes, transcoded } = await loadDecodableJpegBytes(uri);

  const exif = transcoded ? null : parseExif(bytes);
  const orientation = transcoded ? 1 : Number(exif?.Orientation ?? 1);

  const decoded = jpeg.decode(Buffer.from(bytes), { useTArray: true, formatAsRGBA: true });
  const oriented = applyOrientation(decoded.data as unknown as Uint8Array, decoded.width, decoded.height, orientation);
  const width = oriented.width;
  const height = oriented.height;

  const cap = checkUpscaleCaps(width, height, scale, opts.maxOutputPixels ?? UPSCALE_DEFAULT_MAX_OUTPUT_PIXELS);
  if (!cap.ok) {
    diag.warn('upscale', 'refused by pixel cap', {
      kind: cap.kind,
      width,
      height,
    });
    throw new UpscaleTooLargeError(
      cap.kind,
      cap.kind === 'input'
        ? `Source is ${width}×${height} — too large to enhance`
        : `Output would be ${width * scale}×${height * scale} — over the output budget`
    );
  }

  const model = await getModel();
  const plan = planTiles(width, height);
  const tilesTotal = plan.origins.length;
  diag.info('upscale', 'run start', { id: opts.id, width, height, tiles: tilesTotal });

  // ---- preallocated buffers (reused across the whole loop) ----
  const tileIn = new Float32Array(UPSCALE_TILE * UPSCALE_TILE * 3);
  const tileOut = new Float32Array(UPSCALE_TILE_OUT * UPSCALE_TILE_OUT * 3);
  const outW = plan.outWidth;
  const outH = plan.outHeight;
  const rgba = new Uint8Array(outW * outH * 4); // materialized once — 16 MB @ 4 MP

  let carry: { color: Float32Array; weight: Float32Array; rows: number } | null = null;
  let tile = 0;

  try {
    for (let row = 0; row < plan.rows; row++) {
      // Shared output rows with the NEXT tile row (wider when the plan
      // clamped the last origin — computed per transition, not globally).
      const overlapOut =
        row < plan.rows - 1
          ? bandOverlapRows(plan, row)
          : 0;
      const bandTopOut = plan.origins[row * plan.cols].y * 2;
      const band = new BandAccumulator(outW);
      band.begin(carry?.color ?? null, carry?.weight ?? null, carry?.rows ?? 0);
      carry = null;

      for (let col = 0; col < plan.cols; col++) {
        if (opts.shouldAbort?.()) throw new UpscaleAbortedError();

        const origin = plan.origins[row * plan.cols + col];
        extractTile(oriented.data, width, height, origin.x, origin.y, tileIn);

        const outputs = await model.run([tileIn.buffer as ArrayBuffer]);
        const outBytes = outputs[0];
        if (outBytes.byteLength !== tileOut.byteLength) {
          throw new Error(`Unexpected model output size: ${outBytes.byteLength}`);
        }
        tileOut.set(new Float32Array(outBytes));

        const { rampX, rampY } = tileWeightProfile(plan, col, row);
        const outX = origin.x * 2 - 0; // tile output origin within the band
        const outY = origin.y * 2 - bandTopOut;
        // Crop the tile output to the image bounds (padding regions are
        // outside the final image and simply never finalize).
        const tileOutW = Math.min(UPSCALE_TILE_OUT, outW - origin.x * 2);
        const tileOutH = Math.min(UPSCALE_TILE_OUT, outH - origin.y * 2);
        band.blendTile(tileOut, outX, outY, tileOutW, tileOutH, rampX, rampY);
        tile++;

        opts.onProgress?.({ tile, tiles: tilesTotal });

        // Yield + thermal pacing between tiles — the JS thread never blocks
        // past one tile (RN 0.86 stall-immune path).
        await yieldToUI();
        if (opts.pacing) {
          const delay = await opts.pacing();
          if (delay === null) {
            // Thermal stop: park until recovery (runner rechecks in 30 s).
            while (true) {
              if (opts.shouldAbort?.()) throw new UpscaleAbortedError();
              // Native-pool delay: JS timers stall while backgrounded, which
              // would park the tile loop past the next foreground return.
              await backgroundDelay(30_000);
              const retry = await opts.pacing();
              if (retry !== null) break;
            }
          } else if (delay > 0) {
            await backgroundDelay(delay);
          }
        } else if (opts.tileDelayMs && opts.tileDelayMs > 0) {
          await backgroundDelay(opts.tileDelayMs);
        }
      }

      // Bottom overlap rows flow into the next band; everything above them
      // is final and lands in the RGBA now.
      const validRows = Math.min(band.bandHeight, outH - bandTopOut);
      if (row < plan.rows - 1) {
        carry = band.takeCarry(overlapOut);
        band.finalizeReady(rgba, bandTopOut, overlapOut, validRows, false);
      } else {
        band.finalizeReady(rgba, bandTopOut, 0, validRows, true);
      }
    }

    if (opts.shouldAbort?.()) throw new UpscaleAbortedError();

    // ---- single JPEG encode → cache/upscaled/<id>.x2.jpg ----
    if (!UPSCALED_DIR.exists) UPSCALED_DIR.create({ intermediates: true, idempotent: true });
    const out = jpeg.encode({ data: rgba, width: outW, height: outH }, OUTPUT_JPEG_QUALITY);
    const file = upscaledFileFor(opts.id);
    if (file.exists) file.delete();
    await file.write(new Uint8Array(out.data));

    const durationMs = Date.now() - t0;
    diag.info('upscale', 'run done', {
      id: opts.id,
      tiles: tilesTotal,
      ms: durationMs,
      msPerTile: Math.round(durationMs / tilesTotal),
      out: `${outW}x${outH}`,
    });
    return { uri: file.uri, width: outW, height: outH, tiles: tilesTotal, durationMs };
  } catch (e) {
    if (e instanceof UpscaleAbortedError) {
      diag.info('upscale', 'run aborted', { id: opts.id, tile });
    } else {
      diag.error('upscale', 'run failed', {
        id: opts.id,
        tile,
        error: e instanceof Error ? e.message : String(e),
      });
    }
    throw e;
  }
}

/** True when a finished output already exists (queue skip rule). */
export function upscaledOutputExists(itemId: string): boolean {
  try {
    return upscaledFileFor(itemId).exists;
  } catch {
    return false;
  }
}

/** Deletes one output (best-effort — cache artifacts are disposable). */
export function deleteUpscaledOutput(itemId: string): void {
  try {
    const f = upscaledFileFor(itemId);
    if (f.exists) f.delete();
  } catch {}
}
