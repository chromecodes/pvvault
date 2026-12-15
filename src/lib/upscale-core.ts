/**
 * Pure logic for the on-device 2× upscaler (Real-ESRGAN x2plus, tiled).
 *
 * NO React Native / Expo imports here — everything in this file runs in
 * vitest (node) so the geometry, blending and orientation math are unit-
 * testable without a device. The RN-side pipeline lives in `upscale.ts`.
 *
 * Design (v1.2 execution plan, locked):
 *  - Static 192×192 model tiles with ≥8 px source overlap, clamp-to-edge
 *    padding at image borders (never zero-pad), linear blending in the
 *    overlap regions.
 *  - Output rows are finalized band-by-band into ONE preallocated RGBA
 *    buffer (≤16 MB for a 4 MP output) — no full-size float accumulator.
 *  - Input hard cap 8 MP (sources above are refused, never attempted);
 *    the materialization budget additionally bounds the OUTPUT at
 *    4 MP by default (16 MB RGBA).
 */

/** Model tile edge in source pixels (static ONNX/TFLite input). */
export const UPSCALE_TILE = 192;
/** Source-pixel overlap between adjacent tiles (≥8 px per the plan). */
export const UPSCALE_OVERLAP = 8;
/** Stride between tile origins = TILE − 2·OVERLAP. */
export const UPSCALE_STRIDE = UPSCALE_TILE - 2 * UPSCALE_OVERLAP; // 176
/** Model output edge for one tile (2× source tile). */
export const UPSCALE_TILE_OUT = UPSCALE_TILE * 2; // 384
/** Hard input cap: sources above this are refused (plan §5, ≈8 MP). */
export const UPSCALE_MAX_INPUT_PIXELS = 8_000_000;
/** Default output budget: 4 MP × 4 B/px RGBA = 16 MB (plan §5). */
export const UPSCALE_DEFAULT_MAX_OUTPUT_PIXELS = 4_194_304;
/**
 * Output budget for ×4 jobs (1.3.4): 16 MP × 4 B/px RGBA = 64 MB — covers
 * 768×768 sources (9.4 MP out, the vault's common size) and up to 1024×1024
 * (16.7 MP out) while the band-streaming pipeline keeps peak memory bounded
 * by the existing memory-warning abort. ×2 keeps 4 MP.
 */
export const UPSCALE_X4_MAX_OUTPUT_PIXELS = 16_777_216;

/** Materialized-RGBA pixel budget for a target scale. */
export function upscaleOutputBudget(scale: number): number {
  return scale >= 4 ? UPSCALE_X4_MAX_OUTPUT_PIXELS : UPSCALE_DEFAULT_MAX_OUTPUT_PIXELS;
}

export class UpscaleAbortedError extends Error {
  constructor() {
    super('Upscale aborted');
    this.name = 'UpscaleAbortedError';
  }
}

export type UpscaleTooLargeKind = 'input' | 'output';

/** The source (or its 2× output) exceeds a memory-safety cap. Fail closed. */
export class UpscaleTooLargeError extends Error {
  readonly kind: UpscaleTooLargeKind;
  constructor(kind: UpscaleTooLargeKind, detail?: string) {
    super(detail ?? (kind === 'input' ? 'Source image too large to enhance' : 'Upscaled output too large'));
    this.name = 'UpscaleTooLargeError';
    this.kind = kind;
  }
}

// ---------- caps ----------

export type CapCheck = { ok: true } | { ok: false; kind: UpscaleTooLargeKind };

/**
 * Memory-safety gate for a source image. `maxOutputPixels` bounds the
 * materialized RGBA (16 MB budget); the input cap is absolute — anything
 * over 8 MP is refused outright.
 */
