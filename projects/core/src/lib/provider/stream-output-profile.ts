export type StreamOutputQuality = 'hd' | 'fhd';

/** Output profiles for the composed livestream, not participant camera tracks. */
export const STREAM_OUTPUT_PROFILES = {
  hd: {width: 1280, height: 720, fps: 30, maxBitrate: 2_500_000},
  fhd: {width: 1920, height: 1080, fps: 30, maxBitrate: 4_000_000},
} as const;
