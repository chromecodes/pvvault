/**
 * Reads image dimensions from file headers — no full decode.
 * Supports JPEG, PNG, GIF, WEBP (VP8/VP8L/VP8X). Used to get aspect ratios
 * for ZIP-imported images (the photo picker supplies dimensions itself).
 */

export interface Dims {
  width: number;
  height: number;
}

export function dimsFromBytes(b: Uint8Array): Dims | null {
  if (b.length < 24) return null;
  try {
    // PNG: signature + IHDR at fixed offset (big-endian)
    if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
      return { width: be32(b, 16), height: be32(b, 20) };
    }
    // GIF: 'GIF8' … little-endian at 6/8
    if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) {
      return { width: le16(b, 6), height: le16(b, 8) };
    }
    // WEBP: 'RIFF'……'WEBP'
    if (
      b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
      b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50
    ) {
      return webpDims(b);
    }
    // JPEG: scan for SOF0-3/5-7/9-11/13-15 markers
    if (b[0] === 0xff && b[1] === 0xd8) return jpegDims(b);
  } catch {
    return null;
  }
  return null;
}

function be32(b: Uint8Array, i: number): number {
  return ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
}

function be16(b: Uint8Array, i: number): number {
  return (b[i] << 8) | b[i + 1];
}

function le16(b: Uint8Array, i: number): number {
  return b[i] | (b[i + 1] << 8);
}

function jpegDims(b: Uint8Array): Dims | null {
  let i = 2;
  const len = b.length;
  while (i + 9 < len) {
    if (b[i] !== 0xff) {
      i++;
      continue;
    }
    const marker = b[i + 1];
    // SOF0-3, SOF5-7, SOF9-11, SOF13-15 (skip DHT=0xC4, JPG=0xC8, DAC=0xCC)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: be16(b, i + 5), width: be16(b, i + 7) };
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2; // standalone markers
      continue;
    }
    const segLen = be16(b, i + 2);
    if (segLen < 2) return null;
    i += 2 + segLen;
  }
  return null;
}

function webpDims(b: Uint8Array): Dims | null {
  const fourcc = String.fromCharCode(b[12], b[13], b[14], b[15]);
  if (fourcc === 'VP8X') {
    // canvas size: 24-bit LE minus 1, at offset 24 (w) and 27 (h)
    const w = 1 + (b[24] | (b[25] << 8) | (b[26] << 16));
    const h = 1 + (b[27] | (b[28] << 8) | (b[29] << 16));
    return { width: w, height: h };
  }
  if (fourcc === 'VP8 ') {
    // frame tag at 20; then 3-byte start code 0x9d 0x01 0x2a; then 16-bit LE w/h (14 bits each)
    if (b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) {
      const w = le16(b, 26) & 0x3fff;
      const h = le16(b, 28) & 0x3fff;
      return { width: w, height: h };
    }
    return null;
  }
  if (fourcc === 'VP8L') {
    // signature 0x2f then 14-bit LE width-1 / height-1 packed
    if (b[20] === 0x2f) {
      const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
      const w = (bits & 0x3fff) + 1;
      const h = ((bits >> 14) & 0x3fff) + 1;
      return { width: w, height: h };
    }
    return null;
  }
  return null;
}