export function checkUpscaleCaps(
  srcWidth: number,
  srcHeight: number,
  scale: number,
  maxOutputPixels: number = UPSCALE_DEFAULT_MAX_OUTPUT_PIXELS
): CapCheck {
  if (!Number.isFinite(srcWidth) || !Number.isFinite(srcHeight) || srcWidth <= 0 || srcHeight <= 0) {
    return { ok: false, kind: 'input' };
  }
  if (srcWidth * srcHeight > UPSCALE_MAX_INPUT_PIXELS) return { ok: false, kind: 'input' };
  if (srcWidth * scale * srcHeight * scale > maxOutputPixels) return { ok: false, kind: 'output' };
  return { ok: true };
}

// ---------- tile planning ----------

export interface TileOrigin {
  /** Left edge in source pixels (≥ 0; last column/row is clamped to the edge). */
  x: number;
  /** Top edge in source pixels (≥ 0; clamped). */
  y: number;
}

export interface TilePlan {
  width: number;
  height: number;
  tile: number;
  overlap: number;
  /** Upscale factor for this plan (2 or 4). */
  scale: number;
  /** Output (upscaled) dimensions: width·scale × height·scale. */
  outWidth: number;
  outHeight: number;
  /** Tile origins, row-major (top→bottom, left→right). */
  origins: TileOrigin[];
  cols: number;
  rows: number;
}

/**
 * Plans a grid of TILE-sized windows covering the whole image.
 *
 * Origins advance by STRIDE (= tile − 2·overlap) so consecutive tiles share
 * an 8 px source band. The LAST column/row is clamped so its right/bottom
 * edge coincides with the image edge — every tile lies fully inside the
 * image, so padding is only needed when the image itself is smaller than
 * one tile (single tile per axis, clamp-to-edge padding then).
 */
export function planTiles(
  width: number,
  height: number,
  tile: number = UPSCALE_TILE,
  overlap: number = UPSCALE_OVERLAP,
  scale: number = 2
): TilePlan {
  if (width <= 0 || height <= 0) throw new Error('planTiles: empty image');
  if (overlap < 1 || overlap * 2 >= tile) throw new Error('planTiles: bad overlap');
  const stride = tile - 2 * overlap;
  const axis = (len: number): number[] => {
    // 0, stride, 2·stride, … with the LAST origin clamped so the tile's
    // right/bottom edge coincides with the image edge. Every step strictly
    // advances (len−tile > last whenever last+tile < len), so this always
    // covers [0, len) fully and never emits a duplicate origin.
    const origins = [0];
    let last = 0;
    while (last + tile < len) {
      last = Math.min(last + stride, len - tile);
      origins.push(last);
    }
    return origins;
  };
  const xs = axis(width);
  const ys = axis(height);
  const origins: TileOrigin[] = [];
  for (const y of ys) for (const x of xs) origins.push({ x, y });
  return {
    width,
    height,
    tile,
    overlap,
    scale,
    outWidth: width * scale,
    outHeight: height * scale,
    origins,
    cols: xs.length,
    rows: ys.length,
  };
}

// ---------- blend weights ----------

/**
 * Linear ramp over an overlap seam: 0 at the tile edge → 1 at
 * `span` pixels inside. `span` is the OUTPUT-space shared band between two
 * specific neighbors — normally 4·overlap (32 px), but wider when the plan
 * clamped the last origin (irregular stride). Distances beyond the span
 * give 1.
 */
export function seamWeight(dist: number, span: number): number {
  if (span <= 0) return 1;
  if (dist >= span) return 1;
  if (dist <= 0) return 0;
  return dist / span;
}

/** Which sides of a tile face a neighboring tile (vs. the image border). */
export interface TileNeighbors {
  left: boolean;
  right: boolean;
  top: boolean;
  bottom: boolean;
}

/**
 * Per-tile weight profile in output space: for output row/col `k` inside the
 * tile's 2·TILE output square, the 1-D weight. Image-border sides stay 1
 * (nothing to blend with); seam sides ramp linearly across the ACTUAL shared
 * band with that neighbor (span derived from the real origins — wider when
 * the plan clamped the last origin). Opposite ramps over one shared band
 * always sum to exactly 1.
 * The 2-D weight is rampX[k] · rampY[k].
 */
