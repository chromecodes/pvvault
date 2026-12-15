/**
 * Metro asset references for the bundled Real-ESRGAN models.
 *
 * Isolated in its own module so test environments (vitest) can mock this
 * file instead of the binary .tflite, which no JS parser can load. Metro
 * bundles the files because of these require()s — keep exactly this shape.
 * The x4plus asset is converted from the official v0.1.0 weights by
 * scripts/convert-x4plus/ (fp16, static 192x192 -> 768x768).
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Metro asset resolution requires require()
export const MODEL_ASSET = require('../../assets/models/real-esrgan-x2plus.tflite') as number;
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Metro asset resolution requires require()
export const MODEL_ASSET_X4 = require('../../assets/models/real-esrgan-x4plus.tflite') as number;
