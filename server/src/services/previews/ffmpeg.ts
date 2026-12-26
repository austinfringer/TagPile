import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { createRequire } from 'node:module';

const ffmpegStatic = loadFfmpegStatic();

function loadFfmpegStatic(): string | null {
  try {
    return createRequire(import.meta.url)('ffmpeg-static') as string | null;
  } catch {
    return null;
  }
}

export const STRIP_FRAMES = 10;
export const FRAME_INSET = 3;

export function resolveFfmpegPath(override?: string | null): string {
  if (override) return override;
  const name = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const sibling = join(dirname(process.execPath), name);
  if (!/^node(\.exe)?$/.test(basename(process.execPath)) && existsSync(sibling)) return sibling;
  if (ffmpegStatic && existsSync(ffmpegStatic)) return ffmpegStatic;
  return 'ffmpeg';
}

export type VideoInfo = { duration: number; fps: number };

export function parseVideoInfo(stderr: string): VideoInfo | null {
  const d = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
  if (!d) return null;
  const duration = Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]);
  const fps = Number(/(\d+(?:\.\d+)?) fps/.exec(stderr)?.[1]);
  return { duration, fps: Number.isFinite(fps) && fps > 0 ? fps : 25 };
}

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
          if (error && (error as NodeJS.ErrnoException).code === 'ENOENT') return reject(error);
          resolve({ stdout, stderr: String(stderr), failed: error !== null });
        },
      );
    },
  );
}

export async function probeVideo(ffmpeg: string, path: string): Promise<VideoInfo | null> {
  const { stderr } = await run(ffmpeg, ['-i', path], 'utf8');
  return parseVideoInfo(stderr);
}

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
