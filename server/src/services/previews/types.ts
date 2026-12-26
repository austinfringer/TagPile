export type PreviewSource = { path: string; extension: string; size: number };

export type GetSource = (hash: string) => Promise<PreviewSource>;

export type PreviewAsset = { mime: string; data: Buffer; info?: Record<string, unknown> };

export type GeneratedPreview = {
  thumbnail: PreviewAsset;
  assets?: Record<string, PreviewAsset>;
};

export type FingerprintPixels = { pixels: Uint8Array; width: number; height: number };

export interface PreviewGenerator {
  readonly kind: string;
  readonly extensions: readonly string[];
  generate(source: PreviewSource): Promise<GeneratedPreview | null>;
  fingerprintPixels?(source: PreviewSource): Promise<FingerprintPixels | null>;
}
