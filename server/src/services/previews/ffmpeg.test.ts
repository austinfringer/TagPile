import { describe, expect, it } from 'vitest';
import { frameTimes, parseVideoInfo } from './ffmpeg.ts';

describe('parseVideoInfo', () => {
  it('reads the duration and frame rate', () => {
    const text = `  Duration: 00:01:02.50, start: 0.000000, bitrate: 300 kb/s
  Stream #0:0: Video: h264, yuv420p, 320x240, 25 fps, 25 tbr`;
    expect(parseVideoInfo(text)).toEqual({ duration: 62.5, fps: 25 });
  });

  it('uses 25 fps when the rate is missing, and fails with no duration', () => {
    expect(parseVideoInfo('Duration: 00:00:04.00, start: 0')).toEqual({ duration: 4, fps: 25 });
    expect(parseVideoInfo('Duration: N/A')).toBeNull();
  });
});

describe('frameTimes', () => {
  it('gives 10 equally spaced times that start and end 3 frames inside', () => {
    const times = frameTimes({ duration: 10, fps: 25 });
    expect(times).toHaveLength(10);
    expect(times[0]).toBeCloseTo(3 / 25);
    expect(times[9]).toBeCloseTo(10 - 4 / 25);
    const gaps = times.slice(1).map((t, i) => t - times[i]!);
    for (const gap of gaps) expect(gap).toBeCloseTo(gaps[0]!);
  });

  it('gives fewer frames for a very short video, and the middle for a tiny one', () => {
    expect(frameTimes({ duration: 0.4, fps: 25 }).length).toBeLessThan(10);
    expect(frameTimes({ duration: 0.1, fps: 25 })).toEqual([0.05]);
  });
});
