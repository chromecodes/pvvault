# Data model

`src/lib/db.ts` — SQLCipher-encrypted SQLite. `DB_VERSION = 9`. Migrations run
sequentially from `PRAGMA user_version`.

## Tables

### `items`
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID |
| `type` | TEXT | `image` \| `video` |
| `name` | TEXT | original file name |
| `file_path` | TEXT | `<id>.<ext>` inside `vault/files` |
| `thumb_path` | TEXT | `<id>.th.jpg` inside `vault/thumbs` |
| `mime` | TEXT | |
| `ext` | TEXT | |
| `size` | INTEGER | original bytes |
| `width` / `height` | INTEGER | pixels |
| `duration_ms` | INTEGER | videos |
| `date_taken` | INTEGER | ms epoch (EXIF or sidecar) |
| `date_added` | INTEGER | ms epoch |
| `content_hash` | TEXT | SHA-256 of bytes → **duplicate grouping** (non-unique since v8) |
| `embedding` | BLOB | 1280-d L2-normalized float32 (images) |
| `folder_id` | TEXT | null = unfiled |
| `meta_json` | TEXT | JSON `FileMeta` (EXIF + sidecar) |

Indexes: `idx_items_type_date(type, date_added)`, `idx_items_hash(content_hash)`,
`idx_items_folder(folder_id)`.

### `folders`
`id` PK · `name` · `parent_id` (null = root) · `created_at`. Index on `parent_id`.

### `settings`
`key` PK · `value` (strings). Backs all UI prefs.

### `story_pins`
`key` + `item_id` composite PK · `pos`. Ordered reference frames per story.

### `story_orders`
`key` PK · `order_json` (JSON array of item ids). Manual story order.

### `story_merges`
`item_id` PK · `group_id`. Members the user merged into one story — clustering
unions any clusters that share a `group_id`, so a merge survives rebuilds and
threshold changes (`group_id` = the merged story's key).

## Migrations

| Version | Change |
|---|---|
| 1 | `items` + `settings`, unique hash index |
| 2 | `items.embedding` (BLOB) |
| 3 | `folders` + `items.folder_id` |
| 4 | (legacy) files migrated from AES to plaintext by `migrateEncryptedFilesToPlain` |
| 5 | `story_pins` |
| 6 | `story_orders` |
| 7 | `items.meta_json` |
| 8 | hash index made **non-unique** (duplicates kept on import) |
| 9 | `story_merges` (persistent story merges) |

## TypeScript types

`src/lib/types.ts`:
- `VaultItem` — a media row (see table above).
- `Folder`.
- `Story` — `{ key, title, members, items, groupStarts?, pins }`.
- `FileMeta` — `{ exif?, sidecar?, extras? }`; `SidecarFile` — `{ name, text, path }`.
- `DuplicateGroup` / `DuplicateSummary`.
- `VaultBackupData` — `{ version, exportedAt, items, folders, settings, storyPins, storyOrders }`.
- `ImportProgress` / `ImportSummary`, `GridStyle`, `ViewMode`, `MediaType`, `SortField`, `SortDir`, `StoryFit`.

## Storage layout

```
<app documents>/pvvault/
  files/<id>.<ext>            original media bytes
  files/<id>.meta.<ext>       saved sidecar (metadata file)
  thumbs/<id>.th.jpg          thumbnail
<cache>/
  stories/<key>.mp4           rendered story videos
  zip-import/ · backup/ · migration/   transient
```

## Conventions

- All queries go through `db.ts`; `ITEM_COLUMNS` is the canonical item projection —
  keep it in sync with `VaultItem` and `insertItem`/`restoreBackupData`.
- `dataVersion` (in `useVaultStore`) is bumped by `bump()` after any mutation; every
  list/query hook re-reads on it.
- Settings are strings; parse/validate on load in `loadPrefs()`.
