export interface RangeResult {
  start: number;
  end: number;
}
export type ParsedRange = RangeResult | 'unsatisfiable' | null;

export interface ApkCandidate {
  file: string;
  code: number;
  size: number;
  mtime: number;
}

export interface ApkManifest {
  versionCode: number;
  versionName: string;
  apkUrl: string;
  sha256: string;
  sizeBytes: number;
  notes: string;
  minSupportedVersionCode: number;
  mandatory: boolean;
}

export const APK_MIME: string;

export function parseRangeHeader(header: string | undefined, size: number): ParsedRange;
export function parseApkFilename(file: string): { versionName: string; versionCode: number } | null;
export function pickApkCandidate(candidates: ApkCandidate[], wantedCode?: number): ApkCandidate | null;
export function isSafeReleaseFilename(name: string): boolean;
export function resolveReleasePath(dir: string, requested: string): string | null;
export function extractChangelogNotes(changelogText: string, versionName: string): string;
export function buildManifest(opts: {
  apk: ApkCandidate;
  digest: string;
  baseUrl: string;
  name?: string;
  code?: number;
  notes?: string;
  minCode?: number;
  mandatory?: boolean;
  changelogText?: string;
}): ApkManifest;
export function scanReleases(dir: string): Promise<ApkCandidate[]>;

export interface ServeUpdateOptions {
  dir: string;
  baseUrl: string;
  name?: string;
  code?: number;
  notes?: string;
  minCode?: number;
  mandatory?: boolean;
  changelogPath?: string;
  watch?: boolean;
}

export interface ServeUpdateHandle {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  server: any;
  refresh: () => Promise<ApkManifest>;
  ensureFresh: () => Promise<ApkManifest>;
  close: () => Promise<void>;
  getManifest: () => ApkManifest | null;
  getState: () => { apk: ApkCandidate; manifest: ApkManifest; signature: string } | null;
}

export function createServeUpdateServer(options: ServeUpdateOptions): ServeUpdateHandle;
