import { describe, expect, it, vi } from 'vitest';
import {
  applyCapturePolicy,
  CAPTURE_POLICY_KEY,
  parseCapturePref,
  serializeCapturePref,
  type CapturePolicyApi,
} from '../screen-capture-policy';

function makeApi(overrides: Partial<CapturePolicyApi> = {}): CapturePolicyApi & {
  calls: string[];
} {
  const calls: string[] = [];
  return {
    calls,
    preventScreenCaptureAsync: vi.fn(async (key?: string) => {
      calls.push(`prevent:${key}`);
    }),
    allowScreenCaptureAsync: vi.fn(async (key?: string) => {
      calls.push(`allow:${key}`);
    }),
    ...overrides,
  };
}

describe('parseCapturePref (fail closed)', () => {
  it('treats missing / null / undefined / empty as protected ON', () => {
    expect(parseCapturePref(null)).toBe(true);
    expect(parseCapturePref(undefined)).toBe(true);
    expect(parseCapturePref('')).toBe(true);
  });

  it("treats '1' and '0' as the user's explicit choice", () => {
    expect(parseCapturePref('1')).toBe(true);
    expect(parseCapturePref('0')).toBe(false);
  });

  it('treats corrupt values as protected ON', () => {
    expect(parseCapturePref('on')).toBe(true);
    expect(parseCapturePref('false')).toBe(true);
    expect(parseCapturePref('0 ') as boolean).toBe(true);
    expect(parseCapturePref('garbage')).toBe(true);
  });
});

describe('serializeCapturePref', () => {
  it('round-trips both states', () => {
    expect(serializeCapturePref(true)).toBe('1');
    expect(serializeCapturePref(false)).toBe('0');
    expect(parseCapturePref(serializeCapturePref(true))).toBe(true);
    expect(parseCapturePref(serializeCapturePref(false))).toBe(false);
  });
});

describe('applyCapturePolicy', () => {
  it('calls prevent with the shared key when protection is requested', async () => {
    const api = makeApi();
    const result = await applyCapturePolicy(false, api);
    expect(result).toEqual({ ok: true, protected: true });
    expect(api.calls).toEqual([`prevent:${CAPTURE_POLICY_KEY}`]);
  });

  it('calls allow with the shared key when capture is allowed', async () => {
    const api = makeApi();
    const result = await applyCapturePolicy(true, api);
    expect(result).toEqual({ ok: true, protected: false });
    expect(api.calls).toEqual([`allow:${CAPTURE_POLICY_KEY}`]);
  });

  it('a failed prevent stays fail-closed (reported protected, ok false)', async () => {
    const api = makeApi({
      preventScreenCaptureAsync: vi.fn(async () => {
        throw new Error('native boom');
      }),
    });
    const result = await applyCapturePolicy(false, api);
    expect(result.ok).toBe(false);
    expect(result.protected).toBe(true);
  });

  it('a failed allow also stays fail-closed — capture is never assumed enabled', async () => {
    const api = makeApi({
      allowScreenCaptureAsync: vi.fn(async () => {
        throw new Error('native boom');
      }),
    });
    const result = await applyCapturePolicy(true, api);
    expect(result.ok).toBe(false);
    expect(result.protected).toBe(true);
  });
});
