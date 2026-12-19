import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { hammingDistance, phashFromPixels, popcount32, sameAspect, type PHash } from './phash.ts';

const W = 800;
const H = 600;

type Shape = { x0: number; y0: number; x1: number; y1: number; rgb: [number, number, number] };

/** Raw RGB image: a diagonal gradient plus large filled rectangles and one disc. */
function makeRaw(
  gradient: [number, number, number],
  shapes: Shape[],
  disc: { cx: number; cy: number; r: number; rgb: [number, number, number] },
): Buffer {
  const buf = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const t = (x / W + y / H) / 2;
      let px: [number, number, number] = [
        gradient[0] * t,
        gradient[1] * (1 - t),
        gradient[2] * Math.abs(x / W - y / H),
      ];
      for (const s of shapes) {
        if (x >= s.x0 && x < s.x1 && y >= s.y0 && y < s.y1) {
          px = s.rgb;
        }
      }
      if ((x - disc.cx) ** 2 + (y - disc.cy) ** 2 < disc.r ** 2) {
        px = disc.rgb;
      }
      const o = (y * W + x) * 3;
      buf[o] = px[0];
      buf[o + 1] = px[1];
      buf[o + 2] = px[2];
    }
  }
  return buf;
}

const rawOptions = { raw: { width: W, height: H, channels: 3 as const } };

async function hashOf(input: Buffer): Promise<PHash> {
  const pixels = await sharp(input).resize(32, 32, { fit: 'fill' }).grayscale().raw().toBuffer();
  return phashFromPixels(new Uint8Array(pixels));
}

describe('popcount32', () => {
  it('counts set bits', () => {
    expect(popcount32(0)).toBe(0);
    expect(popcount32(1)).toBe(1);
    expect(popcount32(0xffffffff)).toBe(32);
    expect(popcount32(0x80000000)).toBe(1);
  });
});

describe('hammingDistance', () => {
  it('is 0 for equal hashes and 64 for complements', () => {
    const a = { hi: 0x12345678, lo: 0x9abcdef0 };
    const b = { hi: ~a.hi >>> 0, lo: ~a.lo >>> 0 };
    expect(hammingDistance(a, a)).toBe(0);
    expect(hammingDistance(a, b)).toBe(64);
  });
});

describe('sameAspect', () => {
  it('compares aspect ratios', () => {
    expect(sameAspect({ width: 1000, height: 500 }, { width: 2000, height: 1000 })).toBe(true);
    expect(sameAspect({ width: 1000, height: 500 }, { width: 1000, height: 560 })).toBe(false);
    expect(sameAspect({ width: 0, height: 500 }, { width: 1000, height: 500 })).toBe(false);
    expect(sameAspect({ width: 1000, height: 500 }, { width: 1000, height: 0 })).toBe(false);
  });
});

describe('phashFromPixels', () => {
  it('throws on a wrong pixel count', () => {
    expect(() => phashFromPixels(new Uint8Array(1023))).toThrow(RangeError);
  });

  it('is deterministic and gives unsigned 32-bit halves', () => {
    const pixels = new Uint8Array(1024).map((_, i) => (i * 37) % 256);
    const a = phashFromPixels(pixels);
    expect(phashFromPixels(pixels)).toEqual(a);
    for (const v of [a.hi, a.lo]) {
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(0xffffffff);
    }
  });

  it('keeps re-encodes and resizes close, and unrelated images far', async () => {
    const rawA = makeRaw(
      [255, 200, 120],
      [
        { x0: 80, y0: 60, x1: 420, y1: 300, rgb: [20, 30, 200] },
        { x0: 450, y0: 330, x1: 760, y1: 560, rgb: [240, 240, 30] },
      ],
      { cx: 600, cy: 160, r: 110, rgb: [10, 10, 10] },
    );
    const rawB = makeRaw(
      [80, 255, 255],
      [
        { x0: 300, y0: 20, x1: 780, y1: 200, rgb: [250, 20, 20] },
        { x0: 30, y0: 380, x1: 300, y1: 580, rgb: [20, 200, 20] },
      ],
      { cx: 250, cy: 200, r: 90, rgb: [255, 255, 255] },
    );
    const img = () => sharp(rawA, rawOptions);
    const png = await img().png().toBuffer();
    const base = await hashOf(png);
    const variants: Record<string, Buffer> = {
      jpeg95: await img().jpeg({ quality: 95 }).toBuffer(),
      jpeg60: await img().jpeg({ quality: 60 }).toBuffer(),
      webp: await img().webp().toBuffer(),
      resized: await img().resize(400, 300).png().toBuffer(),
    };
    const distances: Record<string, number> = {};
    for (const [name, buf] of Object.entries(variants)) {
      distances[name] = hammingDistance(base, await hashOf(buf));
    }
    const other = await hashOf(await sharp(rawB, rawOptions).png().toBuffer());
    distances.unrelated = hammingDistance(base, other);

    for (const name of Object.keys(variants)) {
      expect(distances[name], name).toBeLessThanOrEqual(2);
    }
    expect(distances.unrelated).toBeGreaterThanOrEqual(16);
  });
});
