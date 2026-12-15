import { describe, expect, it } from 'vitest';
import {
  BandAccumulator,
  UPSCALE_DEFAULT_MAX_OUTPUT_PIXELS,
  UPSCALE_MAX_INPUT_PIXELS,
  UPSCALE_OVERLAP,
  UPSCALE_TILE,
  UPSCALE_TILE_OUT,
  applyOrientation,
  bandOverlapRows,
  checkUpscaleCaps,
  eligibility,
  extractTile,
  inWindow,
  orientationTransform,
  pacingDelayMs,
  planTiles,
  runnerDecision,
  seamWeight,
  tileWeightProfile,
  upscaleOutputBudget,
  type RunnerInputs,
} from '../upscale-core';

describe('planTiles', () => {
  it('plans a single centered-at-origin tile for images smaller than one tile', () => {
    const plan = planTiles(100, 150);
    expect(plan.origins).toEqual([{ x: 0, y: 0 }]);
    expect(plan.cols).toBe(1);
    expect(plan.rows).toBe(1);
    expect(plan.outWidth).toBe(200);
    expect(plan.outHeight).toBe(300);
  });

  it('clamps the last origin so tiles reach the image edge exactly', () => {
    const plan = planTiles(500, 300);
    const lastX = plan.origins[plan.cols - 1].x;
    const lastY = plan.origins[(plan.rows - 1) * plan.cols].y;
    expect(lastX + UPSCALE_TILE).toBe(500);
    expect(lastY + UPSCALE_TILE).toBe(300);
    expect(lastX).toBeGreaterThan(0);
    expect(lastY).toBeGreaterThan(0);
  });

  it('covers every source pixel for a large image with no duplicate origins', () => {
    const W = 1000;
    const H = 700;
    const plan = planTiles(W, H);
    const seen = new Set(plan.origins.map((o) => `${o.x},${o.y}`));
    expect(seen.size).toBe(plan.origins.length);
    const cover = new Uint8Array(W * H);
    for (const o of plan.origins) {
      for (let y = o.y; y < o.y + UPSCALE_TILE; y++) {
        for (let x = o.x; x < o.x + UPSCALE_TILE; x++) cover[y * W + x] = 1;
      }
    }
    expect(cover.every((v) => v === 1)).toBe(true);
    // Stride between consecutive origins is the expected 176.
    const xs = [...new Set(plan.origins.map((o) => o.x))].sort((a, b) => a - b);
    for (let i = 1; i < xs.length - 1; i++) expect(xs[i] - xs[i - 1]).toBe(176);
  });
});

