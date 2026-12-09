/**
 * Self-contained EXIF reader (JPEG / PNG / WebP, and anything else that embeds a
 * TIFF block such as HEIC `mdat`). No dependencies, Hermes-safe, and it returns
 * every tag it understands so the UI can show the full metadata.
 */

export type ExifValue = string | number;
export type ExifRecord = Record<string, ExifValue>;

const IFD0_TAGS: Record<number, string> = {
  0x0100: 'ImageWidth',
  0x0101: 'ImageHeight',
  0x0102: 'BitsPerSample',
  0x0103: 'Compression',
  0x0106: 'PhotometricInterpretation',
  0x010e: 'ImageDescription',
  0x010f: 'Make',
  0x0110: 'Model',
  0x0112: 'Orientation',
  0x0115: 'SamplesPerPixel',
  0x011a: 'XResolution',
  0x011b: 'YResolution',
  0x011c: 'PlanarConfiguration',
  0x0128: 'ResolutionUnit',
  0x0131: 'Software',
  0x0132: 'DateTime',
  0x013b: 'Artist',
  0x013e: 'WhitePoint',
  0x013f: 'PrimaryChromaticities',
  0x0213: 'YCbCrPositioning',
  0x8298: 'Copyright',
  0x8769: 'ExifIFDPointer',
  0x8825: 'GPSInfoIFDPointer',
  0x9c9b: 'XPTitle',
  0x9c9c: 'XPComment',
  0x9c9d: 'XPAuthor',
  0x9c9e: 'XPKeywords',
  0x9c9f: 'XPSubject',
};

const EXIF_TAGS: Record<number, string> = {
  0x829a: 'ExposureTime',
  0x829d: 'FNumber',
  0x8822: 'ExposureProgram',
  0x8827: 'ISO',
  0x8828: 'OECF',
  0x8830: 'SensitivityType',
  0x8831: 'StandardOutputSensitivity',
  0x8832: 'RecommendedExposureIndex',
  0x9000: 'ExifVersion',
  0x9003: 'DateTimeOriginal',
  0x9004: 'DateTimeDigitized',
  0x9010: 'OffsetTime',
  0x9011: 'OffsetTimeOriginal',
  0x9101: 'ComponentsConfiguration',
  0x9102: 'CompressedBitsPerPixel',
  0x9201: 'ShutterSpeedValue',
  0x9202: 'ApertureValue',
  0x9203: 'BrightnessValue',
  0x9204: 'ExposureCompensation',
  0x9205: 'MaxApertureValue',
  0x9206: 'SubjectDistance',
  0x9207: 'MeteringMode',
  0x9208: 'LightSource',
  0x9209: 'Flash',
  0x920a: 'FocalLength',
  0x9214: 'SubjectArea',
  0x927c: 'MakerNote',
  0x9286: 'UserComment',
  0x9290: 'SubSecTime',
  0x9291: 'SubSecTimeOriginal',
  0x9292: 'SubSecTimeDigitized',
  0xa000: 'FlashpixVersion',
  0xa001: 'ColorSpace',
  0xa002: 'PixelXDimension',
  0xa003: 'PixelYDimension',
  0xa004: 'RelatedSoundFile',
  0xa005: 'InteroperabilityIFDPointer',
  0xa20e: 'FocalPlaneXResolution',
  0xa20f: 'FocalPlaneYResolution',
  0xa210: 'FocalPlaneResolutionUnit',
  0xa214: 'SubjectLocation',
  0xa215: 'ExposureIndex',
  0xa217: 'SensingMethod',
  0xa300: 'FileSource',
  0xa301: 'SceneType',
  0xa401: 'CustomRendered',
  0xa402: 'ExposureMode',
  0xa403: 'WhiteBalance',
  0xa404: 'DigitalZoomRatio',
  0xa405: 'FocalLengthIn35mmFormat',
  0xa406: 'SceneCaptureType',
  0xa407: 'GainControl',
  0xa408: 'Contrast',
  0xa409: 'Saturation',
  0xa40a: 'Sharpness',
  0xa40c: 'SubjectDistanceRange',
  0xa420: 'ImageUniqueID',
  0xa430: 'CameraOwnerName',
  0xa431: 'BodySerialNumber',
  0xa432: 'LensSpecification',
  0xa433: 'LensMake',
  0xa434: 'LensModel',
  0xa435: 'LensSerialNumber',
};

