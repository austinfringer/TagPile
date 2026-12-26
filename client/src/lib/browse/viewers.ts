import type { FileSummary } from '../api';

export type ViewerKind = 'image' | 'video' | 'audio' | 'none';

const VIDEO_EXTENSIONS = new Set([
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
]);
const IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'gif',
  'webp',
  'svg',
  'avif',
  'bmp',
  'ico',
  'cur',
  'apng',
  'jfif',
  'pjpeg',
  'pjp',
]);
const AUDIO_EXTENSIONS = new Set(['mp3', 'm4a', 'aac', 'ogg', 'opus', 'wav', 'flac']);

export function viewerKind(
  file: Pick<FileSummary, 'name' | 'type' | 'extension'> | undefined,
): ViewerKind {
  if (!file) return 'none';
  if (file.type === 'image') return 'image';
  const extension = (file.extension ?? /\.([^.]+)$/.exec(file.name)?.[1] ?? '').toLowerCase();
  if (IMAGE_EXTENSIONS.has(extension)) return 'image';
  if (VIDEO_EXTENSIONS.has(extension)) return 'video';
  if (AUDIO_EXTENSIONS.has(extension)) return 'audio';
  return 'none';
}
