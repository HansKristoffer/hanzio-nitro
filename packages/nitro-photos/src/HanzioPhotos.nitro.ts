import { Android, iOS, type HybridObject } from 'nitro-core';

export * from '#nitro/HanzioPhotos';

export interface PickedPhoto {
  uri: string;
  base64: string;
  width: number;
  height: number;
  mimeType: string;
}

@iOS({ language: 'swift', implementation: { className: 'HybridHanzioPhotos' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioPhotos' } })
export declare class HanzioPhotos extends HybridObject {
  public constructor();
  pickPhoto(quality: number): Promise<PickedPhoto | undefined>;
}