export function tileWeightProfile(
  plan: TilePlan,
  col: number,
  row: number
): { rampX: Float32Array; rampY: Float32Array; neighbors: TileNeighbors } {
  const t = plan.tile * plan.scale;
  const originAt = (c: number, r: number): TileOrigin => plan.origins[r * plan.cols + c];
  const here = originAt(col, row);
  const neighbors: TileNeighbors = {
    left: col > 0,
    right: col < plan.cols - 1,
    top: row > 0,
    bottom: row < plan.rows - 1,
  };
  // Shared output band widths per side (0 = image border, no blending).
  const spanWith = (mine: number, other: number | null): number =>
    other === null ? 0 : (plan.tile - Math.abs(other - mine)) * plan.scale;
  const nearSpan = neighbors.left ? spanWith(here.x, originAt(col - 1, row).x) : 0;
  const farSpan = neighbors.right ? spanWith(here.x, originAt(col + 1, row).x) : 0;
  const topSpan = neighbors.top ? spanWith(here.y, originAt(col, row - 1).y) : 0;
  const bottomSpan = neighbors.bottom ? spanWith(here.y, originAt(col, row + 1).y) : 0;
  const axisRamp = (nearSpan: number, farSpan: number): Float32Array => {
    const r = new Float32Array(t);
    for (let k = 0; k < t; k++) {
      // Near side: ramp 0 → 1 across [0, nearSpan). Far side: ramp 1 → 0
      // across [t − farSpan, t). Bands partition shared pixels exactly.
      const wNear = nearSpan > 0 ? seamWeight(k, nearSpan) : 1;
      const wFar = farSpan > 0 ? seamWeight(t - k, farSpan) : 1;
      r[k] = Math.min(wNear, wFar);
    }
    return r;
  };
  return {
    rampX: axisRamp(nearSpan, farSpan),
    rampY: axisRamp(topSpan, bottomSpan),
    neighbors,
  };
}

// ---------- band accumulator (streaming blend) ----------

/**
 * Accumulates one tile ROW band (2·TILE output rows) with weights, then
 * finalizes rows into the output RGBA. Bands from consecutive tile rows
 * overlap by 2·overlap output rows; {@link BandAccumulator.carry} moves that
 * partial band into the next accumulator so nothing is blended twice or lost.
 */
export class BandAccumulator {
  readonly bandHeight: number;
  readonly width: number;
  readonly color: Float32Array;
  readonly weight: Float32Array;
  /** Finalized rows from the TOP overlap that belong to the previous band. */
  private carryRows: number;

  constructor(width: number, bandHeight: number = UPSCALE_TILE_OUT) {
    this.width = width;
    this.bandHeight = bandHeight;
    this.color = new Float32Array(width * bandHeight * 3);
    this.weight = new Float32Array(width * bandHeight);
    this.carryRows = 0;
  }

  /** Restores the top `rows` rows carried over from the previous band. */
  begin(carryColor: Float32Array | null, carryWeight: Float32Array | null, rows: number): void {
    this.carryRows = rows;
    if (rows > 0 && carryColor && carryWeight) {
      this.color.set(carryColor.subarray(0, rows * this.width * 3), 0);
      this.weight.set(carryWeight.subarray(0, rows * this.width), 0);
    }
  }

