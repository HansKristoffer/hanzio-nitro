import type { SharedViewProps } from 'nitro-ui-renderer';
import type { ComponentType } from 'react';
import type { HanzioVideoView } from './HanzioVideoView.nitro';

export type { HanzioVideoView };

export interface VideoViewProps extends SharedViewProps {
  sourceUrl: string;
  paused?: boolean;
  muted?: boolean;
  loop?: boolean;
  onReady?: () => void;
  onLoadError?: (message: string) => void;
  onEnded?: () => void;
}

declare module 'nitro-ui-renderer' {
  interface ViewDefinitionMap {
    HanzioVideoView: { view: HanzioVideoView; props: VideoViewProps };
  }
}

let cachedHost: ComponentType<VideoViewProps> | null | undefined;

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

export function VideoView({
  sourceUrl,
  paused = true,
  muted = false,
  loop = false,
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
      onReady={onReady}
      onLoadError={onLoadError}
      onEnded={onEnded}
      {...rest}
    />
  );
}
