/**
 * Metro asset reference for the bundled Real-ESRGAN x2plus model.
 *
 * Isolated in its own module so test environments (vitest) can mock this
 * file instead of the binary .tflite, which no JS parser can load. Metro
 * bundles the file because of this require() — keep it exactly this shape.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Metro asset resolution requires require()
export const MODEL_ASSET = require('../../assets/models/real-esrgan-x2plus.tflite') as number;