  /**
   * Blends one tile's 2·TILE output square into the band. `color` is NHWC
   * float32 [0,1] of size bandHeight? — exactly tileOut×tileOut×3.
   * `tileOutY` is the tile's first output row relative to the band start.
   */
  blendTile(
    color: Float32Array,
    tileOutX: number,
    tileOutY: number,
    tileOutW: number,
    tileOutH: number,
    rampX: Float32Array,
    rampY: Float32Array
  ): void {
    for (let ty = 0; ty < tileOutH; ty++) {
      const wy = rampY[ty];
      const bandRow = tileOutY + ty;
      if (bandRow < 0 || bandRow >= this.bandHeight) continue;
      const bandBase = bandRow * this.width;
      const tileBase = ty * tileOutW;
      for (let tx = 0; tx < tileOutW; tx++) {
        const bandCol = tileOutX + tx;
        if (bandCol < 0 || bandCol >= this.width) continue;
        const w = wy * rampX[tx];
        if (w <= 0) continue;
        const bi = (bandBase + bandCol) * 3;
        const si = (tileBase + tx) * 3;
        this.color[bi] += w * color[si];
        this.color[bi + 1] += w * color[si + 1];
        this.color[bi + 2] += w * color[si + 2];
        this.weight[bandBase + bandCol] += w;
      }
    }
  }

  /**
   * Finalizes the rows this band fully owns into the RGBA. Once this band's
   * tiles are blended, rows [0, bandHeight − carryRows) are complete — no
   * later tile row touches them — INCLUDING the rows carried in from the
   * previous band (their accumulation only becomes complete with this
   * band's contributions). The bottom `carryRows` rows still await the next
   * band, except in the last band where everything is final.
   */
  finalizeReady(
    rgba: Uint8Array,
    outRowStart: number,
    carryRows: number,
    validRows: number,
    isLastBand: boolean
  ): void {
    const to = Math.min(
      this.bandHeight - (isLastBand ? 0 : carryRows),
      validRows
    );
    if (to <= 0) return;
    this.writeRows(rgba, outRowStart, 0, to);
  }

  /** Copies the bottom `overlapRows` rows out for the next band's carry. */
  takeCarry(overlapRows: number): { color: Float32Array; weight: Float32Array; rows: number } | null {
    const rows = Math.min(overlapRows, this.bandHeight);
    if (rows <= 0) return null;
    const color = new Float32Array(rows * this.width * 3);
    const weight = new Float32Array(rows * this.width);
    const srcBase = (this.bandHeight - rows) * this.width;
    color.set(this.color.subarray(srcBase * 3, (srcBase + rows * this.width) * 3));
    weight.set(this.weight.subarray(srcBase, srcBase + rows * this.width));
    return { color, weight, rows };
  }

  /** Writes rows [rowInBand, rowInBand+count) of the band into the RGBA. */
  writeRows(rgba: Uint8Array, outRow: number, rowInBand: number, count: number): void {
    for (let r = 0; r < count; r++) {
      const base = (rowInBand + r) * this.width;
      const outBase = (outRow + r) * this.width * 4;
      for (let c = 0; c < this.width; c++) {
        const wi = base + c;
        const w = this.weight[wi];
        const oi = outBase + c * 4;
        if (w <= 0) {
          // Uncovered pixel (cannot happen with a full plan, but fail visible
          // rather than writing garbage: opaque black).
          rgba[oi] = 0;
          rgba[oi + 1] = 0;
          rgba[oi + 2] = 0;
          rgba[oi + 3] = 255;
          continue;
        }
        const ci = wi * 3;
        // Clamp to [0,1] BEFORE rounding (plan: clamp outputs pre-round).
        rgba[oi] = Math.max(0, Math.min(255, Math.round((this.color[ci] / w) * 255)));
        rgba[oi + 1] = Math.max(0, Math.min(255, Math.round((this.color[ci + 1] / w) * 255)));
        rgba[oi + 2] = Math.max(0, Math.min(255, Math.round((this.color[ci + 2] / w) * 255)));
        rgba[oi + 3] = 255;
      }
    }
  }
}

/**
 * Output rows shared between tile row `row` and `row + 1`:
 * bandHeight − (y[row+1] − y[row])·2 — normally 4·overlap (32), wider when
 * the plan clamped an origin. These rows are carried between accumulators
 * so nothing is blended twice or lost.
 */
