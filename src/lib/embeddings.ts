import { Buffer } from 'buffer';
import jpeg from 'jpeg-js';
import { Asset } from 'expo-asset';
import { ImageManipulator } from 'expo-image-manipulator';
import { loadTensorflowModel, type TensorflowModel } from 'react-native-fast-tflite';
import { mediaFileFor } from './vault';
import {
  getDb,
  setEmbedding,
  getImageEmbeddings,
  getImageEmbeddingCoverage,
} from './db';
import { updateKeepAlive, withKeepAlive } from './background-keepalive';
import { waitForMemoryHeadroom } from './memory-limiter';
import type { VaultItem } from './types';

/**
 * k-NN similarity engine.
 *
 * Model: MobileNetV2 ImageNet feature vector, 1280-d, converted to TFLite
 * (fp16, 4.5MB). Input: 224x224x3 float32 NHWC, ImageNet-normalized.
 * Embeddings are L2-normalized at compute time, stored as BLOBs in the
 * encrypted DB. Cosine similarity = plain dot product afterwards.
 *
 * k-NN usage: user picks a source image; every other image is ranked by
 * cosine similarity to the source vector. Source can be switched any time.
 */

// eslint-disable-next-line @typescript-eslint/no-require-imports -- Metro asset resolution requires require()
const MODEL_ASSET = require('../../assets/models/mobilenet_v2_fv.tflite');
const IMG_SIZE = 224;
const EMBED_DIM = 1280;
const IMAGENET_MEAN = [0.485, 0.456, 0.406];
const IMAGENET_STD = [0.229, 0.224, 0.225];

let modelPromise: Promise<TensorflowModel> | null = null;

/**
 * Event-loop turn that does NOT depend on JS timers — setTimeout callbacks
 * hang while the Android activity is paused (RN 0.86 stall bug), which used
 * to wedge the indexing loop mid-pass. setImmediate is driven by the native
 * module loop and survives backgrounding.
 */
function yieldToUI(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof setImmediate === 'function') setImmediate(resolve);
    else setTimeout(resolve, 0);
  });
}

/**
 * Resolves the bundled .tflite to a real file:// path. fast-tflite's native
 * AssetLoader rejects the bare resource name that Image.resolveAssetSource
 * returns in RELEASE builds (java.net.MalformedURLException: no protocol),
 * so we materialize the asset via expo-asset and pass an explicit { url }.
 */
async function resolveModelSource(): Promise<{ url: string }> {
  const asset = Asset.fromModule(MODEL_ASSET);
  if (!asset.downloaded || !asset.localUri) {
    await asset.downloadAsync();
  }
  const url = asset.localUri ?? asset.uri;
  if (!url.startsWith('file://')) {
    // Belt and braces: never hand the native loader a protocol-less string.
    throw new Error(`Model asset URI is not a file:// path: ${url}`);
  }
  return { url };
}

function getModel(): Promise<TensorflowModel> {
  if (!modelPromise) {
    modelPromise = resolveModelSource()
      .then((source) => loadTensorflowModel(source, []))
      .catch((e) => {
        modelPromise = null;
        throw e;
      });
  }
  return modelPromise;
}

export async function isModelReady(): Promise<boolean> {
  try {
    await getModel();
    return true;
  } catch {
    return false;
  }
}

/** Decrypt → resize → decode → normalize → run → L2-normalized Float32Array */
export async function computeEmbedding(item: VaultItem): Promise<Float32Array | null> {
  if (item.type !== 'image') return null;
  const model = await getModel();

  const media = mediaFileFor(item);
  if (!media.exists) return null;
  const plainUri = media.uri;

  // Resize to 224x224 (slight aspect distortion is fine for similarity)
  const rendered = await ImageManipulator.manipulate(plainUri)
    .resize({ width: IMG_SIZE, height: IMG_SIZE })
    .renderAsync();
  const saved = await rendered.saveAsync({ compress: 0.9 });

  const fileBytes = await fetch(saved.uri).then((r) => r.bytes());
  const raw = jpeg.decode(Buffer.from(fileBytes), { useTArray: true, formatAsRGBA: true });
  const { width, height, data } = raw;
  if (width !== IMG_SIZE || height !== IMG_SIZE) {
    // defensive: crop/scale should not drift, bail if it does
    return null;
  }

  const input = new Float32Array(IMG_SIZE * IMG_SIZE * 3);
  let o = 0;
  for (let i = 0; i < width * height; i++) {
    const r = data[i * 4] / 255;
    const g = data[i * 4 + 1] / 255;
    const b = data[i * 4 + 2] / 255;
    input[o++] = (r - IMAGENET_MEAN[0]) / IMAGENET_STD[0];
    input[o++] = (g - IMAGENET_MEAN[1]) / IMAGENET_STD[1];
    input[o++] = (b - IMAGENET_MEAN[2]) / IMAGENET_STD[2];
  }

  const outputs = await model.run([input.buffer as ArrayBuffer]);
  const rawEmbedding = new Float32Array(outputs[0]);
  if (rawEmbedding.length !== EMBED_DIM) {
    console.warn('unexpected embedding dim', rawEmbedding.length);
    return null;
  }

  // L2-normalize so similarity = dot product
  let norm = 0;
  for (let i = 0; i < EMBED_DIM; i++) norm += rawEmbedding[i] * rawEmbedding[i];
  norm = Math.sqrt(norm) || 1;
  const normalized = new Float32Array(EMBED_DIM);
  for (let i = 0; i < EMBED_DIM; i++) normalized[i] = rawEmbedding[i] / norm;
  return normalized;
}

