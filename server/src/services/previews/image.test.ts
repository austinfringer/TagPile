import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ImagePreviews, MAX_IMAGE_SOURCE_BYTES } from './image.ts';

let dir: string;
const images = new ImagePreviews();

/** A 60×40 image with a horizontal gradient, so the pHash is not flat. */
function gradient() {
  const width = 60;
  const height = 40;
  const data = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      data[i] = Math.round((x / width) * 255);
      data[i + 1] = Math.round((y / height) * 255);
      data[i + 2] = 80;
    }
  }
  return sharp(data, { raw: { width, height, channels: 3 } });
}

async function write(name: string, data: Buffer): Promise<string> {
  const path = join(dir, name);
  await writeFile(path, data);
  return path;
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tagpile-image-'));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

describe('ImagePreviews.fingerprintPixels', () => {
  it.each(['png', 'jpeg', 'webp'] as const)(
    'gives 1024 bytes and the size of a %s',
    async (fmt) => {
      const path = await write(`a.${fmt}`, await gradient().toFormat(fmt).toBuffer());
      const result = await images.fingerprintPixels({ path, extension: fmt, size: 1 });
      expect(result?.pixels).toBeInstanceOf(Uint8Array);
      expect(result?.pixels.length).toBe(1024);
      expect(result?.width).toBe(60);
      expect(result?.height).toBe(40);
    },
  );

  it('swaps width and height for EXIF orientation 6', async () => {
    const buffer = await gradient().jpeg().withMetadata({ orientation: 6 }).toBuffer();
    expect((await sharp(buffer).metadata()).orientation).toBe(6);
    const path = await write('rot.jpg', buffer);
    const result = await images.fingerprintPixels({ path, extension: 'jpg', size: 1 });
    expect(result?.width).toBe(40);
    expect(result?.height).toBe(60);
  });

  it('gives pixels of an oriented file close to its upright copy', async () => {
    const tagged = await gradient()
      .jpeg({ quality: 100 })
      .withMetadata({ orientation: 6 })
      .toBuffer();
    //A lossless upright copy, so the pixels match exactly.
    const upright = await sharp(tagged).rotate().png().toBuffer();
    const a = await images.fingerprintPixels({
      path: await write('t.jpg', tagged),
      extension: 'jpg',
      size: 1,
    });
    const b = await images.fingerprintPixels({
      path: await write('u.png', upright),
      extension: 'png',
      size: 1,
    });
    //Resize rounding may differ by 1 between the two decoders; the pixels must stay close.
    const diffs = a!.pixels.map((value, i) => Math.abs(value - b!.pixels[i]!));
    expect(Math.max(...diffs)).toBeLessThanOrEqual(2);
    expect([a!.width, a!.height]).toEqual([b!.width, b!.height]);
  });

  it('returns null above the size limit', async () => {
    const path = await write('big.png', await gradient().png().toBuffer());
    const result = await images.fingerprintPixels({
      path,
      extension: 'png',
      size: MAX_IMAGE_SOURCE_BYTES + 1,
    });
    expect(result).toBeNull();
  });
});
