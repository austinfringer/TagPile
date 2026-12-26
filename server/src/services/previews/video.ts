import sharp from 'sharp';
import { extractFrame, frameTimes, probeVideo, resolveFfmpegPath } from './ffmpeg.ts';
import { THUMBNAIL_SIZE, webpThumbnail } from './image.ts';
import type { GeneratedPreview, PreviewGenerator, PreviewSource } from './types.ts';

export const VIDEO_EXTENSIONS: readonly string[] = [
  'mp4',
  'm4v',
  'webm',
  'mov',
  'mkv',
  'ogv',
  '3gp',
  '3g2',
  'mpg',
  'mpeg',
];

const FRAME_CONCURRENCY = 4;

export class VideoPreviews implements PreviewGenerator {
  readonly kind = 'video';
  readonly extensions = VIDEO_EXTENSIONS;
  private readonly ffmpeg: string;

  constructor(ffmpegPath?: string | null) {
    this.ffmpeg = resolveFfmpegPath(ffmpegPath);
  }

  async generate({ path }: PreviewSource): Promise<GeneratedPreview | null> {
    const info = await probeVideo(this.ffmpeg, path);
    const first = info ? await extractFrame(this.ffmpeg, path, 0) : null;
    if (!info || !first) return null;
    const thumbnail = { mime: 'image/webp', data: await webpThumbnail(first) };

    const times = frameTimes(info);
    const frames: Buffer[] = [];
    for (let i = 0; i < times.length; i += FRAME_CONCURRENCY) {
      const batch = await Promise.all(
        times.slice(i, i + FRAME_CONCURRENCY).map((t) => extractFrame(this.ffmpeg, path, t)),
      );
      frames.push(...batch.filter((f): f is Buffer => f !== null));
    }
    if (frames.length < 2) return { thumbnail };
    const data = await frameStrip(frames);
    return {
      thumbnail,
      assets: { strip: { mime: 'image/webp', data, info: { frames: frames.length } } },
    };
  }
}

async function frameStrip(frames: Buffer[]): Promise<Buffer> {
  const size = THUMBNAIL_SIZE;
  const tiles = await Promise.all(frames.map((f) => sharp(f).resize(size, size).toBuffer()));
  return sharp({
    create: { width: size * tiles.length, height: size, channels: 3, background: '#000' },
  })
    .composite(tiles.map((input, i) => ({ input, left: i * size, top: 0 })))
    .webp({ quality: 70 })
    .toBuffer();
}
