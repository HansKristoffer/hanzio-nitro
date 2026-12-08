import { Android, iOS, type HybridObject } from 'nitro-core';

export * from '#nitro/HanzioVideoTools';

@iOS({ language: 'swift', implementation: { className: 'HybridHanzioVideoTools' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioVideoTools' } })
export declare class HanzioVideoTools extends HybridObject {
  public constructor();
  /** Extracts a video's first frame as JPEG bytes scaled so its longer edge is at most `maxEdge` px. */
  generatePoster(url: string, maxEdge: number): Promise<ArrayBuffer>;
}
