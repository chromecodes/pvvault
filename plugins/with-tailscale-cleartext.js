const { withDangerousMod } = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');

/**
 * Permits plain-HTTP cleartext ONLY to the given Tailscale IP literals by adding
 * a <domain-config> to the generated network_security_config.xml. Everything else
 * stays cleartext-forbidden (base-config). Matches the app's own URL policy in
 * src/lib/apk-updates.ts (private hosts may use plain HTTP; everything else HTTPS).
 *
 * <domain> entries in network security config match IP-literal hosts exactly, so we
 * allow-list specific tailnet node IPs via plugin props rather than a CIDR.
 *
 * Usage in app.json:
 *   ["./plugins/with-tailscale-cleartext.js", { "ips": ["100.109.68.0"] }]
 */
const withTailscaleCleartext = (config, props = {}) => {
  const ips = Array.isArray(props.ips) ? props.ips.filter(Boolean) : [];
  return withDangerousMod(config, [
    'android',
    async (mod) => {
      if (ips.length === 0) return mod;
      const xmlPath = path.join(
        mod.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'res',
        'xml',
        'network_security_config.xml'
      );
      if (!fs.existsSync(xmlPath)) return mod;

      let xml = fs.readFileSync(xmlPath, 'utf8');
      const marker = '<!-- tailscale-cleartext:managed -->';
      // Idempotent: strip a previously generated block first.
      xml = xml.replace(new RegExp(`\\s*${marker}[\\s\\S]*?${marker}`), '');

      const domains = ips
        .map((ip) => `        <domain includeSubdomains="false">${ip}</domain>`)
        .join('\n');
      const block = `
    ${marker}
    <domain-config cleartextTrafficPermitted="true">
${domains}
    </domain-config>
    ${marker}`;

      xml = xml.replace('</network-security-config>', `${block}\n</network-security-config>`);
      fs.writeFileSync(xmlPath, xml);
      return mod;
    },
  ]);
};

module.exports = withTailscaleCleartext;