/** Compute + persist the embedding for one item. Non-fatal. */
export async function computeAndStoreEmbedding(item: VaultItem): Promise<boolean> {
  try {
    const embedding = await computeEmbedding(item);
    if (!embedding) return false;
    await setEmbedding(item.id, embedding);
    return true;
  } catch (e) {
    console.warn('embedding failed', item.id, e);
    return false;
  }
}

// ---------- similarity ranking ----------

export interface SimilarityResult {
  /** id -> cosine similarity in [0..1] (normalized vectors) */
  similarity: Map<string, number>;
  /** ordered ids: most similar first; items without embeddings are not included */
  rankedIds: string[];
}

export async function rankBySimilarityTo(source: VaultItem): Promise<SimilarityResult> {
  const db = await getDb();
  const srcRow = await db.getFirstAsync<{ embedding: Uint8Array }>(
    'SELECT embedding FROM items WHERE id = ?',
    [source.id]
  );
  const result: SimilarityResult = { similarity: new Map(), rankedIds: [] };
  if (!srcRow?.embedding) return result;

  const sourceVec = new Float32Array(
    srcRow.embedding.buffer.slice(
      srcRow.embedding.byteOffset,
      srcRow.embedding.byteOffset + srcRow.embedding.byteLength
    )
  );

  const rows = await getImageEmbeddings();
  const scored: { id: string; sim: number }[] = [];
  for (const row of rows) {
    if (row.id === source.id) continue;
    if (!row.embedding || row.embedding.byteLength !== EMBED_DIM * 4) continue;
    const vec = new Float32Array(
      row.embedding.buffer.slice(
        row.embedding.byteOffset,
        row.embedding.byteOffset + row.embedding.byteLength
      )
    );
    let dot = 0;
    for (let i = 0; i < EMBED_DIM; i++) dot += sourceVec[i] * vec[i];
    result.similarity.set(row.id, dot);
    scored.push({ id: row.id, sim: dot });
  }
  scored.sort((a, b) => b.sim - a.sim);
  result.rankedIds = scored.map((s) => s.id);
  return result;
}

// ---------- backfill ----------

let backfillRunning = false;
let backfillCancel = false;

export interface BackfillProgress {
  done: number;
  total: number;
}

export function cancelBackfill(): void {
  backfillCancel = true;
}

/**
 * Computes embeddings for images that don't have one yet.
 * Sequential + yielding so the UI stays responsive. Safe to call repeatedly.
 * Holds the background foreground service for the whole pass so indexing
 * continues after the app is backgrounded (or the screen turns off).
 */
export async function backfillEmbeddings(
  onProgress?: (p: BackfillProgress) => void
): Promise<void> {
  await withKeepAlive('embeddings', { label: 'Indexing images…' }, () =>
    backfillEmbeddingsInner((p) => {
      updateKeepAlive('embeddings', {
        label: 'Indexing images…',
        progress: p.total > 0 ? p.done / p.total : null,
      });
      onProgress?.(p);
    })
  );
}

async function backfillEmbeddingsInner(
  onProgress?: (p: BackfillProgress) => void
): Promise<void> {
  if (backfillRunning) return;
  backfillRunning = true;
  backfillCancel = false;
  try {
    const db = await getDb();
    const pending = await db.getAllAsync<VaultItem>(
      `SELECT id, type, name, file_path, thumb_path, mime, ext, size, width, height,
              duration_ms, date_taken, date_added, content_hash
       FROM items WHERE type = 'image' AND embedding IS NULL ORDER BY date_added ASC`
    );
    const total = pending.length;
    if (total === 0) return;

    let done = 0;
    for (const item of pending) {
      if (backfillCancel) break;
      // Park here while the device is memory-pressured instead of risking
      // an LMK kill mid-sweep (job resumes from DB state regardless).
      await waitForMemoryHeadroom('embeddings');
      await computeAndStoreEmbedding(item);
      done++;
      if (done % 5 === 0 || done === total) {
        onProgress?.({ done, total });
        // yield to UI — setImmediate, NOT setTimeout (timer-stall immune)
        await yieldToUI();
      }
    }
  } finally {
    backfillRunning = false;
    backfillCancel = false;
  }
}

export function isBackfillRunning(): boolean {
  return backfillRunning;
}

export async function embeddingCoverage(): Promise<{ embedded: number; total: number }> {
  return getImageEmbeddingCoverage();
}
