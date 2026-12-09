import { describe, expect, it } from 'vitest';
import { exifDimensions, parseExif, parseExifDate } from '../exif';

/** Builds a minimal little-endian TIFF: Make/Model (ASCII) + Orientation (SHORT). */
function buildTiff(): Uint8Array {
  const make = 'Apple\0';
  const model = 'iPhone\0';
  const ifdOffset = 8;
  const entryCount = 3;
  const dataStart = ifdOffset + 2 + entryCount * 12 + 4; // header + count + entries + next
  const makeOffset = dataStart;
  const modelOffset = dataStart + make.length;
  const total = modelOffset + model.length;

  const b = new Uint8Array(total);
  const dv = new DataView(b.buffer);
  b[0] = 0x49; // 'I'
  b[1] = 0x49; // 'I'
  dv.setUint16(2, 0x2a, true);
  dv.setUint32(4, ifdOffset, true);
  dv.setUint16(ifdOffset, entryCount, true);

  let e = ifdOffset + 2;
  // Orientation = 1 (inline SHORT)
  dv.setUint16(e, 0x0112, true);
  dv.setUint16(e + 2, 3, true);
  dv.setUint32(e + 4, 1, true);
  dv.setUint16(e + 8, 1, true);
  e += 12;
  // Make
  dv.setUint16(e, 0x010f, true);
  dv.setUint16(e + 2, 2, true);
  dv.setUint32(e + 4, make.length, true);
  dv.setUint32(e + 8, makeOffset, true);
  e += 12;
  // Model
  dv.setUint16(e, 0x0110, true);
  dv.setUint16(e + 2, 2, true);
  dv.setUint32(e + 4, model.length, true);
  dv.setUint32(e + 8, modelOffset, true);

  for (let i = 0; i < make.length; i++) b[makeOffset + i] = make.charCodeAt(i);
  for (let i = 0; i < model.length; i++) b[modelOffset + i] = model.charCodeAt(i);
  return b;
}

describe('parseExif', () => {
  it('reads tags from a TIFF header at offset 0', () => {
    const exif = parseExif(buildTiff());
    expect(exif).not.toBeNull();
    expect(exif?.Make).toBe('Apple');
    expect(exif?.Model).toBe('iPhone');
    expect(exif?.Orientation).toBe(1);
  });

  it('finds an Exif\\0\\0 block inside a JPEG', () => {
    const tiff = buildTiff();
    const jpeg = new Uint8Array(10 + 6 + tiff.length);
    jpeg[0] = 0xff;
    jpeg[1] = 0xd8;
    const marker = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00];
    for (let i = 0; i < 6; i++) jpeg[10 + i] = marker[i];
    jpeg.set(tiff, 16);
    expect(parseExif(jpeg)?.Make).toBe('Apple');
  });

  it('returns null when there is no EXIF', () => {
    expect(parseExif(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))).toBeNull();
  });
});

describe('parseExifDate', () => {
  it('parses EXIF timestamps', () => {
    const t = parseExifDate('2024:05:01 12:34:56');
    expect(t).not.toBeNull();
    expect(new Date(t!).getFullYear()).toBe(2024);
  });
  it('returns null for junk', () => {
    expect(parseExifDate('not a date')).toBeNull();
    expect(parseExifDate(123)).toBeNull();
  });
});

describe('exifDimensions', () => {
  it('reads common dimension tags', () => {
    expect(exifDimensions({ PixelXDimension: 4032, PixelYDimension: 3024 })).toEqual({
      width: 4032,
      height: 3024,
    });
    expect(exifDimensions({ Make: 'Apple' })).toBeNull();
  });
});
