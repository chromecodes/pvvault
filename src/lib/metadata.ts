import { exifDimensions, parseExif, parseExifDate, type ExifRecord } from './exif';
import type { FileMeta } from './types';

/**
 * File metadata extraction.
 *
 * - **EXIF** via the local {@link parseExif} reader (no dependency): camera/phone
 *   info, exposure, GPS and dimensions, for JPEG / PNG / WebP / HEIC.
 * - **Sidecars**: files that travel with a media file and share its base name
 *   (`photo.info.json`, `photo.txt`, `photo.xmp`, …). Their full contents are
 *   flattened into key/value pairs and kept with the item.
 */

export { exifDimensions };
export type { ExifRecord };

export interface ExifResult {
  exif: ExifRecord;
  /** ms epoch from DateTimeOriginal / DateTimeDigitized / DateTime, when present */
  dateTaken: number | null;
}

/** Parses EXIF from raw image bytes. Returns null when there is none. */
export async function extractExif(bytes: Uint8Array): Promise<ExifResult | null> {
  try {
    const exif = parseExif(bytes);
    if (!exif) return null;
    const dateTaken =
      parseExifDate(exif.DateTimeOriginal) ??
      parseExifDate(exif.DateTimeDigitized) ??
      parseExifDate(exif.DateTime) ??
      null;
    return { exif, dateTaken };
  } catch (e) {
    console.warn('exif parse failed', e);
    return null;
  }
}

/** Extensions that mark a file as a metadata sidecar rather than media. */
const META_EXTS = new Set([
  'json',
  'txt',
  'xmp',
  'yaml',
  'yml',
  'caption',
  'prompt',
  'md',
  'info',
  'metadata',
]);

export function isSidecarName(name: string): boolean {
  const dot = name.lastIndexOf('.');
  if (dot < 0) return false;
  return META_EXTS.has(name.slice(dot + 1).toLowerCase());
}

/**
 * The base name of a sidecar: strips metadata extensions repeatedly so
 * `mwdtr3huguxnyy.info.json` and `mwdtr3huguxnyy.txt` both yield
 * `mwdtr3huguxnyy` and match the media file's base name.
 */
export function sidecarBase(name: string): string {
  let n = name;
  for (;;) {
    const dot = n.lastIndexOf('.');
    if (dot <= 0) break;
    if (!META_EXTS.has(n.slice(dot + 1).toLowerCase())) break;
    n = n.slice(0, dot);
  }
  return n;
}

export function baseName(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

export interface SidecarResult {
  extras: Record<string, string | number>;
  /** ms epoch from `meta.date` / `date` / `timestamp`, when present */
  dateTaken: number | null;
}

/** Friendly labels for common metadata keys. */
const PREFERRED: [string, string][] = [
  ['info.prompt', 'Prompt'],
  ['prompt', 'Prompt'],
  ['info.negativePrompt', 'Negative prompt'],
  ['negativeprompt', 'Negative prompt'],
  ['negative_prompt', 'Negative prompt'],
  ['info.seed', 'Seed'],
  ['seed', 'Seed'],
  ['info.guidanceScale', 'Guidance'],
  ['guidancescale', 'Guidance'],
  ['guidance_scale', 'Guidance'],
  ['info.steps', 'Steps'],
  ['steps', 'Steps'],
  ['info.sampler', 'Sampler'],
  ['sampler', 'Sampler'],
  ['info.model', 'Model'],
  ['model', 'Model'],
  ['info.id', 'Source ID'],
  ['meta.id', 'Source ID'],
  ['id', 'Source ID'],
  ['meta.rating', 'Rating'],
  ['rating', 'Rating'],
  ['mime', 'Original MIME'],
  ['meta.date', 'Date'],
  ['date', 'Date'],
];

/**
 * Parses a text/JSON sidecar. JSON is flattened fully (every leaf becomes a
 * key/value), with friendly labels for well-known generation fields.
 */
export function parseSidecar(name: string, text: string): SidecarResult {
  const extras: Record<string, string | number> = {};
  let dateTaken: number | null = null;
  const trimmed = text.trim();
  const looksJson = name.toLowerCase().endsWith('.json') || trimmed.startsWith('{');

  if (!looksJson) {
    // Plain text: keep it as a single readable value.
    if (trimmed) extras['Text'] = trimmed;
    return { extras, dateTaken };
  }

  let obj: unknown;
  try {
    obj = JSON.parse(trimmed);
  } catch {
    if (trimmed) extras['Text'] = trimmed;
    return { extras, dateTaken };
  }
  if (!obj || typeof obj !== 'object') return { extras, dateTaken };

  const flat: Record<string, string | number> = {};
  const walk = (o: Record<string, unknown>, prefix: string) => {
    for (const [k, v] of Object.entries(o)) {
      const key = prefix ? `${prefix}.${k}` : k;
      if (v && typeof v === 'object' && !Array.isArray(v)) walk(v as Record<string, unknown>, key);
      else if (typeof v === 'string' || typeof v === 'number') flat[key] = v;
      else if (typeof v === 'boolean') flat[key] = v ? 'true' : 'false';
    }
  };
  walk(obj as Record<string, unknown>, '');

  const preferred = new Map(PREFERRED);
  for (const [key, value] of Object.entries(flat)) {
    if (value === '') continue;
    const label = preferred.get(key) ?? preferred.get(key.toLowerCase()) ?? key;
    if (extras[label] === undefined) extras[label] = value;
  }

  const meta = (obj as Record<string, unknown>).meta;
  const rawDate =
    (meta && typeof meta === 'object' ? (meta as Record<string, unknown>).date : undefined) ??
    (obj as Record<string, unknown>).date ??
    (obj as Record<string, unknown>).timestamp;
  const n = typeof rawDate === 'string' ? Number(rawDate) : rawDate;
  if (typeof n === 'number' && Number.isFinite(n) && n > 0) {
    dateTaken = n < 1e12 ? n * 1000 : n; // seconds vs ms
  }

  return { extras, dateTaken };
}

/** Reads and JSON-parses an item's stored metadata blob. */
export function parseFileMeta(metaJson: string | null | undefined): FileMeta | null {
  if (!metaJson) return null;
  try {
    const parsed = JSON.parse(metaJson);
    return parsed && typeof parsed === 'object' ? (parsed as FileMeta) : null;
  } catch {
    return null;
  }
}
