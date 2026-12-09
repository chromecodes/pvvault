import { Platform } from 'react-native';
import * as Sharing from 'expo-sharing';
import * as LegacyFileSystem from 'expo-file-system/legacy';
import { buildStoryVideo } from './encoder';
import type { Story, StoryFit } from './types';

export interface StoryExportOpts {
  fps: number;
  fit: StoryFit;
  onProgress?: (p: number) => void;
}

/** A filesystem-safe file name for a story export. */
export function storyExportFileName(story: Story): string {
  const base = story.title.trim().replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '') || 'story';
  const stamp = new Date().toISOString().slice(0, 10);
  return `${base}_${stamp}.mp4`;
}

/** Builds (or returns the cached) MP4 for a story, at the given fps/fit. */
export function prepareStoryVideo(story: Story, opts: StoryExportOpts): Promise<string> {
  return buildStoryVideo(story, {
    fps: opts.fps,
    fit: opts.fit,
    width: 1080,
    height: 1920,
    onProgress: opts.onProgress,
  });
}

/** Opens the system share sheet — the user can save to Files/Drive or send it. */
export async function shareStoryVideo(uri: string, title: string): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error('Sharing is not available on this device');
  }
  await Sharing.shareAsync(uri, {
    mimeType: 'video/mp4',
    dialogTitle: `Export ${title}`,
    UTI: 'public.mpeg-4',
  });
}

/** True when we can write straight into a user-picked folder (Android SAF). */
export function canSaveStoryToFolder(): boolean {
  return Platform.OS === 'android' && !!LegacyFileSystem.StorageAccessFramework;
}

/**
 * Android: ask for a destination folder (Storage Access Framework) and write the
 * MP4 there. Returns the created document URI, or null if the user cancelled.
 */
export async function saveStoryVideoToFolder(uri: string, fileName: string): Promise<string | null> {
  const SAF = LegacyFileSystem.StorageAccessFramework;
  if (Platform.OS !== 'android' || !SAF) return null;

  const permission = await SAF.requestDirectoryPermissionsAsync();
  if (!permission.granted) return null;

  const destination = await SAF.createFileAsync(permission.directoryUri, fileName, 'video/mp4');
  try {
    // Direct native copy (streams the file, no base64 blow-up).
    await LegacyFileSystem.copyAsync({ from: uri, to: destination });
  } catch {
    // Some providers reject content:// copy targets — fall back to a base64 write.
    const base64 = await LegacyFileSystem.readAsStringAsync(uri, {
      encoding: LegacyFileSystem.EncodingType.Base64,
    });
    await SAF.writeAsStringAsync(destination, base64, {
      encoding: LegacyFileSystem.EncodingType.Base64,
    });
  }
  return destination;
}