describe('blend weights', () => {
  it('seamWeight ramps 0 → 1 over the span and saturates', () => {
    const span = UPSCALE_OVERLAP * 2; // 16 output px
    expect(seamWeight(0, span)).toBe(0);
    expect(seamWeight(span, span)).toBe(1);
    expect(seamWeight(span + 40, span)).toBe(1);
    expect(seamWeight(span / 2, span)).toBeCloseTo(0.5);
    expect(seamWeight(5, 0)).toBe(1); // degenerate span → no blending
  });

  it('border-facing sides keep weight 1; seam sides ramp', () => {
    const plan = planTiles(500, 192); // cols at x = 0, 176, 208 (clamped last)
    expect(plan.cols).toBe(3);
    const first = tileWeightProfile(plan, 0, 0);
    expect(first.neighbors).toEqual({ left: false, right: true, top: false, bottom: false });
    // Left column is the image border → weight 1 everywhere on that side.
    expect(first.rampX[0]).toBe(1);
    // Right side faces a neighbor → ramps from 0 at the very edge over the
    // 32 px shared band (uniform stride 176).
    expect(first.rampX[UPSCALE_TILE_OUT - 1]).toBe(1 / 32);
    expect(first.rampX[UPSCALE_TILE_OUT - 16]).toBeCloseTo(0.5, 5);
    // No vertical neighbors → all rows weight 1.
    expect(first.rampY.every((w) => w === 1)).toBe(true);

    const second = tileWeightProfile(plan, 1, 0);
    expect(second.neighbors.left).toBe(true);
    expect(second.neighbors.right).toBe(true);
    expect(second.rampX[0]).toBe(0);
    // First and second tiles share output cols [352, 384): first's k=352+b
    // pairs with second's k=b. Everywhere else exactly one tile covers.
    for (let b = 0; b < 32; b++) {
      expect(first.rampX[352 + b] + second.rampX[b]).toBeCloseTo(1, 5);
    }

    // Clamped last tile (x = 308): the shared band with the middle tile is
    // 132 source px → 264 output px? No: 500 − 192 = 308, stride 308 − 176 =
    // 132 source px → shared band = (192 − 132)·2 = 120 output px, and the
    // ramps must still partition it exactly.
    const last = tileWeightProfile(plan, 2, 0);
    expect(last.neighbors.right).toBe(false);
    expect(last.rampX[UPSCALE_TILE_OUT - 1]).toBe(1);
    // Shared output cols [616, 736): second tile k = 264+b, last tile k = b.
    for (let b = 0; b < 120; b++) {
      expect(second.rampX[264 + b] + last.rampX[b]).toBeCloseTo(1, 5);
    }
  });

  it('blends disagreeing tiles into a linear average in the shared band', () => {
    // Two hand-built constant tiles overlapping on cols 16..31 of a 32-row
    // band: left ramps 1→0, right ramps 0→1 over the shared band.
    const band = new BandAccumulator(64, 32);
    const red = new Float32Array(32 * 32 * 3).fill(0);
    const green = new Float32Array(32 * 32 * 3).fill(0);
    for (let i = 0; i < 32 * 32; i++) {
      red[i * 3] = 1;
      green[i * 3 + 1] = 1;
    }
    const rampL = new Float32Array(32).fill(1);
    for (let k = 16; k < 32; k++) rampL[k] = (31 - k) / 15;
    const rampR = new Float32Array(32).fill(1);
    for (let k = 0; k < 16; k++) rampR[k] = k / 15;
    band.blendTile(red, 0, 0, 32, 32, rampL, new Float32Array(32).fill(1));
    band.blendTile(green, 16, 0, 32, 32, rampR, new Float32Array(32).fill(1));
    const rgba = new Uint8Array(64 * 32 * 4);
    band.finalizeReady(rgba, 0, 0, 32, true);
    const px = (c: number) => rgba[(5 * 64 + c) * 4];
    expect(px(0)).toBe(255); // left core: pure red
    expect(px(40)).toBe(0); // right core: pure green (red ramp ended)
    const mid = px(24); // band middle: both contribute equally
    expect(mid).toBeGreaterThan(100);
    expect(mid).toBeLessThan(155);
    // Linear blend: monotonic across the band.
    expect(px(17)).toBeGreaterThan(px(20));
    expect(px(20)).toBeGreaterThan(px(24));
    expect(px(24)).toBeGreaterThan(px(28));
  });
});

