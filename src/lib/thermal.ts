import { requireNativeModule } from 'expo';

/**
 * Thermal pacing sensor (v1.2). The native module is optional at runtime:
 * if the build doesn't include it (or a read fails), every read reports
 * "unavailable" and the runner falls back to plain yields — graceful, never
 * a crash. Reads are cheap (one PowerManager call + one sticky broadcast).
 */

export interface ThermalReading {
  /** Headroom to SEVERE, 0..1 usable band; null = unavailable. */
  headroom: number | null;
  /** °C; null = unavailable. */
  batteryTempC: number | null;
  /** Raw PowerManager.getCurrentThermalStatus(); -1 = unavailable. */
  thermalStatus: number;
}

const UNAVAILABLE: ThermalReading = { headroom: null, batteryTempC: null, thermalStatus: -1 };

let native: { readThermalAsync(): Promise<Record<string, unknown>> } | null | undefined;

function getNative() {
  if (native === undefined) {
    try {
      // Resolves only when the local module ships in this build.
      native = requireNativeModule('ThermalPacing') as { readThermalAsync(): Promise<Record<string, unknown>> };
    } catch {
      native = null;
    }
  }
  return native;
}

export async function readThermal(): Promise<ThermalReading> {
  const mod = getNative();
  if (!mod) return UNAVAILABLE;
  try {
    const raw = await mod.readThermalAsync();
    const headroom = typeof raw.headroom === 'number' ? raw.headroom : null;
    const batteryTempC = typeof raw.batteryTempC === 'number' ? raw.batteryTempC : null;
    const thermalStatus = typeof raw.thermalStatus === 'number' ? raw.thermalStatus : -1;
    return { headroom, batteryTempC, thermalStatus };
  } catch {
    return UNAVAILABLE;
  }
}
