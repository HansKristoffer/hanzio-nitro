# hanzio-nitro

Shared NitroUI native modules and `@nucss/core` utilities across mobile apps. Small, opt-in packages — zero domain code, zero app themes — so each app links only the Apple/Android frameworks it uses and can drop individual packages as official NitroUI modules ship.

## Packages

| Package | What it provides | Native frameworks |
| --- | --- | --- |
| [`@hanskristoffer/nitro-device`](packages/nitro-device) | Keychain / Android Keystore secure storage, Hermes crypto (`randomBytes`, `digest`), live network reachability (`NWPathMonitor` / `ConnectivityManager`), haptics (`impact`, `selection`, `notification`), native alerts/confirms/multi-button alerts, clipboard, `openExternalUrl`, `openInAppBrowser`, `shareTextFile`, `requestAppReview`, push permissions, APNs token & notification tap bridge, Home Screen Quick Actions, app/device info, memory (`task_vm_info`) & uptime (`sysctl`), app-state & deep-link subscriptions. | UIKit, Network, CryptoKit, SafariServices, Security, StoreKit, UserNotifications, Darwin |
| [`@hanskristoffer/nitro-webview`](packages/nitro-webview) | Inline native `WKWebView` / `android.webkit.WebView` `HybridView` and `<WebView>` with weak message handler, `window.ReactNativeWebView.postMessage` + `postToPage` / `runScript`, inline `html`/`baseUrl`, `injectedScript`, `nested` scroll mode, HTTP `>= 400` error reporting, and `onTerminate` crash recovery. | WebKit / `android.webkit.WebView` |
| [`@hanskristoffer/nitro-video`](packages/nitro-video) | Inline hardware-accelerated `AVPlayerViewController` / Android `VideoView` `HybridView` and `<VideoView>` with audio-session playback activation, auto-pause on unmount, PiP, `showsControls`, `(width, height, duration)` ready callback, and `generateVideoPoster`. | AVFoundation, AVKit / `android.widget.VideoView` |
| [`@hanskristoffer/nitro-photos`](packages/nitro-photos) | Native single-image picker (`PHPickerViewController` on iOS) returning `{ uri, base64, width, height, mimeType }`, with `quality`, `maxDimension` and `includeBase64` options. | PhotosUI |
| [`@hanskristoffer/nitro-apple-auth`](packages/nitro-apple-auth) | Native Sign in with Apple (`ASAuthorizationController` on iOS; `isAvailable() === false` on Android). | AuthenticationServices |
| [`@hanskristoffer/nitro-widgets`](packages/nitro-widgets) | iOS WidgetKit App Group JSON bridge (off-main-thread deduplicated `setWidgetData`, `hasInstalledWidget`, `reloadWidgets`) and generic `ActivityKit` Live Activities (`startLiveActivity`, `updateLiveActivity`, `endLiveActivity`, `endAllLiveActivities`, `dismissEndedLiveActivities`, APNs push token & push-to-start listeners) with Unix-ms APNs-safe timestamps and a standalone `HanzioWidgetModels` SwiftPM target for Widget Extensions. | WidgetKit, ActivityKit |
| [`@hanskristoffer/nitro-ui`](packages/nitro-ui) | Native OS UI controls & sheets: `<ModalScreen>` (`UISheetPresentationController` with fractional `detents`), `<ContextMenuView>`, `<MenuButton>`, `<SymbolIconView>` (cached SF Symbols + `preloadSymbols`), `<SwipeActionsView>`, `<SegmentedControlView>`, `<ActivityIndicatorView>`, `dismissKeyboard`, and full-screen pinch-zoom `presentImageViewer`. | UIKit |
| [`@hanskristoffer/nitro-qr`](packages/nitro-qr) | Opt-in native QR/barcode scanner `<QrScannerView>` (`AVCaptureSession` running off main thread) + `getCameraPermissionStatus` / `requestCameraPermission` (kept separate because it requires `NSCameraUsageDescription`). | AVFoundation (Camera) |
| [`@hanskristoffer/nitro-kit`](packages/nitro-kit) | Pure TypeScript + `@nucss/core` primitives: interactive `PanGestureRecognizer` `<Sheet>` + drag physics (`./sheet`), `<Pressable>`, `<RemoteImage>` with LRU `ImageLoader`, Better Auth cookie-jar plugin (`./auth`), MMKV/KV TanStack Query persister (`./query`), durable MMKV offline write queue with foreground + network auto-flush (`./queue`), cold/warm deep-link listener (`./deeplink`), Hermes-safe `fetchWithTimeout`/`abortAfter` (`./network`), `useAppForeground` (`./lifecycle`), and Rolldown `orpcHermesPlugin` / `workspaceAliasesPlugin` (`./bundler`). | None (JS/TS only) |
| [`@hanskristoffer/nitro-ota`](packages/nitro-ota) | Self-hosted ECDSA P-256 (`ES256`) signed OTA updates for iOS & Android backed by static R2/S3 files: CLI-owned `<major>.<minor>` versioning, global `majors.json`, fast-forward `gitSha` ancestry checks, forced store upgrades (`minMajor`), foreground-watchdog & render-error crash rollback, content-addressed `sha256` storage, isolated `pr-<number>` preview signing key & dev switcher, `pr-report` sticky PR comments, and reusable GitHub Actions workflow templates. | CryptoKit, Foundation / `java.security` |
| [`@hanskristoffer/nitro-sync`](packages/nitro-sync) | Local-first sync engine for NitroUI: synchronous MMKV reads on frame 1, typed 1-hop navigation prefetch graph (`needs` / `next` / `pauseAllReads`), event-driven refresh triggers, idle-aware screen polling with per-device jitter, anti-flicker optimistic overlays, `useResource` React hooks, drop-in TanStack Query adapter (`./tanstack`), and native off-thread HTTP (`HanzioSync`) with `ETag` + SHA-256 byte-hash skip so unchanged responses never cross JSI into Hermes. | CryptoKit, Foundation / `java.net.HttpURLConnection`, `java.security` |
| [`@hanskristoffer/nitro-blur`](packages/nitro-blur) | Cross-platform native blur, progressive blur, vibrancy, and Liquid Glass: `<BlurView>`, `<ProgressiveBlurView>` (100% public stepped masked blur bands on iOS & Android), `<VibrancyView>`, `<LiquidGlassView>` (iOS 26+ `UIGlassEffect`, Android 13+ AGSL `RuntimeShader` lens, automatic frosted blur fallback on older OS), `<LiquidGlassContainer>` (`UIGlassContainerEffect` merging on iOS 26+), calibrated iOS material presets (`materialFor`), and `isLiquidGlassAvailable()`. | UIKit, QuartzCore / `android.graphics.RenderEffect`, `RuntimeShader` (AGSL) |

