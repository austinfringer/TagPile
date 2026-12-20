import { describe, expect, it } from 'vitest';
import { overlayDivergence, overlaySize } from './divergence';

describe('overlayDivergence', () => {
  it('leaves identical pixels grey', () => {
    const a = new Uint8ClampedArray([200, 200, 200, 255]);
    const out = new Uint8ClampedArray(4);
    overlayDivergence(a, a, out);
    expect(out[0]).toBe(out[1]);
    expect(out[1]).toBe(out[2]);
    expect(out[3]).toBe(255);
  });

  it('turns very different pixels into the hot color', () => {
    const a = new Uint8ClampedArray([0, 0, 0, 255]);
    const b = new Uint8ClampedArray([255, 255, 255, 255]);
    const out = new Uint8ClampedArray(4);
    overlayDivergence(a, b, out);
    expect(Array.from(out)).toEqual([255, 0, 110, 255]);
  });

  it('raises saturation with the size of the difference', () => {
    const base = new Uint8ClampedArray([100, 100, 100, 255]);
    const small = new Uint8ClampedArray([110, 100, 100, 255]);
    const large = new Uint8ClampedArray([160, 100, 100, 255]);
    const outSmall = new Uint8ClampedArray(4);
    const outLarge = new Uint8ClampedArray(4);
    overlayDivergence(base, small, outSmall);
    overlayDivergence(base, large, outLarge);
    const spread = (o: Uint8ClampedArray) => o[0]! - o[1]!;
    expect(spread(outLarge)).toBeGreaterThan(spread(outSmall));
    expect(spread(outSmall)).toBeGreaterThan(0);
  });

  it('rejects images of different sizes', () => {
    expect(() =>
      overlayDivergence(
        new Uint8ClampedArray(4),
        new Uint8ClampedArray(8),
        new Uint8ClampedArray(4),
      ),
    ).toThrow();
  });
});

describe('overlaySize', () => {
  it('keeps a small image as is', () => {
    expect(overlaySize(800, 600)).toEqual({ width: 800, height: 600 });
  });

  it('scales a large image down to the limit', () => {
    expect(overlaySize(3200, 1600, 1600)).toEqual({ width: 1600, height: 800 });
  });
});
