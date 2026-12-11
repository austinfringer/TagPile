//The contract between the preview cache (`PreviewService`) and its subsystems. A subsystem
//handles one kind of media: it accepts a set of extensions and turns a file on disk into a
//thumbnail plus optional named assets (for example the hover strip of a video).

/** A readable original on disk. Each generator reads it in the way it needs. */
export type PreviewSource = { path: string; extension: string; size: number };

/** Finds the original of a content hash. Throws when no readable copy exists. */
export type GetSource = (hash: string) => Promise<PreviewSource>;

/** Bytes with their content type. `info` is small JSON that the client needs to use the
 *  asset, for example the frame count of a strip. */
export type PreviewAsset = { mime: string; data: Buffer; info?: Record<string, unknown> };

export type GeneratedPreview = {
  thumbnail: PreviewAsset;
  /** Extra files by name, served by `GET /api/previews/:id/assets/:name`. */
  assets?: Record<string, PreviewAsset>;
};

export interface PreviewGenerator {
  /** The name of the media kind, sent to the client (`image`, `video`). */
  readonly kind: string;
  /** Lowercase extensions that this generator accepts. */
  readonly extensions: readonly string[];
  /** Makes the preview, or returns null when the file has none. A null result is cached; a
   *  thrown error is not. */
  generate(source: PreviewSource): Promise<GeneratedPreview | null>;
}
