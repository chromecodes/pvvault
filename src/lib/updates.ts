export interface UpdateStatus {
  enabled: boolean;
  runtimeVersion: string | null;
}

export interface UpdateCheckResult extends UpdateStatus {
  available: boolean;
  message: string;
}

/**
 * OTA update support (EAS Update). Kept behind a dynamic import so the app still
 * runs in dev clients / environments where the native module is unavailable.
 */
async function updatesModule(): Promise<typeof import('expo-updates') | null> {
  try {
    return await import('expo-updates');
  } catch {
    return null;
  }
}

export async function getUpdateStatus(): Promise<UpdateStatus> {
  const Updates = await updatesModule();
  if (!Updates) return { enabled: false, runtimeVersion: null };
  return {
    enabled: !!Updates.isEnabled,
    runtimeVersion: Updates.runtimeVersion ?? null,
  };
}

/** Checks the configured update channel for a newer JS/assets bundle. */
export async function checkForAppUpdate(): Promise<UpdateCheckResult> {
  const Updates = await updatesModule();
  if (!Updates || !Updates.isEnabled) {
    return {
      enabled: false,
      runtimeVersion: null,
      available: false,
      message: 'OTA updates are not configured for this build.',
    };
  }
  const check = await Updates.checkForUpdateAsync();
  return {
    enabled: true,
    runtimeVersion: Updates.runtimeVersion ?? null,
    available: check.isAvailable,
    message: check.isAvailable ? 'A new update is ready to download.' : 'You’re up to date.',
  };
}

/** Downloads the available bundle and restarts the app into it. */
export async function downloadAndApplyAppUpdate(): Promise<void> {
  const Updates = await updatesModule();
  if (!Updates || !Updates.isEnabled) {
    throw new Error('OTA updates are not configured for this build.');
  }
  await Updates.fetchUpdateAsync();
  await Updates.reloadAsync();
}