export function bandOverlapRows(plan: TilePlan, row: number): number {
  if (row >= plan.rows - 1) return 0;
  const yA = plan.origins[row * plan.cols].y;
  const yB = plan.origins[(row + 1) * plan.cols].y;
  return plan.tile * plan.scale - (yB - yA) * plan.scale;
}

// ---------- tile input extraction ----------

/**
 * Extracts one TILE×TILE NHWC float32 [0,1] tile from a decoded RGBA buffer,
 * with clamp-to-edge padding when the tile window runs past the image edge
 * (only possible for images smaller than a tile — see planTiles).
 * `input` must be a preallocated Float32Array(tile*tile*3) — reused.
 */
export function extractTile(
  rgba: Uint8Array,
  width: number,
  height: number,
  originX: number,
  originY: number,
  input: Float32Array,
  tile: number = UPSCALE_TILE
): void {
  let o = 0;
  for (let y = 0; y < tile; y++) {
    const sy = Math.min(Math.max(originY + y, 0), height - 1);
    const rowBase = sy * width;
    for (let x = 0; x < tile; x++) {
      const sx = Math.min(Math.max(originX + x, 0), width - 1);
      const si = (rowBase + sx) * 4;
      input[o++] = rgba[si] / 255;
      input[o++] = rgba[si + 1] / 255;
      input[o++] = rgba[si + 2] / 255;
    }
  }
}

// ---------- EXIF orientation ----------

export type OrientationMat = {
  /** Output dimensions after applying the transform. */
  width: number;
  height: number;
  /** Maps output (x, y) → input (x, y). */
  map: (x: number, y: number) => [number, number];
};

/**
 * EXIF orientation 1–8 → pixel transform. Value semantics follow the EXIF
 * spec: orientation describes how the STORED (sensor) image must be
 * transformed for DISPLAY. Returns null for 1 (identity) / invalid values.
 */
export function orientationTransform(orientation: number, width: number, height: number): OrientationMat | null {
  switch (orientation) {
    case 1:
    case undefined:
    case null:
      return null;
    case 2: // flip horizontal
      return { width, height, map: (x, y) => [width - 1 - x, y] };
    case 3: // rotate 180
      return { width, height, map: (x, y) => [width - 1 - x, height - 1 - y] };
    case 4: // flip vertical
      return { width, height, map: (x, y) => [x, height - 1 - y] };
    case 5: // transpose (mirror along TL↔BR diagonal)
      return { width: height, height: width, map: (x, y) => [y, x] };
    case 6: // rotate 90° CW
      return { width: height, height: width, map: (x, y) => [y, height - 1 - x] };
    case 7: // transverse (mirror along TR↔BL diagonal)
      return { width: height, height: width, map: (x, y) => [height - 1 - y, x] };
    case 8: // rotate 90° CCW
      return { width: height, height: width, map: (x, y) => [width - 1 - y, x] };
    default:
      return null;
  }
}

/**
 * Applies EXIF `orientation` to a decoded RGBA buffer, returning a NEW buffer
 * in display space (or the same buffer for identity). jpeg-js output is
 * sensor-space, so this must run BEFORE tiling.
 */
export function applyOrientation(
  data: Uint8Array,
  width: number,
  height: number,
  orientation: number
): { data: Uint8Array; width: number; height: number } {
  const t = orientationTransform(orientation, width, height);
  if (!t) return { data, width, height };
  const out = new Uint8Array(t.width * t.height * 4);
  for (let y = 0; y < t.height; y++) {
    for (let x = 0; x < t.width; x++) {
      const [sx, sy] = t.map(x, y);
      const si = (sy * width + sx) * 4;
      const di = (y * t.width + x) * 4;
      out[di] = data[si];
      out[di + 1] = data[si + 1];
      out[di + 2] = data[si + 2];
      out[di + 3] = data[si + 3];
    }
  }
  return { data: out, width: t.width, height: t.height };
}

// ---------- batch eligibility (phase 3) ----------

