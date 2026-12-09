import { describe, expect, it } from 'vitest';
import { jobStatusLabel, liveRowLabel, liveStatusLabel } from '../queue-labels';

describe('liveStatusLabel (banner)', () => {
  it('shows counts when the total is known', () => {
    expect(liveStatusLabel({ phase: 'encrypt', done: 3, total: 12 })).toBe('Importing 3/12');
  });

  it('falls back to a file counter while the archive is still streaming', () => {
    expect(liveStatusLabel({ phase: 'extract', done: 42, total: 0 })).toBe('Importing · 42 files');
  });

  it('words the embedding pass as indexing', () => {
    expect(liveStatusLabel({ phase: 'embed', done: 4, total: 40 })).toBe('Indexing 4/40');
    expect(liveStatusLabel({ phase: 'embed', done: 0, total: 0 })).toBe('Indexing new items…');
  });
});

describe('liveRowLabel (queue rows)', () => {
  it('shows extraction progress without a total as an extracted counter', () => {
    expect(liveRowLabel({ phase: 'extract', done: 7, total: 0 })).toBe('7 files extracted');
  });

  it('shows extraction progress with a total as a fraction', () => {
    expect(liveRowLabel({ phase: 'extract', done: 2, total: 9 })).toBe('2 / 9 files');
  });

  it('shows encryption progress with both numbers', () => {
    expect(liveRowLabel({ phase: 'encrypt', done: 5, total: 9 })).toBe('Importing 5 / 9 files');
  });
});

describe('jobStatusLabel (finished rows)', () => {
  it('reports added count with failures when present', () => {
    expect(jobStatusLabel({ status: 'done', imported: 12, failed: 1 })).toBe('12 added · 1 failed');
    expect(jobStatusLabel({ status: 'done', imported: 12, failed: 0 })).toBe('12 added');
  });

  it('words terminal statuses plainly', () => {
    expect(jobStatusLabel({ status: 'failed', imported: 0, failed: 3 })).toBe('Import failed');
    expect(jobStatusLabel({ status: 'canceled', imported: 5, failed: 0 })).toBe('Canceled');
    expect(jobStatusLabel({ status: 'running', imported: 0, failed: 0 })).toBe('Importing…');
    expect(jobStatusLabel({ status: 'queued', imported: 0, failed: 0 })).toBe('Waiting');
  });
});
