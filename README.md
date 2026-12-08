# hanzio-nitro

Shared NitroUI native modules and `@nucss/core` utilities across mobile apps. Small, opt-in packages — zero domain code, zero app themes — so each app links only the Apple/Android frameworks it uses and can drop individual packages as official NitroUI modules ship.

## Packages

| Package | What it provides | Native frameworks |
| --- | --- | --- |
| [`@hanskristoffer/nitro-device`](packages/nitro-device) | Keychain/SharedPreferences secure storage, haptics (`impact`, `selection`, `notification`), native alerts/confirms/multi-button alerts, clipboard, `openExternalUrl`, `openInAppBrowser`, `shareTextFile`, `requestAppReview`, push permissions & APNs token bridge, app/device info, memory (`task_vm_info`) & uptime (`sysctl`), app-state & deep-link subscriptions. | UIKit, SafariServices, Security, StoreKit, UserNotifications, Darwin |
| [`@hanskristoffer/nitro-webview`](packages/nitro-webview) | Inline native `WKWebView` / `android.webkit.WebView` `HybridView` and `<WebView>` component with `window.ReactNativeWebView.postMessage` bridge and `onShouldStartLoadWithRequest`. | WebKit / `android.webkit.WebView` |
| [`@hanskristoffer/nitro-video`](packages/nitro-video) | Inline hardware-accelerated `AVPlayerLayer` / Android `VideoView` `HybridView` and `<VideoView>` surface (`sourceUrl`, `paused`, `muted`, `loop`, lifecycle events). | AVFoundation / `android.widget.VideoView` |
| [`@hanskristoffer/nitro-photos`](packages/nitro-photos) | Native single-image picker (`PHPickerViewController` on iOS) returning `{ uri, base64, width, height, mimeType }`. | PhotosUI |
| [`@hanskristoffer/nitro-apple-auth`](packages/nitro-apple-auth) | Native Sign in with Apple (`ASAuthorizationController` on iOS; `isAvailable() === false` on Android). | AuthenticationServices |
| [`@hanskristoffer/nitro-widgets`](packages/nitro-widgets) | iOS WidgetKit App Group JSON data bridge (`setWidgetData` + `reloadWidgets`) and generic `ActivityKit` Live Activities / Dynamic Island (`startLiveActivity`, `updateLiveActivity`, `endLiveActivity`, APNs push token & push-to-start listeners) with a standalone `HanzioWidgetModels` SwiftPM target for Widget Extensions. | WidgetKit, ActivityKit |
| [`@hanskristoffer/nitro-kit`](packages/nitro-kit) | Pure TypeScript + `@nucss/core` primitives: interactive `PanGestureRecognizer` `<Sheet>` + drag physics (`./sheet`), `<Pressable>`, `<RemoteImage>` with LRU `ImageLoader`, Better Auth cookie-jar plugin (`./auth`), MMKV/KV TanStack Query persister (`./query`), durable MMKV offline write queue (`./queue`), cold/warm deep-link listener (`./deeplink`), Hermes-safe `fetchWithTimeout`/`abortAfter` (`./network`), `useAppForeground` (`./lifecycle`), and Rolldown `orpcHermesPlugin` / `workspaceAliasesPlugin` (`./bundler`). | None (JS/TS only) |

## Usage in a NitroUI app

Install only the packages you need:

```bash
bun add @hanskristoffer/nitro-device @hanskristoffer/nitro-kit
```

Register each native package in your app's `app.json` under `modules` (if NitroUI autolinking doesn't pick it up automatically), then run:

```bash
bun run nitro-ui prepare
```

### iOS `AppDelegate` / `SceneDelegate` wiring (optional, for deep links & APNs)

Import `HanzioDevice` in your host app's `AppDelegate.swift` and `SceneDelegate.swift`:

```swift
import HanzioDevice

// In AppDelegate:
func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
  HanzioDeviceEvents.setDevicePushToken(deviceToken)
}

func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
  HanzioDeviceEvents.handleIncomingUrl(url)
  return true
}

// In SceneDelegate:
func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
  if let url = URLContexts.first?.url {
    HanzioDeviceEvents.handleIncomingUrl(url)
  }
}
```

### Testing in Bun (without native binaries)

Every package guards native Nitro module loading behind `'NitroModulesProxy' in globalThis` (`isNitroRuntimeAvailable()`), so unit tests run directly with `bun test` without mocking `nitro-core`. `@hanskristoffer/nitro-device` also exports `setDeviceAdapter` / `resetDeviceAdapter` for deterministic test overrides.

## Development

```bash
bun install
bun run codegen     # runs nitrogen in every native package
bun run typecheck   # checks every workspace package
bun run test        # runs unit tests across all packages
bun run check       # codegen + typecheck + test
```

## License

MIT © Kristoffer Hansen
