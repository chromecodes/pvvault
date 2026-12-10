export type MediaType = 'image' | 'video';

/** A metadata sidecar file that shared a media file's base name. */
export interface SidecarFile {
  /** Original sidecar file name, e.g. `mwdtr3huguxnyy.info.json` */
  name: string;
  /** Raw text content */
  text: string;
  /** Vault-relative path of the saved copy inside the files dir (null = not kept) */
  path: string | null;
}

/** Everything we extracted about a file at import time. Stored as JSON. */
export interface FileMeta {
  /** Normalized EXIF / camera fields (iPhone, DSLR, screenshots, …) */
  exif?: Record<string, string | number>;
  /** A sidecar file that travelled with the media (same base name) */
  sidecar?: SidecarFile;
  /** Friendly key/value pairs parsed out of a structured sidecar */
  extras?: Record<string, string | number>;
}

export interface VaultItem {
  id: string;
  type: MediaType;
  name: string;
  /** Relative path of encrypted file inside the vault dir */
  file_path: string;
  /** Relative path of encrypted thumbnail inside the vault dir */
  thumb_path: string | null;
  mime: string | null;
  ext: string;
  /** Original (plaintext) size in bytes */
  size: number;
  width: number | null;
  height: number | null;
  /** Video duration in ms */
  duration_ms: number | null;
  /** ms epoch, null if unknown */
  date_taken: number | null;
  /** ms epoch */
  date_added: number;
  content_hash: string;
  /** Folder the item lives in; null = unfiled (visible in Images/Videos tabs) */
  folder_id: string | null;
  /** JSON blob of extracted EXIF + sidecar metadata (see {@link FileMeta}) */
  meta_json: string | null;
  /** 1 = favorited (starred) by the user; 0 = not. Filterable in the gallery. */
  favorite: number;
}

export interface Folder {
  id: string;
  name: string;
  parent_id: string | null;
  created_at: number;
}

export interface ImportProgress {
  done: number;
  total: number;
  current: string;
  phase?: 'extract' | 'encrypt' | 'embed';
}

export interface ImportSummary {
  imported: number;
  skipped: number;
  failed: number;
}

export type StoryFit = 'contain' | 'cover' | 'fill';

export interface Story {
  /** stable hash of the member id set (pins attach to this) */
  key: string;
  title: string;
  /** every image in the cluster (source of truth for re-ordering) */
  members: VaultItem[];
  /** displayed sequence: [ref1 + matches][ref2 + matches]…[remaining] */
  items: VaultItem[];
  /** indices in `items` where a new group begins (reference groups + remaining) */
  groupStarts?: number[];
  pins: string[];
}

export interface DuplicateGroup {
  /** content hash shared by every item in the group */
  hash: string;
  /** two or more identical items, oldest first */
  items: VaultItem[];
}

export interface DuplicateSummary {
  /** number of hash groups with >1 item */
  groups: number;
  /** redundant copies (all but one per group) */
  items: number;
  /** bytes reclaimable by keeping one per group */
  bytes: number;
}

export interface VaultBackupData {
  version: number;
  exportedAt: number;
  items: VaultItem[];
  folders: Folder[];
  settings: { key: string; value: string }[];
  storyPins: { key: string; item_id: string; pos: number }[];
  storyOrders: { key: string; order_json: string }[];
}

export type SortField = 'dateAdded' | 'dateTaken' | 'name' | 'size';
export type SortDir = 'asc' | 'desc';
export type ViewMode = 'grid' | 'list';
/** Cell shape for grid browsing; masonry = mixed-ratio packed grid */
export type GridStyle = 'masonry' | 'square' | 'portrait' | 'landscape';
