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
}

export type SortField = 'dateAdded' | 'dateTaken' | 'name' | 'size';
export type SortDir = 'asc' | 'desc';
export type ViewMode = 'grid' | 'list';
