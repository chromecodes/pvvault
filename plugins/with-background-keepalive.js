const { AndroidConfig, withAndroidManifest } = require('expo/config-plugins');

const SERVICE_NAME = 'expo.modules.backgroundkeepalive.KeepAliveService';
const PERMISSIONS = [
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_DATA_SYNC',
  'android.permission.WAKE_LOCK',
  'android.permission.POST_NOTIFICATIONS',
];

/**
 * Declares the background-work foreground service (dataSync type) in the app
 * manifest. The service class ships in the local `background-keepalive`
 * module; this plugin makes the app-manifest declaration survive
 * `expo prebuild` (CNG) exactly like the committed android/ tree.
 */
function withBackgroundKeepAlive(config) {
  return withAndroidManifest(config, (cfg) => {
    const results = cfg.modResults;
    for (const permission of PERMISSIONS) {
      AndroidConfig.Permissions.ensurePermission(results, permission);
    }

    const app = results.manifest.application?.[0];
    if (app) {
      const services = app.service ?? [];
      const exists = services.some((s) => s.$?.['android:name'] === SERVICE_NAME);
      if (!exists) {
        services.push({
          $: {
            'android:name': SERVICE_NAME,
            'android:exported': 'false',
            'android:foregroundServiceType': 'dataSync',
          },
        });
      }
      app.service = services;
    }
    return cfg;
  });
}

module.exports = withBackgroundKeepAlive;
