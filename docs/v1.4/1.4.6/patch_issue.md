# 1.4.6 — Switch updates to public HTTPS (GitHub Releases): issue

`app.json` previously shipped with a private Tailscale hostname
(`https://hameed-ideapad-gaming-3-15ihu6.tail0b74af.ts.net/pvvault/update.json`)
and a cleartext exception (`extra.cleartextHttpHosts: ["100.109.68.0"]`).

For public users downloading PVVault:
- A private Tailscale node is unreachable.
- Shipping a personal Tailscale hostname/IP exposes operator details.
- Users need a public HTTPS update channel that does not expose the
  operator's machine or allow inbound/SSH access.

Launch-time and foreground-resume auto-checks already exist in
`src/app/_layout.tsx` (calling `checkForApkUpdate()` and surfacing
`<UpdatePromptSheet />`), so no JS logic change is required for automatic
checks on launch.