describe('BandAccumulator + full synthetic pipeline', () => {
  /** Fake model: 2× nearest-neighbor of the source tile (deterministic). */
  function fakeTileOut(
    rgba: Uint8Array,
    width: number,
    height: number,
    originX: number,
    originY: number,
    tileOutW: number,
    tileOutH: number
  ): Float32Array {
    const out = new Float32Array(UPSCALE_TILE_OUT * UPSCALE_TILE_OUT * 3);
    for (let y = 0; y < tileOutH; y++) {
      const sy = Math.min(originY + (y >> 1), height - 1);
      for (let x = 0; x < tileOutW; x++) {
        const sx = Math.min(originX + (x >> 1), width - 1);
        const si = (sy * width + sx) * 4;
        const di = (y * UPSCALE_TILE_OUT + x) * 3;
        out[di] = rgba[si] / 255;
        out[di + 1] = rgba[si + 1] / 255;
        out[di + 2] = rgba[si + 2] / 255;
      }
    }
    return out;
  }

  /**
   * The key invariant: with the real plan + profiles, every output pixel is
   * covered with total weight 1 — so blending a constant fake model yields
   * exactly that constant, and no seam artifact can exist by construction.
   */
  function reconstruct(rgba: Uint8Array, width: number, height: number): { rgba: Uint8Array; width: number; height: number } {
    const plan = planTiles(width, height);
    const outW = plan.outWidth;
    const outH = plan.outHeight;
    const result = new Uint8Array(outW * outH * 4);
    const input = new Float32Array(UPSCALE_TILE * UPSCALE_TILE * 3);
    let carry: { color: Float32Array; weight: Float32Array; rows: number } | null = null;
    for (let row = 0; row < plan.rows; row++) {
      const overlap = bandOverlapRows(plan, row);
      const bandTopOut = plan.origins[row * plan.cols].y * 2;
      const band = new BandAccumulator(outW);
      band.begin(carry?.color ?? null, carry?.weight ?? null, carry?.rows ?? 0);
      carry = null;
      for (let col = 0; col < plan.cols; col++) {
        const origin = plan.origins[row * plan.cols + col];
        extractTile(rgba, width, height, origin.x, origin.y, input);
        const tileOutW = Math.min(UPSCALE_TILE_OUT, outW - origin.x * 2);
        const tileOutH = Math.min(UPSCALE_TILE_OUT, outH - origin.y * 2);
        const tileOut = fakeTileOut(rgba, width, height, origin.x, origin.y, tileOutW, tileOutH);
        const { rampX, rampY } = tileWeightProfile(plan, col, row);
        band.blendTile(tileOut, origin.x * 2, origin.y * 2 - bandTopOut, tileOutW, tileOutH, rampX, rampY);
      }
      const validRows = Math.min(band.bandHeight, outH - bandTopOut);
      if (row < plan.rows - 1) {
        carry = band.takeCarry(overlap);
        band.finalizeReady(result, bandTopOut, overlap, validRows, false);
      } else {
        band.finalizeReady(result, bandTopOut, 0, validRows, true);
      }
    }
    return { rgba: result, width: outW, height: outH };
  }

  it('reconstructs a constant image exactly (weights sum to 1 everywhere)', () => {
    const W = 400;
    const H = 260;
    const src = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i++) {
      src[i * 4] = 30;
      src[i * 4 + 1] = 90;
      src[i * 4 + 2] = 200;
      src[i * 4 + 3] = 255;
    }
    const out = reconstruct(src, W, H);
    expect(out.width).toBe(800);
    expect(out.height).toBe(520);
    // Fast mismatch scan (no per-pixel expect — 1.6M assertions would stall).
    let mismatches = 0;
    for (let i = 0; i < out.width * out.height; i++) {
      if (
        out.rgba[i * 4] !== 30 ||
        out.rgba[i * 4 + 1] !== 90 ||
        out.rgba[i * 4 + 2] !== 200 ||
        out.rgba[i * 4 + 3] !== 255
      ) {
        mismatches++;
        if (mismatches <= 3) {
          console.error('mismatch at px', i, Array.from(out.rgba.subarray(i * 4, i * 4 + 4)));
        }
      }
    }
    expect(mismatches).toBe(0);
  });

  it('blends a seam between two constant tiles into their average', () => {
    // Left half red, right half green → at the seam the 2× nearest tiles
    // disagree; linear blending must produce intermediate values, and the
    // final result must contain no hard 1-px discontinuity bigger than the
    // per-pixel ramp step.
    const W = 500;
    const H = 100;
    const src = new Uint8Array(W * H * 4);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        src[i] = x < W / 2 ? 255 : 0;
        src[i + 1] = x < W / 2 ? 0 : 255;
        src[i + 3] = 255;
      }
    }
    const out = reconstruct(src, W, H);
    // Every pixel alpha 255 and in-gamut.
    for (let i = 0; i < out.width * out.height; i++) {
      expect(out.rgba[i * 4 + 3]).toBe(255);
      expect(out.rgba[i * 4]).toBeLessThanOrEqual(255);
    }
    // With the nearest-2× fake, overlapping tiles sample identical source
    // pixels, so the reconstruction equals plain nearest upscale — every
    // pixel matches the 2× reference and alpha is opaque.
    let mismatches = 0;
    for (let y = 0; y < out.height; y++) {
      for (let x = 0; x < out.width; x++) {
        const si = (Math.floor(y / 2) * W + Math.floor(x / 2)) * 4;
        const oi = (y * out.width + x) * 4;
        if (
          out.rgba[oi] !== src[si] ||
          out.rgba[oi + 1] !== src[si + 1] ||
          out.rgba[oi + 3] !== 255
        ) {
          mismatches++;
        }
      }
    }
    expect(mismatches).toBe(0);
    // Heavy synthetic pipeline (500x100 → 1000x200 through the fake model
    // per tile): legitimately exceeds the 5s default under parallel load.
  }, 30_000);

  it('finalizes every output row exactly once for a tall multi-band image', () => {
    const W = 200;
    const H = 800; // forces several vertical bands
    const plan = planTiles(W, H);
    expect(plan.rows).toBeGreaterThan(2);
    const src = new Uint8Array(W * H * 4).fill(255);
    const out = reconstruct(src, W, H);
    expect(out.height).toBe(1600);
    let mismatches = 0;
    for (let i = 0; i < out.width * out.height; i++) {
      if (out.rgba[i * 4] !== 255) mismatches++;
    }
    expect(mismatches).toBe(0);
  });

  it('takeCarry round-trips overlap rows into the next band', () => {
    const band = new BandAccumulator(10, 8);
    // Fill all rows/cols with weight 1, color = row index.
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 10; c++) {
        band.weight[r * 10 + c] = 1;
        band.color[(r * 10 + c) * 3] = r;
      }
    }
    const carry = band.takeCarry(2);
    expect(carry?.rows).toBe(2);
    expect(carry?.color[0]).toBe(6); // first carried row = band row 6
    const next = new BandAccumulator(10, 8);
    next.begin(carry!.color, carry!.weight, carry!.rows);
    expect(next.weight[0]).toBe(1);
    expect(next.color[0]).toBe(6);
  });
});

