import { describe, expect, it } from 'vitest';
import { FIT, MAX_SCALE, panBy, zoomAt } from './zoom';

const STAGE = { width: 800, height: 600 };

describe('zoomAt', () => {
  it('zooms around the center without a pan', () => {
    expect(zoomAt(FIT, 2, { x: 0, y: 0 }, STAGE)).toEqual({ scale: 2, x: 0, y: 0 });
  });

  it('keeps the image point under the pointer in place', () => {
    const point = { x: 100, y: -50 };
    const zoomed = zoomAt(FIT, 2, point, STAGE);
    // The image point (100, -50) is drawn at point * scale + offset.
    expect(point.x * zoomed.scale + zoomed.x).toBe(point.x);
    expect(point.y * zoomed.scale + zoomed.y).toBe(point.y);
  });

  it('limits the scale and goes back to the fit state', () => {
    expect(zoomAt(FIT, 100, { x: 0, y: 0 }, STAGE).scale).toBe(MAX_SCALE);
    const zoomed = zoomAt(FIT, 2, { x: 300, y: 200 }, STAGE);
    expect(zoomAt(zoomed, 0.1, { x: -300, y: 0 }, STAGE)).toEqual(FIT);
  });
});

describe('panBy', () => {
  it('does not pan an image that fits', () => {
    expect(panBy(FIT, 50, 50, STAGE)).toEqual(FIT);
  });

  it('moves a zoomed image and stops at the edge', () => {
    const zoomed = { scale: 2, x: 0, y: 0 };
    expect(panBy(zoomed, 30, -20, STAGE)).toEqual({ scale: 2, x: 30, y: -20 });
    expect(panBy(zoomed, 5000, -5000, STAGE)).toEqual({ scale: 2, x: 400, y: -300 });
  });
});
