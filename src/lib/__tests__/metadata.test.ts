import { describe, expect, it } from 'vitest';
import { baseName, isSidecarName, parseFileMeta, parseSidecar, sidecarBase } from '../metadata';

const SAMPLE = JSON.stringify({
  meta: { id: 'mwdtr3huguxnyy', date: 1794504678279, rating: 0, w: 768, h: 768 },
  info: { prompt: 'painterly anime artwork', negativePrompt: '', seed: '1038746186', guidanceScale: '7' },
  mime: 'image/jpeg',
});

describe('sidecar naming', () => {
  it('matches media and sidecar base names', () => {
    expect(sidecarBase('mwdtr3huguxnyy.info.json')).toBe('mwdtr3huguxnyy');
    expect(sidecarBase('mwdtr3huguxnyy.txt')).toBe('mwdtr3huguxnyy');
    expect(baseName('mwdtr3huguxnyy.jpeg')).toBe('mwdtr3huguxnyy');
    expect(isSidecarName('photo.info.json')).toBe(true);
    expect(isSidecarName('photo.xmp')).toBe(true);
    expect(isSidecarName('photo.jpeg')).toBe(false);
  });
});

describe('parseSidecar', () => {
  it('flattens a JSON sidecar into friendly extras + a date', () => {
    const r = parseSidecar('mwdtr3huguxnyy.info.json', SAMPLE);
    expect(r.extras['Source ID']).toBe('mwdtr3huguxnyy');
    expect(r.extras['Seed']).toBe('1038746186');
    expect(r.extras['Guidance']).toBe('7');
    expect(r.extras['Prompt']).toBe('painterly anime artwork');
    expect(r.extras['Original MIME']).toBe('image/jpeg');
    expect(r.extras['meta.w']).toBe(768);
    expect(r.dateTaken).toBe(1794504678279);
  });

  it('keeps plain text as a single value', () => {
    const r = parseSidecar('note.txt', 'hello world');
    expect(r.extras['Text']).toBe('hello world');
  });
});

describe('parseFileMeta', () => {
  it('round-trips a metadata blob', () => {
    expect(parseFileMeta(JSON.stringify({ exif: { Make: 'Apple' } }))?.exif?.Make).toBe('Apple');
    expect(parseFileMeta('not json')).toBeNull();
    expect(parseFileMeta(null)).toBeNull();
  });
});