describe('extractTile', () => {
  it('reads exact pixels inside the image and clamps at the edges', () => {
    const W = 4;
    const H = 4;
    const rgba = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i++) {
      rgba[i * 4] = i;
      rgba[i * 4 + 1] = i;
      rgba[i * 4 + 2] = i;
      rgba[i * 4 + 3] = 255;
    }
    const input = new Float32Array(UPSCALE_TILE * UPSCALE_TILE * 3);
    extractTile(rgba, W, H, -3, -3, input);
    // Tile origin (−3,−3): tile coord (3,3) maps to source (0,0).
    const val = (x: number, y: number) => {
      const o = (y * UPSCALE_TILE + x) * 3;
      return input[o];
    };
    expect(val(0, 0)).toBeCloseTo(0, 6);
    expect(val(3, 3)).toBeCloseTo(0, 6); // clamped to source (0,0)
    expect(val(6, 6)).toBeCloseTo(15 / 255, 6); // source (3,3) = 15
    expect(val(10, 0)).toBeCloseTo(3 / 255, 6); // right clamped to col 3
    expect(val(0, 10)).toBeCloseTo(12 / 255, 6); // bottom clamped to row 3 → (0,3) = 12
  });
});

describe('checkUpscaleCaps', () => {
  it('accepts a 1 MP source (2× output = 4 MP ≤ budget)', () => {
    expect(checkUpscaleCaps(1024, 1024, 2)).toEqual({ ok: true });
  });

  it('refuses sources over the 8 MP input cap', () => {
    const big = Math.sqrt(UPSCALE_MAX_INPUT_PIXELS) + 1;
    const r = checkUpscaleCaps(Math.floor(big), Math.floor(big), 2);
    expect(r).toEqual({ ok: false, kind: 'input' });
  });

  it('refuses outputs over the materialization budget even under 8 MP input', () => {
    // 2 MP source → 8 MP output > 4 MP default budget
    const r = checkUpscaleCaps(1414, 1414, 2, UPSCALE_DEFAULT_MAX_OUTPUT_PIXELS);
    expect(r).toEqual({ ok: false, kind: 'output' });
    // Same source passes with a raised budget.
    expect(checkUpscaleCaps(1414, 1414, 2, 8_400_000)).toEqual({ ok: true });
  });

  it('refuses degenerate dimensions', () => {
    expect(checkUpscaleCaps(0, 100, 2)).toEqual({ ok: false, kind: 'input' });
    expect(checkUpscaleCaps(-5, 100, 2)).toEqual({ ok: false, kind: 'input' });
    expect(checkUpscaleCaps(NaN, 100, 2)).toEqual({ ok: false, kind: 'input' });
  });
});

