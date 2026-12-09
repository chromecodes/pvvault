const fs = require('fs');
const path = require('path');
const {
  AndroidConfig,
  withAndroidManifest,
  withDangerousMod,
  withPlugins,
} = require('expo/config-plugins');

const REQUEST_INSTALL_PACKAGES = 'android.permission.REQUEST_INSTALL_PACKAGES';
const NETWORK_SECURITY_CONFIG_NAME = 'network_security_config';

/**
 * Extracts a cleartext update hostname only when an explicit http:// URL is configured.
 * Production builds (empty or https://) return null so cleartext stays disabled everywhere.
 */
function resolveCleartextUpdateHost(config) {
  const rawUrl = (
    process.env.PVVAULT_UPDATE_MANIFEST_URL ||
    config.extra?.updateManifestUrl ||
    ''
  ).trim();
  if (!rawUrl.startsWith('http://')) {
    return null;
  }

  try {
    const parsed = new URL(rawUrl);
    return parsed.hostname || null;
  } catch {
    return null;
  }
}

function escapeXml(value) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildNetworkSecurityConfigXml(cleartextHost) {
  const domainBlock = cleartextHost
    ? `\n  <domain-config cleartextTrafficPermitted="true">\n    <domain includeSubdomains="false">${escapeXml(cleartextHost)}</domain>\n  </domain-config>`
    : '';

  return `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="false">
    <trust-anchors>
      <certificates src="system" />
    </trust-anchors>
  </base-config>${domainBlock}
</network-security-config>
`;
}

/**
 * Hardens AndroidManifest.xml:
 * - Disables Android auto-backup (android:allowBackup="false")
 * - Binds android:networkSecurityConfig="@xml/network_security_config"
 * - Ensures REQUEST_INSTALL_PACKAGES is declared for self-hosted APK updates
 */
function withVaultSecurityManifest(config) {
  return withAndroidManifest(config, (cfg) => {
    const app = cfg.modResults.manifest.application?.[0];
    if (app && app.$) {
      app.$['android:allowBackup'] = 'false';
      app.$['android:networkSecurityConfig'] = `@xml/${NETWORK_SECURITY_CONFIG_NAME}`;
    }

    AndroidConfig.Permissions.ensurePermission(cfg.modResults, REQUEST_INSTALL_PACKAGES);
    return cfg;
  });
}

/**
 * Writes res/xml/network_security_config.xml during prebuild so TLS policy is
 * explicit, version-controlled, and forbids global cleartext traffic.
 */
function withNetworkSecurityConfigXml(config) {
  const cleartextHost = resolveCleartextUpdateHost(config);

  return withDangerousMod(config, [
    'android',
    (cfg) => {
      const xmlDir = path.join(
        cfg.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'res',
        'xml'
      );
      fs.mkdirSync(xmlDir, { recursive: true });
      fs.writeFileSync(
        path.join(xmlDir, `${NETWORK_SECURITY_CONFIG_NAME}.xml`),
        buildNetworkSecurityConfigXml(cleartextHost),
        'utf8'
      );
      return cfg;
    },
  ]);
}

function withVaultSecurity(config) {
  return withPlugins(config, [withVaultSecurityManifest, withNetworkSecurityConfigXml]);
}

module.exports = withVaultSecurity;
