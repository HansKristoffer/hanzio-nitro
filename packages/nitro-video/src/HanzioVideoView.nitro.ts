import { Android, iOS } from 'nitro-core';
import type { View } from 'nitro-ui-renderer/hybrids';

export * from '#nitro/HanzioVideoView';

@iOS({ language: 'swift', implementation: { className: 'HybridHanzioVideoView' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioVideoView' } })
export declare class HanzioVideoView extends View {
  public constructor();
  sourceUrl: string;
  paused: boolean;
  muted: boolean;
  loop: boolean;
  showsControls: boolean;
  play(): void;
  pause(): void;
  onReady?: (width: number, height: number, durationSeconds: number) => void;
  onLoadError?: (message: string) => void;
  onEnded?: () => void;
}