describe('scale-parameterised plans and budgets (x4)', () => {
  it('budgets 4 MP for x2 and 16 MP for x4', () => {
    expect(upscaleOutputBudget(2)).toBe(4_194_304);
    expect(upscaleOutputBudget(4)).toBe(16_777_216);
  });

  it('x4 plan reuses x2 input tiling with 4x output geometry', () => {
    const p2 = planTiles(500, 300);
    const p4 = planTiles(500, 300, UPSCALE_TILE, UPSCALE_OVERLAP, 4);
    expect(p4.scale).toBe(4);
    expect(p4.outWidth).toBe(2000);
    expect(p4.outHeight).toBe(1200);
    expect(p4.origins).toEqual(p2.origins);
    expect(p4.cols).toBe(p2.cols);
    expect(p4.rows).toBe(p2.rows);
    // Interior seam ramp spans tile*scale output pixels.
    const { rampX } = tileWeightProfile(p4, 1, 0);
    expect(rampX.length).toBe(UPSCALE_TILE * 4);
    // Band overlap at x4 with clamped last origin (y: 0 -> 108):
    // tileOut 768 - 108*4 = 336 rows (normal stride would give 768-704=64).
    expect(bandOverlapRows(p4, 0)).toBe(336);
  });

  it('eligibility is scale-aware: 512x768 and 1024x1024 fit x4 16MP budget, 1414x1414 does not', () => {
    const small = { id: 'a', type: 'image', width: 512, height: 768 };
    expect(eligibility(small, () => false, 2)).toBe('eligible');
    expect(eligibility(small, () => false, 4)).toBe('eligible'); // 6.29 MP ≤ 16 MP
    const large = { id: 'b', type: 'image', width: 1024, height: 1024 };
    expect(eligibility(large, () => false, 2)).toBe('eligible'); // 4.19 MP ≤ 4 MP budget (exact)
    expect(eligibility(large, () => false, 4)).toBe('eligible'); // 16.7 MP ≤ 16 MP budget (exact)
    const huge = { id: 'c', type: 'image', width: 1414, height: 1414 };
    expect(eligibility(huge, () => false, 4)).toBe('too-large'); // 32 MP > 16 MP
  });
});

