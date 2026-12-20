//Pure pixel math for the rapid review "overlay" view. No DOM: works on RGBA byte arrays.

//Multiplier on the raw difference, so a small re-encode change still shows.
export const DIVERGENCE_GAIN = 4;

//Highlight color at full divergence (R, G, B).
const HOT: readonly [number, number, number] = [255, 0, 110];

//Write the overlay of two same-size RGBA images into `out`.
//Where the two images agree, the pixel is their grey average, dimmed. Where they differ,
//the pixel moves to a bright hot color: the larger the difference, the higher the saturation.
export function overlayDivergence(
  a: Uint8ClampedArray,
  b: Uint8ClampedArray,
  out: Uint8ClampedArray,
  gain = DIVERGENCE_GAIN,
): void {
  if (a.length !== b.length || out.length !== a.length) {
    throw new Error('Images must have the same size');
  }
  for (let i = 0; i < a.length; i += 4) {
    const dr = Math.abs(a[i]! - b[i]!);
    const dg = Math.abs(a[i + 1]! - b[i + 1]!);
    const db = Math.abs(a[i + 2]! - b[i + 2]!);
    const saturation = Math.min(1, (Math.max(dr, dg, db) / 255) * gain);
    const grey =
      0.5 *
      (0.299 * a[i]! +
        0.587 * a[i + 1]! +
        0.114 * a[i + 2]! +
        (0.299 * b[i]! + 0.587 * b[i + 1]! + 0.114 * b[i + 2]!)) *
      0.6;
    out[i] = grey + (HOT[0] - grey) * saturation;
    out[i + 1] = grey + (HOT[1] - grey) * saturation;
    out[i + 2] = grey + (HOT[2] - grey) * saturation;
    out[i + 3] = 255;
  }
}

//Size for the shared canvas: the larger image's aspect is not assumed to match, so use the
//first image's shape, scaled down so that no side is above `maxSide`.
export function overlaySize(
  width: number,
  height: number,
  maxSide = 1600,
): { width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(width, height, 1));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}