const GPS_TAGS: Record<number, string> = {
  0x0000: 'GPSVersionID',
  0x0001: 'GPSLatitudeRef',
  0x0002: 'GPSLatitude',
  0x0003: 'GPSLongitudeRef',
  0x0004: 'GPSLongitude',
  0x0005: 'GPSAltitudeRef',
  0x0006: 'GPSAltitude',
  0x0007: 'GPSTimeStamp',
  0x0008: 'GPSSatellites',
  0x0009: 'GPSStatus',
  0x000a: 'GPSMeasureMode',
  0x000b: 'GPSDOP',
  0x000c: 'GPSSpeedRef',
  0x000d: 'GPSSpeed',
  0x0010: 'GPSImgDirectionRef',
  0x0011: 'GPSImgDirection',
  0x001d: 'GPSDateStamp',
};

const TYPE_SIZE: Record<number, number> = {
  1: 1, // BYTE
  2: 1, // ASCII
  3: 2, // SHORT
  4: 4, // LONG
  5: 8, // RATIONAL
  6: 1, // SBYTE
  7: 1, // UNDEFINED
  8: 2, // SSHORT
  9: 4, // SLONG
  10: 8, // SRATIONAL
  11: 4, // FLOAT
  12: 8, // DOUBLE
};

interface Entry {
  tag: number;
  type: number;
  count: number;
  /** numeric components (rationals split into num, den, …) */
  nums: number[];
  /** ASCII string when type === 2 */
  text: string | null;
}

/** Locates the embedded TIFF block (after `Exif\0\0`, a PNG `eXIf` chunk, or at byte 0). */
function findTiff(b: Uint8Array): number | null {
  if (b.length > 8) {
    if (b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a && b[3] === 0x00) return 0; // little-endian
    if (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0x00 && b[3] === 0x2a) return 0; // big-endian
  }
  for (let i = 0; i + 6 < b.length; i++) {
    if (b[i] === 0x45 && b[i + 1] === 0x78 && b[i + 2] === 0x69 && b[i + 3] === 0x66 && b[i + 4] === 0x00 && b[i + 5] === 0x00) {
      return i + 6;
    }
  }
  for (let i = 0; i + 8 < b.length; i++) {
    if (b[i] === 0x65 && b[i + 1] === 0x58 && b[i + 2] === 0x49 && b[i + 3] === 0x66) {
      return i + 4; // PNG eXIf chunk: length(4) + 'eXIf'(4) + data
    }
  }
  return null;
}

function parseEntries(b: Uint8Array, tiff: number, ifdOffset: number): Entry[] {
  const le = b[tiff] === 0x49;
  const u16 = (o: number) => (le ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1]);
  const u32 = (o: number) =>
    (le
      ? b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)
      : (b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;

  const base = tiff + ifdOffset;
  if (base + 2 > b.length) return [];
  const count = u16(base);
  const out: Entry[] = [];
  for (let i = 0; i < count; i++) {
    const e = base + 2 + i * 12;
    if (e + 12 > b.length) break;
    const tag = u16(e);
    const type = u16(e + 2);
    const n = u32(e + 4);
    if (n > 4096) continue; // sanity guard
    const size = TYPE_SIZE[type];
    if (!size) continue;
    const total = size * n;
    const valueOffset = total <= 4 ? e + 8 : tiff + u32(e + 8);
    if (valueOffset < 0 || valueOffset + total > b.length) continue;

    let text: string | null = null;
    const nums: number[] = [];
    if (type === 2) {
      let s = '';
      for (let k = 0; k < n; k++) {
        const c = b[valueOffset + k];
        if (c === 0) break;
        s += String.fromCharCode(c);
      }
      text = s.trim();
    } else if (type === 5 || type === 10) {
      for (let k = 0; k < n; k++) {
        const num = (le ? u32(valueOffset + k * 8) : u32(valueOffset + k * 8)) | 0;
        const den = u32(valueOffset + k * 8 + 4);
        nums.push(den === 0 ? 0 : num / den);
      }
    } else if (type === 3 || type === 8) {
      for (let k = 0; k < n; k++) nums.push(u16(valueOffset + k * 2));
    } else if (type === 4 || type === 9) {
      for (let k = 0; k < n; k++) nums.push(u32(valueOffset + k * 4));
    } else if (type === 7) {
      // UNDEFINED: often printable ASCII (ExifVersion, FlashpixVersion, …)
      let printable = n > 0;
      let s = '';
      for (let k = 0; k < n; k++) {
        const c = b[valueOffset + k];
        if (c < 32 || c > 126) {
          printable = false;
          break;
        }
        s += String.fromCharCode(c);
      }
      if (printable) text = s;
      else for (let k = 0; k < n; k++) nums.push(b[valueOffset + k]);
    } else {
      for (let k = 0; k < n; k++) nums.push(b[valueOffset + k]);
    }
    out.push({ tag, type, count: n, nums, text });
  }
  return out;
}

