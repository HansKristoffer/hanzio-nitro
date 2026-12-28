import type { ViewProps } from '@nucss/nitro-ui';
import type { SharedViewProps } from 'nitro-ui-renderer';
import type { ComponentType } from 'react';
import type { HanzioWebView } from './HanzioWebView.nitro';

export type { HanzioWebView };

interface NativeWebViewHostProps extends SharedViewProps {
  uri?: string;
  html?: string;
  baseUrl?: string;
  injectedScript?: string;
  scrollEnabled?: boolean;
  nested?: boolean;
  opensLinksExternally?: boolean;
  onMessage?: (data: string, origin: string) => void;
  onNavigationUrl?: (url: string) => boolean;
  onLoadEnd?: (url: string) => void;
  onLoadError?: (statusCode: number, message: string) => void;
  onTerminate?: () => void;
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
    html: (view, html) => {
      view.html = html ?? '';
    },
    baseUrl: (view, baseUrl) => {
      view.baseUrl = baseUrl ?? '';
    },
    injectedScript: (view, script) => {
      view.injectedScript = script ?? '';
    },
    scrollEnabled: (view, enabled) => {
      view.scrollEnabled = enabled ?? true;
    },
    nested: (view, nested) => {
      view.nested = Boolean(nested);
    },
    opensLinksExternally: (view, open) => {
      view.opensLinksExternally = Boolean(open);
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
    onTerminate: (view, cb) => {
      view.onTerminate = cb;
    },
  }) as unknown as ComponentType<NativeWebViewHostProps>;
  return cachedHost;
}

export interface WebViewProps {
  uri?: string;
  html?: string;
  baseUrl?: string;
  injectedScript?: string;
  scrollEnabled?: boolean;
  nested?: boolean;
  opensLinksExternally?: boolean;
  /**
   * The page called `window.ReactNativeWebView.postMessage(text)`. Frames inside
   * the page can't. If the page can navigate elsewhere, check `origin` before you
   * trust the message. It is `'null'` for `html` without a `baseUrl`, and empty
   * if an outdated Android WebView can't tell who sent it, a frame included.
   */
  onMessage?: (data: string, origin: string) => void;
  onShouldStartLoadWithRequest?: (url: string) => boolean;
  onLoadEnd?: (url: string) => void;
  onError?: (statusCode: number, message: string) => void;
  onTerminate?: () => void;
  className?: string;
  layout?: ViewProps['layout'];
}

export function WebView({
  uri,
  html,
  baseUrl,
  injectedScript,
  scrollEnabled = true,
  nested = false,
  opensLinksExternally = false,
  onMessage,
  onShouldStartLoadWithRequest,
  onLoadEnd,
  onError,
  onTerminate,
  className,
  layout,
}: WebViewProps) {
  const Host = getWebViewHost();
  if (!Host) return null;

  const { View } = require('@nucss/nitro-ui') as typeof import('@nucss/nitro-ui');

  return (
    <View className={className} layout={layout ?? { flex: 1 }}>
      <Host
        uri={uri}
        html={html}
        baseUrl={baseUrl}
        injectedScript={injectedScript}
        scrollEnabled={scrollEnabled}
        nested={nested}
        opensLinksExternally={opensLinksExternally}
        onMessage={onMessage}
        onNavigationUrl={onShouldStartLoadWithRequest}
        onLoadEnd={onLoadEnd}
        onLoadError={onError}
        onTerminate={onTerminate}
        // `flex: 1` would only work if the caller made the wrapper a flex box.
        layout={{ width: '100%', height: '100%' }}
      />
    </View>
  );
}
