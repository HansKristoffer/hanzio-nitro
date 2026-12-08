import type { SharedViewProps } from 'nitro-ui-renderer';
import type { ComponentType } from 'react';
import type { HanzioVideoTools } from './HanzioVideoTools.nitro';
import type { HanzioVideoView } from './HanzioVideoView.nitro';

export type { HanzioVideoTools, HanzioVideoView };

export interface VideoViewProps extends SharedViewProps {
  sourceUrl: string;
  paused?: boolean;
  muted?: boolean;
  loop?: boolean;
  showsControls?: boolean;
  onReady?: (width: number, height: number, durationSeconds: number) => void;
  onLoadError?: (message: string) => void;
  onEnded?: () => void;
}

declare module 'nitro-ui-renderer' {
  interface ViewDefinitionMap {
    HanzioVideoView: { view: HanzioVideoView; props: VideoViewProps };
  }
}

let cachedHost: ComponentType<VideoViewProps> | null | undefined;
let cachedTools: HanzioVideoTools | null | undefined;

function isNitroRuntime(): boolean {
  return typeof globalThis !== 'undefined' && 'NitroModulesProxy' in globalThis;
}

export function getVideoViewHost(): ComponentType<VideoViewProps> | null {
  if (cachedHost !== undefined) return cachedHost;
  if (!isNitroRuntime()) {
    cachedHost = null;
    return null;
  }
  const { registerView, viewPropsSetters } =
    require('nitro-ui-renderer') as typeof import('nitro-ui-renderer');
  const { HanzioVideoView: HybridVideoView } = require('#nitro/HanzioVideoView') as {
    HanzioVideoView: new () => HanzioVideoView;
  };
  cachedHost = registerView('HanzioVideoView', () => new HybridVideoView(), {
    ...viewPropsSetters,
    sourceUrl: (view, url) => {
      view.sourceUrl = url ?? '';
    },
    paused: (view, paused) => {
      view.paused = Boolean(paused);
    },
    muted: (view, muted) => {
      view.muted = Boolean(muted);
    },
    loop: (view, loop) => {
      view.loop = Boolean(loop);
    },
    showsControls: (view, showsControls) => {
      view.showsControls = Boolean(showsControls);
    },
    onReady: (view, cb) => {
      view.onReady = cb;
    },
    onLoadError: (view, cb) => {
      view.onLoadError = cb;
    },
    onEnded: (view, cb) => {
      view.onEnded = cb;
    },
  }) as unknown as ComponentType<VideoViewProps>;
  return cachedHost;
}

export async function generateVideoPoster(url: string, maxEdge = 640): Promise<ArrayBuffer | undefined> {
  if (!isNitroRuntime()) return undefined;
  if (cachedTools === undefined) {
    try {
      const mod = require('#nitro/HanzioVideoTools') as {
        HanzioVideoTools: new () => HanzioVideoTools;
      };
      cachedTools = new mod.HanzioVideoTools();
    } catch {
      cachedTools = null;
    }
  }
  if (!cachedTools) return undefined;
  return cachedTools.generatePoster(url, maxEdge);
}

export function VideoView({
  sourceUrl,
  paused = true,
  muted = false,
  loop = false,
  showsControls = false,
  onReady,
  onLoadError,
  onEnded,
  ...rest
}: VideoViewProps) {
  const Host = getVideoViewHost();
  if (!Host) return null;

  return (
    <Host
      sourceUrl={sourceUrl}
      paused={paused}
      muted={muted}
      loop={loop}
      showsControls={showsControls}
      onReady={onReady}
      onLoadError={onLoadError}
      onEnded={onEnded}
      {...rest}
    />
  );
}
