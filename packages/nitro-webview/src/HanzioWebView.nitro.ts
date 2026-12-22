import { Android, iOS } from 'nitro-core';
import type { View } from 'nitro-ui-renderer/hybrids';

export * from '#nitro/HanzioWebView';

@iOS({ language: 'swift', implementation: { className: 'HybridHanzioWebView' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioWebView' } })
export declare class HanzioWebView extends View {
  public constructor();
  uri: string;
  html: string;
  baseUrl: string;
  injectedScript: string;
  scrollEnabled: boolean;
  nested: boolean;
  opensLinksExternally: boolean;
  postToPage(json: string): void;
  runScript(source: string): void;
  onMessage?: (data: string, origin: string) => void;
  onNavigationUrl?: (url: string) => boolean;
  onLoadEnd?: (url: string) => void;
  onLoadError?: (statusCode: number, message: string) => void;
  onTerminate?: () => void;
}
