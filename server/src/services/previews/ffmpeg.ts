//Thin wrapper around the ffmpeg binary, used for video previews. TagPile bundles a binary
//through the `ffmpeg-static` package, so the operator sets up nothing. ffprobe is not needed:
//`ffmpeg -i` prints the duration and the frame rate.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { createRequire } from 'node:module';

const ffmpegStatic = loadFfmpegStatic();

//The standalone bundle does not contain `ffmpeg-static`, so a failed load must not stop the server.
function loadFfmpegStatic(): string | null {
  try {
    return createRequire(import.meta.url)('ffmpeg-static') as string | null;
  } catch {
    return null;
  }
}

/** Number of frames in a video strip. */
export const STRIP_FRAMES = 10;
/** The first and last strip frames sit this many video frames inside the video. */
export const FRAME_INSET = 3;

/** Finds the ffmpeg binary: the operator's `FFMPEG_PATH`, a binary next to the executable
 *  (standalone build), the bundled `ffmpeg-static` binary, then `ffmpeg` on the PATH. */
export function resolveFfmpegPath(override?: string | null): string {
  if (override) return override;
  const name = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  //Only a standalone executable has its own ffmpeg beside it. `node` does not.
  const sibling = join(dirname(process.execPath), name);
  if (!/^node(\.exe)?$/.test(basename(process.execPath)) && existsSync(sibling)) return sibling;
  if (ffmpegStatic && existsSync(ffmpegStatic)) return ffmpegStatic;
  return 'ffmpeg';
}

export type VideoInfo = { duration: number; fps: number };

/** Reads the duration (seconds) and frame rate from the text that `ffmpeg -i` prints. */
export function parseVideoInfo(stderr: string): VideoInfo | null {
  const d = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
  if (!d) return null;
  const duration = Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]);
  const fps = Number(/(\d+(?:\.\d+)?) fps/.exec(stderr)?.[1]);
  return { duration, fps: Number.isFinite(fps) && fps > 0 ? fps : 25 };
}

/** The seconds to sample. The first and last frame move in by `inset` video frames, and the
 *  rest are equally spaced between them. A short video gets fewer frames. */
export function frameTimes(
  { duration, fps }: VideoInfo,
  count = STRIP_FRAMES,
  inset = FRAME_INSET,
): number[] {
  const start = inset / fps;
  const end = duration - (inset + 1) / fps;
  if (!(end > start)) return [Math.max(0, duration / 2)];
  const n = Math.min(count, Math.floor((end - start) * fps) + 1);
  if (n <= 1) return [start];
  return Array.from({ length: n }, (_, i) => start + ((end - start) * i) / (n - 1));
}

function run(ffmpeg: string, args: string[], encoding: 'buffer' | 'utf8') {
  return new Promise<{ stdout: Buffer | string; stderr: string; failed: boolean }>(
    (resolve, reject) => {
      execFile(
        ffmpeg,
        ['-hide_banner', '-nostdin', ...args],
        { encoding: encoding as 'buffer', maxBuffer: 64 * 1024 * 1024, timeout: 30_000 },
        (error, stdout, stderr) => {
          //A missing binary is a setup error. Any other failure belongs to the one file.
          if (error && (error as NodeJS.ErrnoException).code === 'ENOENT') return reject(error);
          resolve({ stdout, stderr: String(stderr), failed: error !== null });
        },
      );
    },
  );
}

/** Duration and frame rate of a video, or null when ffmpeg cannot read it. */
export async function probeVideo(ffmpeg: string, path: string): Promise<VideoInfo | null> {
  //With no output file ffmpeg prints the stream info and exits with an error. That is normal.
  const { stderr } = await run(ffmpeg, ['-i', path], 'utf8');
  return parseVideoInfo(stderr);
}

/** One frame at `seconds` as a JPEG, or null when ffmpeg makes no frame. */
export async function extractFrame(
  ffmpeg: string,
  path: string,
  seconds: number,
): Promise<Buffer | null> {
  const { stdout, failed } = await run(
    ffmpeg,
    [
      '-v',
      'error',
      '-ss',
      seconds.toFixed(3),
      '-i',
      path,
      '-frames:v',
      '1',
      '-f',
      'image2pipe',
      '-c:v',
      'mjpeg',
      '-q:v',
      '3',
      'pipe:1',
    ],
    'buffer',
  );
  const frame = stdout as Buffer;
  return failed || frame.length === 0 ? null : frame;
}
