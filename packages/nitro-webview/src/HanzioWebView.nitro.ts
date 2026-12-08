import { Android, iOS } from 'nitro-core';
import type { View } from 'nitro-ui-renderer/hybrids';

export * from '#nitro/HanzioWebView';

@iOS({ language: 'swift', implementation: { className: 'HybridHanzioWebView' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioWebView' } })
export declare class HanzioWebView extends View {
  public constructor();
  uri: string;
  onMessage?: (data: string) => void;
  onNavigationUrl?: (url: string) => boolean;
  onLoadEnd?: () => void;
  onLoadError?: (message: string) => void;
}
