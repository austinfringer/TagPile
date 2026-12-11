import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveFfmpegPath } from './ffmpeg.ts';
import { VideoPreviews } from './video.ts';

describe('video previews', () => {
  let dir: string;
  let video: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'tagpile-video-'));
    video = join(dir, 'clip.mp4');
    execFileSync(resolveFfmpegPath(), [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc=size=320x180:rate=25:duration=4',
      '-pix_fmt',
      'yuv420p',
      video,
    ]);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('makes a first-frame webp thumbnail and a strip of 10 square frames', async () => {
    const result = await new VideoPreviews().generate({
      path: video,
      extension: 'mp4',
      size: statSync(video).size,
    });
    expect(result!.thumbnail.mime).toBe('image/webp');
    expect(await sharp(result!.thumbnail.data).metadata()).toMatchObject({
      format: 'webp',
      width: 256,
      height: 256,
    });
    const strip = result!.assets!.strip!;
    expect(strip.info).toEqual({ frames: 10 });
    expect(await sharp(strip.data).metadata()).toMatchObject({ width: 2560, height: 256 });
  });

  it('has no preview for a file that ffmpeg cannot read', async () => {
    const result = await new VideoPreviews().generate({
      path: join(dir, 'missing.mp4'),
      extension: 'mp4',
      size: 0,
    });
    expect(result).toBeNull();
  });
});
