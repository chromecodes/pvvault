# Security model

PVVault is private-by-default: media never leaves the app sandbox unless the user
explicitly exports it.

## What's protected, and how

| Asset | Protection |
|---|---|
| Media files | Stored in `<app documents>/pvvault/` — invisible to other apps; excluded from Android auto-backup (`allowBackup=false`); protected by the OS app sandbox and device file-based encryption |
| Metadata / embeddings | **SQLCipher-encrypted** SQLite DB; key = the vault master key |
| Master key | 256-bit random, generated on first launch, stored via `expo-secure-store` (hardware-backed Keystore) |
| Screen content | `FLAG_SECURE` via `expo-screen-capture` — no screenshots, blank recents preview |
| Access | **App lock** — biometrics / device passcode on launch and on return from background |
| Backups | Never written by the OS; only user-initiated and passphrase-encrypted |

> Note: media files are **not** individually encrypted. The threat model assumes
> Android's app sandbox + file-based encryption. `crypto.ts` retains AES-256-GCM
> helpers used for the encrypted backup (and the one-time legacy migration).

## Crypto primitives (`src/lib/crypto.ts`)

- **AES-256-GCM** — layout `[IV(12)][ciphertext][tag(16)]`; streaming file
  variant uses 1 MiB chunks and `FileHandle`.
- **SHA-256** — streamed, for content hashing (`sha256File`).
- **scrypt** — `deriveKeyFromPassphrase` (`N=16384, r=8, p=1`) for backups.
- Master key lifecycle: `getMasterKey()` (cached promise → Keystore).

## Encrypted backup format (`src/lib/backup.ts`)

```
file  = "PVVLT1" | salt(16) | AES-256-GCM( zip )
zip   = backup.json  +  files/<…>  +  thumbs/<…>  +  meta/<…>
key   = scrypt(passphrase, salt)
```

- `backup.json` = `VaultBackupData` (items, folders, settings, pins, orders).
- **Restore** verifies the magic, derives the key, decrypts (wrong passphrase →
  auth-tag failure), unzips, writes files, then `INSERT OR REPLACE`s rows.
- The archive is built in memory, guarded to 600 MB for v1.

## Config plugins & manifest

- `plugins/with-vault-security.js` sets `android:allowBackup="false"`.
- `app.json`: `expo-secure-store` (`configureAndroidBackup: true`),
  `expo-sqlite` (`useSQLCipher: true`), `expo-image-picker` (no microphone).

## Guidelines for contributors

- Never write vault data (or decrypted copies) to shared storage or MediaStore.
- Anything persisted must go through SQLCipher or the sandbox; don't add plaintext
  logs of names/paths.
- New native modules must be checked for their permission footprint before adding.
- Keep the **Settings security copy truthful** — it must describe the actual
  implementation.