### What Android doesn't have yet

Every package builds for Android, but these parts only work on iOS. Photo and QR calls reject there, and the others log a warning and do nothing.

| Package | Missing on Android |
| --- | --- |
| `nitro-device` | Push tokens, notification taps, app shortcuts and the review prompt. `requestPushPermission` returns the current status without asking, and `openInAppBrowser` opens the browser app. |
| `nitro-photos` | The picker. Check `isPhotoPickerAvailable()`. |
| `nitro-qr` | The scanner. Check `isQrScannerAvailable()`. |
| `nitro-ui` | `SymbolIconView`, the actions in `SwipeActionsView`, `presentImageViewer`, and the `presentation`, `detents` and `showGrabber` of `ModalScreen`. |
| `nitro-apple-auth`, `nitro-widgets` | Everything, since these are Apple features. Check `isAppleSignInAvailable()` and `isLiveActivitySupported()`. |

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

```swift
// In AppDelegate.swift:
import HanzioDevice

func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
  HanzioDeviceEvents.setDevicePushToken(deviceToken)
}

// In SceneDelegate.swift:
import HanzioDevice
import UIKit

// A link that starts the app. `getInitialUrl()` returns it.
override func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
  if let url = options.urlContexts.first?.url ?? options.userActivities.first?.webpageURL {
    HanzioDeviceEvents.handleIncomingUrl(url)
  }
  super.scene(scene, willConnectTo: session, options: options)
}

// Links to the running app, first the app's own scheme and then universal links. They go to `subscribeIncomingUrl`.
// Before NitroUI 0.7, leave out `override` and the `super` line in these two.
override func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
  super.scene(scene, openURLContexts: contexts)
  if let url = contexts.first?.url {
    HanzioDeviceEvents.handleIncomingUrl(url)
  }
}

override func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
  super.scene(scene, continue: userActivity)
  if let url = userActivity.webpageURL {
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
bun run check:android  # compiles every package's Kotlin in a real NitroUI app (JDK 17 + Android SDK)
bun run check:ios      # the same for Swift (Mac with Xcode 27)
```

`check` never compiles Swift or Kotlin, so run the native checks after changing either. CI runs all of them.

### Releasing

Merging the release-please PR tags a release. `release.yml` then runs every CI job on that tag and publishes the packages to npm if all of them pass.

npm accepts our `NPM_TOKEN` for this [until January 2027](https://docs.npmjs.com/about-access-tokens). After that every package needs a [trusted publisher](https://docs.npmjs.com/trusted-publishers). It needs npm 11.15 and two-factor login. Run this right before a release, because one that isn't used within two days expires, and has to go with `npm trust revoke` before you can add it again:

```bash
for name in device webview video photos apple-auth widgets ui qr kit ota sync blur; do
  npm trust github "@hanskristoffer/nitro-$name" --repo HansKristoffer/hanzio-nitro --file release.yml --allow-publish --yes
  sleep 2 # npm asks for this
done
```

A new package can't have a trusted publisher yet, so publish its first version yourself with `npm publish --access public` in its folder.

## License

MIT © Kristoffer Hansen
