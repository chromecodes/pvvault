export type MediaType = 'image' | 'video';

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
  phase?: 'extract' | 'encrypt';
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
  /** ordered: pins first, then nearest-neighbor chain */
  items: VaultItem[];
  pins: string[];
}

export type SortField = 'dateAdded' | 'dateTaken' | 'name' | 'size';
export type SortDir = 'asc' | 'desc';
export type ViewMode = 'grid' | 'list';
/** Cell shape for grid browsing; masonry = mixed-ratio packed grid */
export type GridStyle = 'masonry' | 'square' | 'portrait' | 'landscape';