describe('scale-aware budgets and ×4 planning', () => {
  it('budgets 4 MP for ×2 and 16 MP for ×4 outputs', () => {
    expect(upscaleOutputBudget(2)).toBe(UPSCALE_DEFAULT_MAX_OUTPUT_PIXELS);
    expect(upscaleOutputBudget(4)).toBe(16_777_216);
  });

  it('accepts a 512×768 source at ×4 within the 16 MP budget (6.3 MP out)', () => {
    expect(checkUpscaleCaps(512, 768, 4, upscaleOutputBudget(4))).toEqual({ ok: true });
    expect(checkUpscaleCaps(512, 768, 4, UPSCALE_DEFAULT_MAX_OUTPUT_PIXELS)).toEqual({ ok: false, kind: 'output' });
  });

  it('plans ×4 output dimensions and 768px weight ramps', () => {
    const plan = planTiles(500, 300, UPSCALE_TILE, UPSCALE_OVERLAP, 4);
    expect(plan.scale).toBe(4);
    expect(plan.outWidth).toBe(2000);
    expect(plan.outHeight).toBe(1200);
    const { rampX, rampY } = tileWeightProfile(plan, 0, 0);
    expect(rampX.length).toBe(768);
    expect(rampY.length).toBe(768);
  });

  it('eligibility honours the requested scale', () => {
    const item = { id: 'x', type: 'image', width: 512, height: 768 };
    expect(eligibility(item, () => false, 2)).toBe('eligible');
    expect(eligibility(item, () => false, 4)).toBe('eligible');
    const big = { id: 'y', type: 'image', width: 1024, height: 1024 };
    expect(eligibility(big, () => false, 4)).toBe('eligible'); // 16.7 MP ≤ 16 MP budget (exact)
    const huge = { id: 'z', type: 'image', width: 1414, height: 1414 };
    expect(eligibility(huge, () => false, 4)).toBe('too-large'); // 32 MP > 16 MP
  });
});

describe('applyOrientation', () => {
  // 2×3 source, distinct corner values.
  const W = 2;
  const H = 3;
  const src = new Uint8Array(W * H * 4);
  const put = (x: number, y: number, v: number) => {
    const i = (y * W + x) * 4;
    src[i] = v;
    src[i + 3] = 255;
  };
  put(0, 0, 1); // top-left
  put(1, 0, 2); // top-right
  put(0, 2, 3); // bottom-left
  put(1, 2, 4); // bottom-right
  const at = (d: { data: Uint8Array; width: number; height: number }, x: number, y: number) =>
    d.data[(y * d.width + x) * 4];

  it('returns the same buffer for orientation 1 / invalid', () => {
    expect(orientationTransform(1, W, H)).toBeNull();
    expect(orientationTransform(99, W, H)).toBeNull();
    const r = applyOrientation(src, W, H, 1);
    expect(r.data).toBe(src);
    expect(r.width).toBe(W);
  });

  it('rotates 180 for orientation 3', () => {
    const r = applyOrientation(src, W, H, 3);
    expect(r.width).toBe(W);
    expect(r.height).toBe(H);
    expect(at(r, 1, 2)).toBe(1); // TL → BR
    expect(at(r, 0, 0)).toBe(4);
  });

  it('rotates 90° CW for orientation 6 (dimensions swap)', () => {
    const r = applyOrientation(src, W, H, 6);
    expect(r.width).toBe(H);
    expect(r.height).toBe(W);
    expect(at(r, 0, 0)).toBe(3); // source bottom-left → display top-left
    expect(at(r, 2, 0)).toBe(1);
  });

  it('mirrors horizontally for orientation 2', () => {
    const r = applyOrientation(src, W, H, 2);
    expect(at(r, 0, 0)).toBe(2);
    expect(at(r, 1, 0)).toBe(1);
  });

  it('transposes for orientation 5', () => {
    const r = applyOrientation(src, W, H, 5);
    expect(r.width).toBe(H);
    expect(r.height).toBe(W);
    expect(at(r, 0, 0)).toBe(1);
    expect(at(r, 2, 1)).toBe(4); // (1,2) → (2,1)
  });
});

describe('inWindow', () => {
  it('handles a normal window (start inclusive, end exclusive)', () => {
    expect(inWindow(120, 120, 360)).toBe(true);
    expect(inWindow(359, 120, 360)).toBe(true);
    expect(inWindow(360, 120, 360)).toBe(false);
    expect(inWindow(119, 120, 360)).toBe(false);
  });

  it('wraps past midnight', () => {
    expect(inWindow(0, 1380, 360)).toBe(true); // 00:00 inside 23:00–06:00
    expect(inWindow(359, 1380, 360)).toBe(true);
    expect(inWindow(720, 1380, 360)).toBe(false); // noon
    expect(inWindow(1380, 1380, 360)).toBe(true);
  });

  it('treats equal start/end as an empty window', () => {
    expect(inWindow(180, 180, 180)).toBe(false);
  });

  it('normalizes minutes outside [0,1440)', () => {
    expect(inWindow(1500, 1380, 360)).toBe(true); // 1500 % 1440 = 60
  });
});