/** Minimal snapshot the queue needs from a vault item. */
export interface EligibleItem {
  id: string;
  type: string;
  width: number | null;
  height: number | null;
}

export type EligibilityVerdict = 'eligible' | 'not-image' | 'unknown-dims' | 'too-large' | 'already-done';

/**
 * Batch eligibility (selection-mode "Enhance…", auto-enqueue):
 * images only, within the input/output caps, not already upscaled.
 * `unknown-dims` is decided by the caller (auto-enqueue skips unknowns —
 * they may be huge; interactive enhance allows them, the pipeline re-checks).
 */
export function eligibility(
  item: EligibleItem,
  alreadyDone: (id: string) => boolean,
  scale = 2
): EligibilityVerdict {
  if (item.type !== 'image') return 'not-image';
  if (alreadyDone(item.id)) return 'already-done';
  if (item.width == null || item.height == null) return 'unknown-dims';
  const cap = checkUpscaleCaps(item.width, item.height, scale, upscaleOutputBudget(scale));
  if (!cap.ok) return 'too-large';
  return 'eligible';
}

// ---------- runner / scheduler pure logic (phase 3 lives here too) ----------

/**
 * Minutes-of-day window test with midnight wrap. start === end means an
 * empty window (never inside) — an explicit, testable choice.
 */
export function inWindow(minutesOfDay: number, start: number, end: number): boolean {
  const v = ((minutesOfDay % 1440) + 1440) % 1440;
  if (start === end) return false;
  if (start < end) return v >= start && v < end;
  return v >= start || v < end; // wraps past midnight
}

export type RunnerDecision = 'run' | 'pause' | 'idle';

export interface RunnerInputs {
  /** Settings window resolved for "now": minutes-of-day start/end. */
  windowStart: number;
  windowEnd: number;
  minutesOfDay: number;
  /** Charging-only gate (feature deferred — expo-battery; always false today). */
  chargingOnly: boolean;
  charging: boolean;
  appState: 'active' | 'background' | 'inactive';
  importActive: boolean;
  embeddingActive: boolean;
  thermalStop: boolean;
  memWarning: boolean;
  userCancel: boolean;
  /** Whether any queued/running upscale job exists. */
  hasPendingWork: boolean;
}

/**
 * The preemption ladder, table-driven. Highest wins:
 *   cancel > memory warning > backgrounding > import/embedding active
 *   > thermal stop > window/charging.
 *
 *  - 'run'    → start/continue the next tile/job.
 *  - 'pause'  → stop at the next boundary; resume automatically when the
 *               blocking condition clears (memory/import/thermal/window).
 *  - 'idle'   → nothing to do (no pending work).
 */
export function runnerDecision(inp: RunnerInputs): RunnerDecision {
  if (!inp.hasPendingWork) return 'idle';
  if (inp.userCancel) return 'idle';
  if (inp.memWarning) return 'pause';
  if (inp.appState !== 'active') return 'pause';
  if (inp.importActive || inp.embeddingActive) return 'pause';
  if (inp.thermalStop) return 'pause';
  if (inp.chargingOnly && !inp.charging) return 'pause';
  if (!inWindow(inp.minutesOfDay, inp.windowStart, inp.windowEnd)) return 'pause';
  return 'run';
}

/**
 * Thermal pacing between tiles (locked bands):
 *   headroom ≥ 0.8           → 0 ms
 *   0.5 ≤ headroom < 0.8     → 250 ms
 *   0.3 ≤ headroom < 0.5     → 1000 ms
 *   headroom < 0.3 OR battery temp > 42 °C → STOP (recheck in 30 s),
 *   expressed as null so the runner parks until recovery.
 */
export function pacingDelayMs(headroom: number, batteryTempC: number | null): number | null {
  if (batteryTempC !== null && batteryTempC > 42) return null;
  if (headroom >= 0.8) return 0;
  if (headroom >= 0.5) return 250;
  if (headroom >= 0.3) return 1000;
  return null;
}
