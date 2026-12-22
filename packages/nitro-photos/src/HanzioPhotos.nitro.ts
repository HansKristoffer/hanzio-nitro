import { Android, iOS, type HybridObject } from 'nitro-core';

export * from '#nitro/HanzioPhotos';

export interface PickedPhoto {
  uri: string;
  /** Empty when picked with `includeBase64: false`. */
  base64: string;
  width: number;
  height: number;
  mimeType: string;
}

@iOS({ language: 'swift', implementation: { className: 'HybridHanzioPhotos' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioPhotos' } })
export declare class HanzioPhotos extends HybridObject {
  public constructor();
  isAvailable(): boolean;
  /** `maxDimension` 0 keeps the original size. */
  pickPhoto(
    quality: number,
    maxDimension: number,
    includeBase64: boolean,
  ): Promise<PickedPhoto | undefined>;
}
