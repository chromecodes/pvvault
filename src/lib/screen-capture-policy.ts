/**
 * User-controlled screen-capture protection (1.2.7).
 *
 * Pure policy helper — no native imports — so the fail-closed rules are
 * unit-testable. The native side (`expo-screen-capture`) is injected by the
 * caller as a minimal API shape.
 *
 * The `vault-policy` key is shared by every caller so the imperative
 * prevent/allow calls cannot conflict with each other (SDK 58: a different key
 * would create a second ownership that `allowScreenCaptureAsync` would not
 * clear).
 */

export const CAPTURE_POLICY_KEY = 'vault-policy';

/** Persisted KV shape ('1' protected, '0' capture allowed). */
export type CapturePrefValue = '1' | '0';

/** Native surface of `expo-screen-capture` used by the policy. */
export interface CapturePolicyApi {
  preventScreenCaptureAsync(key?: string): Promise<void>;
  allowScreenCaptureAsync(key?: string): Promise<void>;
}

/**
 * Fail-closed parse: only an explicit `'0'` allows capture. Missing, empty,
 * `'1'`, or corrupt values mean protected.
 */
export function parseCapturePref(value: string | null | undefined): boolean {
  return value !== '0';
}

export function serializeCapturePref(protectedOn: boolean): CapturePrefValue {
  return protectedOn ? '1' : '0';
}

export interface CaptureApplyResult {
  /** Whether the requested native operation succeeded. */
  ok: boolean;
  /** The only trustworthy protection state after this call. */
  protected: boolean;
}

/**
 * Applies the policy natively. On success `protected` mirrors `allowCapture`
 * (inverted); on a native failure it resolves with `ok: false` and
 * `protected: true` — the caller must keep the secure state and must not
 * persist a less-secure value. (ON→OFF failed: capture is still blocked —
 * fail closed. OFF→ON failed: prevention is reapplied, still fail closed.)
 */
export async function applyCapturePolicy(
  allowCapture: boolean,
  api: CapturePolicyApi,
  key: string = CAPTURE_POLICY_KEY
): Promise<CaptureApplyResult> {
  try {
    if (allowCapture) {
      await api.allowScreenCaptureAsync(key);
      return { ok: true, protected: false };
    }
    await api.preventScreenCaptureAsync(key);
    return { ok: true, protected: true };
  } catch {
    return { ok: false, protected: true };
  }
}
