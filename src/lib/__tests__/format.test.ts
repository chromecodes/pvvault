import { describe, expect, it } from 'vitest';
import { formatBytes, formatDate, formatDuration } from '../format';

describe('formatBytes', () => {
  it('formats sizes', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatBytes(-1)).toBe('—');
  });
});

describe('formatDuration', () => {
  it('formats minutes/seconds and hours', () => {
    expect(formatDuration(0)).toBe('');
    expect(formatDuration(65_000)).toBe('1:05');
    expect(formatDuration(3_725_000)).toBe('1:02:05');
  });
});

describe('formatDate', () => {
  it('formats a timestamp', () => {
    const ms = new Date(2024, 4, 1, 12, 34).getTime();
    expect(formatDate(ms)).toBe('May 1, 2024 12:34');
    expect(formatDate(null)).toBe('—');
  });
});
