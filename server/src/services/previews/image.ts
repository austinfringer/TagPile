import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { PHASH_INPUT_SIZE } from '../fingerprint/phash.ts';
import type {
  FingerprintPixels,
  GeneratedPreview,
  PreviewGenerator,
  PreviewSource,
} from './types.ts';

/** Lowercase extensions that get an image preview. Folder tiles use only these files. */
export const IMAGE_EXTENSIONS: readonly string[] = ['png', 'jpg', 'jpeg', 'webp'];

/** Larger originals get no preview, so one huge file cannot fill the server's memory. */
export const MAX_IMAGE_SOURCE_BYTES = 256 * 1024 * 1024;

/** Width and height of a generated thumbnail. */
export const THUMBNAIL_SIZE = 256;

const FORMAT_MIME: Record<string, string> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

/** A square webp thumbnail of any image that sharp can read. */
export async function webpThumbnail(image: Buffer): Promise<Buffer> {
  return sharp(image).resize(THUMBNAIL_SIZE, THUMBNAIL_SIZE).webp().toBuffer();
}

export class ImagePreviews implements PreviewGenerator {
  readonly kind = 'image';
  readonly extensions = IMAGE_EXTENSIONS;

  async generate({ path, size }: PreviewSource): Promise<GeneratedPreview | null> {
    if (size > MAX_IMAGE_SOURCE_BYTES) return null;
    const buffer = await readFile(path);
    //A small original is the thumbnail as-is.
    const { width, height, format } = await sharp(buffer).metadata();
    const mime = format && FORMAT_MIME[format];
    if (mime && width && height && width <= 512 && height <= 512 && buffer.length <= 1024 * 1024) {
      return { thumbnail: { mime, data: buffer } };
    }
    return { thumbnail: { mime: 'image/webp', data: await webpThumbnail(buffer) } };
  }

  async fingerprintPixels({ path, size }: PreviewSource): Promise<FingerprintPixels | null> {
    if (size > MAX_IMAGE_SOURCE_BYTES) return null;
    const metadata = await sharp(path).metadata();
    const width = metadata.autoOrient?.width ?? metadata.width;
    const height = metadata.autoOrient?.height ?? metadata.height;
    if (!width || !height) return null;
    const { data, info } = await sharp(path)
      .rotate()
      .resize(PHASH_INPUT_SIZE, PHASH_INPUT_SIZE, { fit: 'fill' })
      .grayscale()
      .raw()
      .toBuffer({ resolveWithObject: true });
    if (info.channels !== 1) throw new Error(`Expected 1 channel, got ${info.channels}`);
    return { pixels: new Uint8Array(data), width, height };
  }
}