function formatNums(nums: number[]): ExifValue {
  if (nums.length === 0) return '';
  if (nums.length === 1) return nums[0];
  return nums.map((n) => (Number.isInteger(n) ? String(n) : n.toFixed(4))).join(', ');
}

function dms(nums: number[], ref?: string): number | null {
  if (nums.length < 3) return null;
  const [d, m, s] = nums;
  const value = d + m / 60 + s / 3600;
  const sign = (ref ?? '').toUpperCase();
  return sign === 'S' || sign === 'W' ? -value : value;
}

/** Parses the EXIF/TIFF block out of raw image bytes. Returns null when absent. */
export function parseExif(b: Uint8Array): ExifRecord | null {
  const tiff = findTiff(b);
  if (tiff == null || tiff + 8 > b.length) return null;
  const le = b[tiff] === 0x49;
  const u32 = (o: number) =>
    (le
      ? b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)
      : (b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;

  const out: ExifRecord = {};
  const put = (name: string | undefined, entry: Entry) => {
    if (!name) return;
    if (entry.text != null) out[name] = entry.text;
    else out[name] = formatNums(entry.nums);
  };

  try {
    const ifd0Offset = u32(tiff + 4);
    const ifd0 = parseEntries(b, tiff, ifd0Offset);
    let exifOffset = 0;
    let gpsOffset = 0;
    for (const e of ifd0) {
      put(IFD0_TAGS[e.tag], e);
      if (e.tag === 0x8769) exifOffset = e.nums[0] ?? 0;
      if (e.tag === 0x8825) gpsOffset = e.nums[0] ?? 0;
    }

    if (exifOffset) {
      for (const e of parseEntries(b, tiff, exifOffset)) put(EXIF_TAGS[e.tag], e);
    }

    if (gpsOffset) {
      const gps = parseEntries(b, tiff, gpsOffset);
      const byTag = new Map(gps.map((e) => [e.tag, e]));
      for (const e of gps) put(GPS_TAGS[e.tag], e);
      const lat = byTag.get(0x0002);
      const latRef = byTag.get(0x0001)?.text ?? undefined;
      const lon = byTag.get(0x0004);
      const lonRef = byTag.get(0x0003)?.text ?? undefined;
      const latDec = lat ? dms(lat.nums, latRef) : null;
      const lonDec = lon ? dms(lon.nums, lonRef) : null;
      if (latDec != null) out.latitude = Number(latDec.toFixed(6));
      if (lonDec != null) out.longitude = Number(lonDec.toFixed(6));
      const alt = byTag.get(0x0006);
      const altRef = byTag.get(0x0005)?.nums[0] ?? 0;
      if (alt && alt.nums[0] != null) {
        out.GPSAltitude = altRef === 1 ? -alt.nums[0] : alt.nums[0];
      }
    }
  } catch {
    return Object.keys(out).length > 0 ? out : null;
  }

  return Object.keys(out).length > 0 ? out : null;
}

/** Best-effort pixel dimensions from EXIF (for formats the header parser can't read). */
export function exifDimensions(exif: ExifRecord): { width: number; height: number } | null {
  const w = Number(exif.ExifImageWidth ?? exif.PixelXDimension ?? exif.ImageWidth);
  const h = Number(exif.ExifImageHeight ?? exif.PixelYDimension ?? exif.ImageHeight);
  return Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 ? { width: w, height: h } : null;
}

/** `YYYY:MM:DD HH:MM:SS` (EXIF) → ms epoch. */
export function parseExifDate(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const m = value.match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m;
  const t = new Date(
    Number(y),
    Number(mo) - 1,
    Number(d),
    Number(h),
    Number(mi),
    Number(s)
  ).getTime();
  return Number.isFinite(t) ? t : null;
}
