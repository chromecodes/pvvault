import { useEffect, useState } from 'react';
import { getDb, getSetting, setSetting } from './db';
import {
  encodeSettingValue,
  parseImageSettings,
  parseVideoSettings,
  sanitizeAdjustment,
  type ImageSettings,
  type VideoAdjustment,
  type VideoSettings,
} from './media-core';

// ---------- global settings (encrypted settings KV, fail-safe parsers) ----------

const VIDEO_KEYS = [
  'video.defaultSpeed', 'video.autoplay', 'video.loop', 'video.resume',
  'video.controlsAutoHideSec', 'video.seekStepSec', 'video.swipeSensitivity',
  'video.forwardBufferSec', 'video.defaultFit', 'video.defaultFixedRatio',
] as const;

export async function getVideoSettings(): Promise<VideoSettings> {
  const values = await Promise.all(VIDEO_KEYS.map((k) => getSetting(k)));
  const map = new Map<string, string | null>(VIDEO_KEYS.map((k, i) => [k, values[i]]));
  return parseVideoSettings((k) => map.get(k) ?? null);
}

export async function setVideoSetting<K extends keyof VideoSettings>(key: K, value: VideoSettings[K]): Promise<void> {
  if (key === 'backgroundAudio') return; // deferred (§9.3) — never persisted on
  await setSetting(`video.${key}`, encodeSettingValue(value));
}

const IMAGE_KEYS = [
  'image.defaultFit', 'image.maxPinchZoom', 'image.chromeAutoHideSec',
  'image.neighbourPreload', 'image.enhancedDisplay',
] as const;

export async function getImageSettings(): Promise<ImageSettings> {
  const values = await Promise.all(IMAGE_KEYS.map((k) => getSetting(k)));
  const map = new Map<string, string | null>(IMAGE_KEYS.map((k, i) => [k, values[i]]));
  return parseImageSettings((k) => map.get(k) ?? null);
}

export async function setImageSetting<K extends keyof ImageSettings>(key: K, value: ImageSettings[K]): Promise<void> {
  await setSetting(`image.${key}`, encodeSettingValue(value));
}

export function useVideoSettings(): VideoSettings {
  const [settings, setSettings] = useState<VideoSettings>(() => parseVideoSettings(() => null));
  useEffect(() => {
    let alive = true;
    void getVideoSettings().then((v) => { if (alive) setSettings(v); }).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  return settings;
}

export function useImageSettings(): ImageSettings {
  const [settings, setSettings] = useState<ImageSettings>(() => parseImageSettings(() => null));
  useEffect(() => {
    let alive = true;
    void getImageSettings().then((v) => { if (alive) setSettings(v); }).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  return settings;
}

// ---------- per-video adjustments (DB v16 `video_adjustments`) ----------

interface AdjustmentRow {
  brightness: number; contrast: number; saturation: number; warmth: number;
  rotation: number; flip_h: number; flip_v: number;
  fit: string; fixed_ratio: string; speed: number | null;
  resume_ms: number; preset: string;
}

function rowToAdjustment(row: AdjustmentRow | null | undefined): VideoAdjustment {
  if (!row) return sanitizeAdjustment(null);
  return sanitizeAdjustment({
    brightness: row.brightness, contrast: row.contrast, saturation: row.saturation,
    warmth: row.warmth, rotation: row.rotation as VideoAdjustment['rotation'],
    flipH: row.flip_h === 1, flipV: row.flip_v === 1,
    fit: row.fit as VideoAdjustment['fit'], fixedRatio: row.fixed_ratio as VideoAdjustment['fixedRatio'],
    speed: row.speed as VideoAdjustment['speed'], resumeMs: row.resume_ms, preset: row.preset,
  });
}

export async function getVideoAdjustment(itemId: string): Promise<VideoAdjustment> {
  const db = await getDb();
  const row = await db.getFirstAsync<AdjustmentRow>(
    'SELECT * FROM video_adjustments WHERE item_id = ?', [itemId],
  );
  return rowToAdjustment(row);
}

export async function setVideoAdjustment(itemId: string, adj: VideoAdjustment): Promise<VideoAdjustment> {
  const clean = sanitizeAdjustment(adj);
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO video_adjustments
       (item_id, brightness, contrast, saturation, warmth, rotation, flip_h, flip_v,
        fit, fixed_ratio, speed, resume_ms, preset, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(item_id) DO UPDATE SET
       brightness = excluded.brightness, contrast = excluded.contrast,
       saturation = excluded.saturation, warmth = excluded.warmth,
       rotation = excluded.rotation, flip_h = excluded.flip_h, flip_v = excluded.flip_v,
       fit = excluded.fit, fixed_ratio = excluded.fixed_ratio, speed = excluded.speed,
       preset = excluded.preset, updated_at = excluded.updated_at`,
    [itemId, clean.brightness, clean.contrast, clean.saturation, clean.warmth,
     clean.rotation, clean.flipH ? 1 : 0, clean.flipV ? 1 : 0,
     clean.fit, clean.fixedRatio, clean.speed, clean.resumeMs, clean.preset, Date.now()],
  );
  return clean;
}

/** Persist only the resume position (hot path during playback); other
 * columns keep their values, and an ended video stores 0. */
export async function setVideoResumePosition(itemId: string, resumeMs: number): Promise<void> {
  const ms = Math.max(0, Math.floor(resumeMs));
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO video_adjustments (item_id, resume_ms, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(item_id) DO UPDATE SET resume_ms = excluded.resume_ms, updated_at = excluded.updated_at`,
    [itemId, ms, Date.now()],
  );
}

export async function deleteVideoAdjustments(itemIds: string[]): Promise<void> {
  if (itemIds.length === 0) return;
  const db = await getDb();
  const placeholders = itemIds.map(() => '?').join(', ');
  await db.runAsync(`DELETE FROM video_adjustments WHERE item_id IN (${placeholders})`, itemIds);
}
