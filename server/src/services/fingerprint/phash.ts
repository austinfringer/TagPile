export const FINGERPRINT_ALGO = 1;
export const PHASH_INPUT_SIZE = 32;

export type PHash = { hi: number; lo: number };

const N = PHASH_INPUT_SIZE;
const LOW = 8;

const COS_TABLE = new Float64Array(LOW * N);
for (let k = 0; k < LOW; k++) {
  for (let n = 0; n < N; n++) {
    COS_TABLE[k * N + n] = Math.cos((Math.PI * (2 * n + 1) * k) / (2 * N));
  }
}

export function phashFromPixels(pixels: Uint8Array): PHash {
  if (pixels.length !== N * N) {
    throw new RangeError(`Expected ${N * N} pixels, got ${pixels.length}`);
  }

  const rows = new Float64Array(N * LOW);
  for (let y = 0; y < N; y++) {
    for (let k = 0; k < LOW; k++) {
      let sum = 0;
      for (let x = 0; x < N; x++) sum += pixels[y * N + x]! * COS_TABLE[k * N + x]!;
      rows[y * LOW + k] = sum;
    }
  }
  const coeffs = new Float64Array(LOW * LOW);
  for (let k = 0; k < LOW; k++) {
    for (let c = 0; c < LOW; c++) {
      let sum = 0;
      for (let y = 0; y < N; y++) sum += rows[y * LOW + c]! * COS_TABLE[k * N + y]!;
      coeffs[k * LOW + c] = sum;
    }
  }

  const sorted = Array.from(coeffs.subarray(1)).sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const median = sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;

  let hi = 0;
  let lo = 0;
  for (let i = 0; i < LOW * LOW; i++) {
    if (coeffs[i]! > median) {
      if (i < 32) lo |= 1 << i;
      else hi |= 1 << (i - 32);
    }
  }
  return { hi: hi >>> 0, lo: lo >>> 0 };
}

export function popcount32(value: number): number {
  let v = value >>> 0;
  v -= (v >>> 1) & 0x55555555;
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  v = (v + (v >>> 4)) & 0x0f0f0f0f;
  return Math.imul(v, 0x01010101) >>> 24;
}

export function hammingDistance(a: PHash, b: PHash): number {
  return popcount32((a.hi ^ b.hi) >>> 0) + popcount32((a.lo ^ b.lo) >>> 0);
}

export function sameAspect(
  a: { width: number; height: number },
  b: { width: number; height: number },
): boolean {
  if (!(a.width > 0 && a.height > 0 && b.width > 0 && b.height > 0)) return false;
  const ra = a.width / a.height;
  const rb = b.width / b.height;
  return Math.abs(ra - rb) / Math.max(ra, rb) <= 0.02;
}
