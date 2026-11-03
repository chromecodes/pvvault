const { withAndroidManifest } = require('expo/config-plugins');

/**
 * Disables Android auto-backup (cloud backup + device transfer) entirely.
 * A vault must never leave the device through the OS backup system.
 */
function withVaultSecurity(config) {
  return withAndroidManifest(config, (cfg) => {
    const app = cfg.modResults.manifest.application[0];
    if (app && app.$) {
      app.$['android:allowBackup'] = 'false';
    }
    return cfg;
  });
}

module.exports = withVaultSecurity;