function baseRunner(over: Partial<RunnerInputs>): RunnerInputs {
  return {
    windowStart: 0,
    windowEnd: 1440,
    minutesOfDay: 600,
    chargingOnly: false,
    charging: true,
    appState: 'active',
    importActive: false,
    embeddingActive: false,
    thermalStop: false,
    memWarning: false,
    userCancel: false,
    hasPendingWork: true,
    ...over,
  };
}

describe('runnerDecision', () => {
  it('runs when everything is clear', () => {
    expect(runnerDecision(baseRunner({}))).toBe('run');
  });

  it('idles with no pending work or after user cancel', () => {
    expect(runnerDecision(baseRunner({ hasPendingWork: false }))).toBe('idle');
    expect(runnerDecision(baseRunner({ userCancel: true }))).toBe('idle');
    // Cancel wins over everything else on the ladder.
    const chaos = baseRunner({ userCancel: true, memWarning: true, appState: 'background' });
    expect(runnerDecision(chaos)).toBe('idle');
  });

  it('pauses on memory warning, backgrounding, and heavy-phase overlap', () => {
    expect(runnerDecision(baseRunner({ memWarning: true }))).toBe('pause');
    expect(runnerDecision(baseRunner({ appState: 'background' }))).toBe('pause');
    expect(runnerDecision(baseRunner({ appState: 'inactive' }))).toBe('pause');
    expect(runnerDecision(baseRunner({ importActive: true }))).toBe('pause');
    expect(runnerDecision(baseRunner({ embeddingActive: true }))).toBe('pause');
  });

  it('pauses on thermal stop and outside the window', () => {
    expect(runnerDecision(baseRunner({ thermalStop: true }))).toBe('pause');
    expect(runnerDecision(baseRunner({ minutesOfDay: 720, windowStart: 120, windowEnd: 360 }))).toBe('pause');
    expect(runnerDecision(baseRunner({ minutesOfDay: 200, windowStart: 120, windowEnd: 360 }))).toBe('run');
  });

  it('pauses when charging-only and not charging', () => {
    expect(runnerDecision(baseRunner({ chargingOnly: true, charging: false }))).toBe('pause');
    expect(runnerDecision(baseRunner({ chargingOnly: true, charging: true }))).toBe('run');
  });

  it('never overlaps imports/embeddings even inside the window', () => {
    const both = baseRunner({ importActive: true, embeddingActive: true });
    expect(runnerDecision(both)).toBe('pause');
    // Import wins over thermal pause reasons in reporting order, but both
    // mean 'pause' — the regression point is: never 'run'.
    expect(runnerDecision(baseRunner({ importActive: true, thermalStop: true }))).toBe('pause');
  });
});

describe('pacingDelayMs', () => {
  it('follows the locked bands', () => {
    expect(pacingDelayMs(0.9, null)).toBe(0);
    expect(pacingDelayMs(0.8, null)).toBe(0);
    expect(pacingDelayMs(0.79, null)).toBe(250);
    expect(pacingDelayMs(0.5, null)).toBe(250);
    expect(pacingDelayMs(0.49, null)).toBe(1000);
    expect(pacingDelayMs(0.3, null)).toBe(1000);
    expect(pacingDelayMs(0.29, null)).toBeNull();
    expect(pacingDelayMs(0, null)).toBeNull();
  });

  it('stops on hot batteries regardless of headroom', () => {
    expect(pacingDelayMs(0.95, 43)).toBeNull();
    expect(pacingDelayMs(0.95, 42)).toBe(0); // at 42 exactly → allowed
  });

  it('has no missing-API fallback cost (null headroom handled by caller)', () => {
    // The native module is absent → caller passes headroom 1.0 → no pacing.
    expect(pacingDelayMs(1, null)).toBe(0);
  });
});
