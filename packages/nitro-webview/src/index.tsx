import type { ViewProps } from '@nucss/core';
import type { SharedViewProps } from 'nitro-ui-renderer';
import type { ComponentType } from 'react';
import type { HanzioWebView } from './HanzioWebView.nitro';

export type { HanzioWebView };

interface NativeWebViewHostProps extends SharedViewProps {
  uri: string;
  onMessage?: (data: string) => void;
  onNavigationUrl?: (url: string) => boolean;
  onLoadEnd?: () => void;
  onLoadError?: (message: string) => void;
}

declare module 'nitro-ui-renderer' {
  interface ViewDefinitionMap {
    HanzioWebView: { view: HanzioWebView; props: NativeWebViewHostProps };
  }
}

let cachedHost: ComponentType<NativeWebViewHostProps> | null | undefined;

function isNitroRuntime(): boolean {
  return typeof globalThis !== 'undefined' && 'NitroModulesProxy' in globalThis;
}

export function getWebViewHost(): ComponentType<NativeWebViewHostProps> | null {
  if (cachedHost !== undefined) return cachedHost;
  if (!isNitroRuntime()) {
    cachedHost = null;
    return null;
  }
  const { registerView, viewPropsSetters } =
    require('nitro-ui-renderer') as typeof import('nitro-ui-renderer');
  const { HanzioWebView: HybridWebView } = require('#nitro/HanzioWebView') as {
    HanzioWebView: new () => HanzioWebView;
  };
  cachedHost = registerView('HanzioWebView', () => new HybridWebView(), {
    ...viewPropsSetters,
    uri: (view, uri) => {
      view.uri = uri ?? '';
    },
    onMessage: (view, cb) => {
      view.onMessage = cb;
    },
    onNavigationUrl: (view, cb) => {
      view.onNavigationUrl = cb;
    },
    onLoadEnd: (view, cb) => {
      view.onLoadEnd = cb;
    },
    onLoadError: (view, cb) => {
      view.onLoadError = cb;
    },
  }) as unknown as ComponentType<NativeWebViewHostProps>;
  return cachedHost;
}

export interface WebViewProps {
  uri: string;
  onMessage?: (data: string) => void;
  onShouldStartLoadWithRequest?: (url: string) => boolean;
  onLoadEnd?: () => void;
  onError?: (message: string) => void;
  className?: string;
  layout?: ViewProps['layout'];
}

export function WebView({
  uri,
  onMessage,
  onShouldStartLoadWithRequest,
  onLoadEnd,
  onError,
  className,
  layout,
}: WebViewProps) {
  const Host = getWebViewHost();
  if (!Host) return null;

  const { View } = require('@nucss/core') as typeof import('@nucss/core');

  return (
    <View className={className} layout={layout ?? { flex: 1 }}>
      <Host
        uri={uri}
        onMessage={onMessage}
        onNavigationUrl={onShouldStartLoadWithRequest}
        onLoadEnd={onLoadEnd}
        onLoadError={onError}
        layout={{ flex: 1 }}
      />
    </View>
  );
}
