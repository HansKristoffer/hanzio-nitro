# hanzio-nitro

Shared NitroUI native modules and `@nucss/nitro-ui` utilities across mobile apps. Small, opt-in packages — zero domain code, zero app themes — so each app links only the Apple/Android frameworks it uses and can drop individual packages as official NitroUI modules ship.

## Local development

Run `bun install --frozen-lockfile` and `bun run playground` for the interactive catalog.
See [Playground and local linking](playground/README.md) to build the app or test
source edits in a consumer without publishing a version.

## Packages

| Package | What it provides | Native frameworks |
| --- | --- | --- |
| [`@hanskristoffer/nitro-device`](packages/nitro-device) | Keychain / Android Keystore secure storage, Hermes crypto (`randomBytes`, `digest`), live network reachability (`NWPathMonitor` / `ConnectivityManager`), haptics (`impact`, `selection`, `notification`), native alerts/confirms/multi-button alerts, clipboard, `openExternalUrl`, `openInAppBrowser`, `shareTextFile`, `requestAppReview`, push permissions, APNs token & notification tap bridge, Home Screen Quick Actions, app/device info, memory (`task_vm_info`) & uptime (`sysctl`), app-state & deep-link subscriptions. | UIKit, Network, CryptoKit, SafariServices, Security, StoreKit, UserNotifications, Darwin |
| [`@hanskristoffer/nitro-webview`](packages/nitro-webview) | Inline native `WKWebView` / `android.webkit.WebView` `HybridView` and `<WebView>` with weak message handler, `window.ReactNativeWebView.postMessage` + `postToPage` / `runScript`, inline `html`/`baseUrl`, `injectedScript`, `nested` scroll mode, HTTP `>= 400` error reporting, and `onTerminate` crash recovery. | WebKit / `android.webkit.WebView` |
| [`@hanskristoffer/nitro-video`](packages/nitro-video) | Inline hardware-accelerated `AVPlayerViewController` / Android `VideoView` `HybridView` and `<VideoView>` with audio-session playback activation, auto-pause on unmount, PiP, `showsControls`, `(width, height, duration)` ready callback, and `generateVideoPoster`. | AVFoundation, AVKit / `android.widget.VideoView` |
| [`@hanskristoffer/nitro-photos`](packages/nitro-photos) | Native single-image picker (`PHPickerViewController` on iOS) returning `{ uri, base64, width, height, mimeType }`, with `quality`, `maxDimension` and `includeBase64` options. | PhotosUI |
| [`@hanskristoffer/nitro-apple-auth`](packages/nitro-apple-auth) | Native Sign in with Apple (`ASAuthorizationController` on iOS; `isAvailable() === false` on Android). | AuthenticationServices |
| [`@hanskristoffer/nitro-widgets`](packages/nitro-widgets) | iOS WidgetKit App Group JSON bridge (off-main-thread deduplicated `setWidgetData`, `hasInstalledWidget`, `reloadWidgets`) and generic `ActivityKit` Live Activities (`startLiveActivity`, `updateLiveActivity`, `endLiveActivity`, `endAllLiveActivities`, `dismissEndedLiveActivities`, APNs push token & push-to-start listeners) with Unix-ms APNs-safe timestamps and a standalone `HanzioWidgetModels` SwiftPM target for Widget Extensions. | WidgetKit, ActivityKit |
| [`@hanskristoffer/nitro-ui`](packages/nitro-ui) | Native OS UI controls & sheets: [`<BlurDrawer>`](#blur-drawer), `<ModalScreen>` (`UISheetPresentationController` with fractional `detents`), `<PopoverView>` (`UIPopoverPresentationController` / `PopupWindow`), `<ContextMenuView>`, `<MenuButton>`, `<HeaderButtons>`, `<HeaderBar>` (large title, subtitle and search field), `<SwitchView>`, `<SliderView>`, `<DatePickerView>`, `<TextFieldView>`, `<TextAreaView>`, `<RefreshControlView>`, `<SymbolIconView>` (cached SF Symbols + `preloadSymbols`), `<SwipeActionsView>`, `<SegmentedControlView>`, `<ActivityIndicatorView>`, `dismissKeyboard`, `isReduceMotionEnabled`, `showToast`, and full-screen pinch-zoom `presentImageViewer`. | UIKit |
| [`@hanskristoffer/nitro-qr`](packages/nitro-qr) | Opt-in native QR/barcode scanner `<QrScannerView>` (`AVCaptureSession` running off main thread) + `getCameraPermissionStatus` / `requestCameraPermission` (kept separate because it requires `NSCameraUsageDescription`). | AVFoundation (Camera) |
| [`@hanskristoffer/nitro-kit`](packages/nitro-kit) | Pure TypeScript + `@nucss/nitro-ui` primitives: morphing floating `<Tray.Root>` ([`./tray`](#morphing-tray)), interactive `PanGestureRecognizer` `<Sheet>` + drag physics (`./sheet`), a photo that shrinks to a small title while the page scrolls ([`./collapsing-header`](#collapsing-photo-header)), `<Dialog>` (`./dialog`), `<OtpInput>` (`./otp`), `<Skeleton>` & `<SkeletonGroup>` (`./skeleton`), headless `<Tabs>` (`./tabs`), `<Accordion>` (`./accordion`), `<Pressable>` with width-normalized native press scale, `useScrollEdgeFade`, `<RemoteImage>` with LRU `ImageLoader`, Better Auth cookie-jar plugin (`./auth`), MMKV/KV TanStack Query persister (`./query`), durable MMKV offline write queue with foreground + network auto-flush (`./queue`), cold/warm deep-link listener (`./deeplink`), Hermes-safe `fetchWithTimeout`/`abortAfter` (`./network`), `useAppForeground` (`./lifecycle`), and Rolldown `orpcHermesPlugin` / `workspaceAliasesPlugin` (`./bundler`). | None (JS/TS only) |
| [`@hanskristoffer/nitro-ota`](packages/nitro-ota) | Self-hosted ECDSA P-256 (`ES256`) signed OTA updates for iOS & Android backed by static R2/S3 files: CLI-owned `<major>.<minor>` versioning, global `majors.json`, fast-forward `gitSha` ancestry checks, forced store upgrades (`minMajor`), foreground-watchdog & render-error crash rollback, content-addressed `sha256` storage, isolated `pr-<number>` preview signing key & dev switcher, `pr-report` sticky PR comments, and reusable GitHub Actions workflow templates. | CryptoKit, Foundation / `java.security` |
| [`@hanskristoffer/nitro-sync`](packages/nitro-sync) | Local-first sync engine for NitroUI: synchronous MMKV reads on frame 1, typed 1-hop navigation prefetch graph (`needs` / `next` / `pauseAllReads`), event-driven refresh triggers, idle-aware screen polling with per-device jitter, anti-flicker optimistic overlays, `useResource` React hooks, drop-in TanStack Query adapter (`./tanstack`), and native off-thread HTTP (`HanzioSync`) with `ETag` + SHA-256 byte-hash skip so unchanged responses never cross JSI into Hermes. | CryptoKit, Foundation / `java.net.HttpURLConnection`, `java.security` |
| [`@hanskristoffer/nitro-blur`](packages/nitro-blur) | Cross-platform native blur, progressive blur, vibrancy, and Liquid Glass: `<BlurView>`, `<ProgressiveBlurView>` (100% public stepped masked blur bands on iOS & Android), `<VibrancyView>`, `<LiquidGlassView>` (iOS 26+ `UIGlassEffect`, Android 13+ AGSL `RuntimeShader` lens, automatic frosted blur fallback on older OS), `<LiquidGlassButton>`, `<LiquidGlassContainer>` (`UIGlassContainerEffect` merging on iOS 26+), calibrated iOS material presets (`materialFor`), and `isLiquidGlassAvailable()`. | UIKit, QuartzCore / `android.graphics.RenderEffect`, `RuntimeShader` (AGSL) |

### What Android doesn't have yet

Every package builds for Android, but these parts only work on iOS. Photo and QR calls reject there, and the others log a warning and do nothing.

| Package | Missing on Android |
| --- | --- |
| `nitro-device` | Push tokens, notification taps, app shortcuts and the review prompt. `requestPushPermission` returns the current status without asking, and `openInAppBrowser` opens the browser app. |
| `nitro-photos` | The picker. Check `isPhotoPickerAvailable()`. |
| `nitro-qr` | The scanner. Check `isQrScannerAvailable()`. |
| `nitro-ui` | `SymbolIconView`, `systemImage` in `SwipeActionsView` (actions use text labels), `presentImageViewer`, `pageSheet`, `formSheet`, `detents` and `showGrabber` of `ModalScreen`, `clearButtonMode` of `TextFieldView`, the `systemImage` and `subtitle` of menu items, the `menuTitle` of `ContextMenuView`, `placement`, `separate` and `prominent` of `HeaderButtons`, `largeTitle` of `HeaderBar`, and `RefreshControlView`. On Android 11 and older, `BlurDrawer` shows the tint without the blur. |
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

### Overlays

Use `<ModalScreen presentation="fullScreenModal" backgroundColor="#00000000">` for a custom overlay above the native toolbar. The presented `viewController` owns its bounds, safe areas and keyboard inset. A transparent presentation lets the content animate its own entrance and exit.

Use the kit's `renderContainer` prop on `Dialog` and `Sheet` to wrap their content in this host for the full transition. On Android, `Sheet` supports drag dismissal. On iOS, use `pageSheet` with `detents` for the system sheet. Include a full-height option for large text. At accessibility sizes the sheet uses the largest offered height, even if the user changes text size while it is open.

### Swipe actions

Wrap an opaque row in `SwipeActionsView` and set `resetKey` to the item's stable ID. A short swipe reveals the buttons. A full swipe runs the **first** action, so put a reversible action first. Tapping the row closes the buttons.

Use the same IDs and handler for an accessible `MenuButton` in the row. iOS renders optional SF Symbols above each title. Android uses text buttons and exposes the actions to TalkBack.

### Android haptics

NitroUI modules can't add permissions to your app, so add this one to `AndroidManifest.xml`. Without it, haptics do nothing and log a warning.

```xml
<uses-permission android:name="android.permission.VIBRATE" />
```

### Tailwind

Tailwind skips `node_modules`, so `<Sheet>` loses part of its layout unless you point it at `nitro-kit`. The path is relative to your CSS file:

```css
@import "@nucss/tailwind";
@source "../node_modules/@hanskristoffer/nitro-kit/src";
```

### Morphing tray

`@hanskristoffer/nitro-kit/tray` brings [Morphlet](https://github.com/rit3zh/morphlet)'s floating tray pattern to NitroUI. Use NitroUI 0.7 and nucss 0.6. Place `Tray.Content` last under a screen-sized positioned container. It covers that container, so keep it outside scroll views and clipped rows. The caller supplies the surface and backdrop colors.

```tsx
import { useState } from 'react';
import { Text, View } from '@nucss/nitro-ui';
import { Tray } from '@hanskristoffer/nitro-kit/tray';

function Picker() {
  const [size, setSize] = useState('Small');
  return (
    <View className="relative flex flex-1 items-center">
      <Tray.Root animation="smooth">
        <Tray.Trigger morph className="rounded-full bg-white px-4 py-2">
          <Text>{size}</Text>
        </Tray.Trigger>
        <Tray.Content className="bg-white p-5" backdropClassName="bg-black/30" accessibilityLabel="Size">
          <Tray.Header><Tray.Title>Choose a size</Tray.Title></Tray.Header>
          <Tray.Body>
            {['Small', 'Medium', 'Extra large'].map(option => (
              <Tray.Close key={option} onPress={() => setSize(option)} className="py-3">
                <Text>{option}</Text>
              </Tray.Close>
            ))}
          </Tray.Body>
        </Tray.Content>
      </Tray.Root>
    </View>
  );
}
```

- The morph keeps the trigger mounted and hidden. On dismissal the card targets its current bounds and fades into the live label, including changes made by the closing tap ([Morphlet PR #1](https://github.com/rit3zh/morphlet/pull/1)).
- Control `Tray.Root` with `open` and `onOpenChange`, or use `defaultOpen`. Set `animated={false}` for reduced motion. Transitions are `morph`, `slide`, `fade`, and `scale`. Animation accepts `default`, `smooth`, `snappy`, `bouncy`, or `{ response: 0.4, dampingFraction: 0.9 }` with response in seconds.
- Put named `Tray.View` children directly inside one `Tray.Body`. The first opens by default. Set `defaultView` or control `view` with `onViewChange`. Call `useTray()` inside the root for `setView`, `goBack`, `canGoBack`, `setFullScreen`, and `close`. Set `resetOnClose={false}` to preserve navigation. Use `<Tray.Morph value={key}>` to animate a content change.
- Set `dismissible={false}` to require explicit dismissal, or `draggable={false}` to disable just the swipe. Use `fullScreen` on content or a named view to fill the safe area.

### Collapsing photo header

A large picture that shrinks while the page scrolls and then stays on top. As the title of the page scrolls under it, a small title glides in on the picture, and the background behind that deepens from the first scroll. It all follows the finger and not a timer. Scrolling only moves native views, so nothing renders or lays out.

```tsx
import {
  CollapsingHeader,
  CollapsingHeaderHeading,
  useCollapsingHeader,
} from '@hanskristoffer/nitro-kit/collapsing-header';

const header = useCollapsingHeader();

<Sheet open onClose={close} showGrabber={false} onScroll={header.onScroll}>
  <CollapsingHeader
    controller={header}
    height={248}
    media={<RemoteImage uri={photo} className="absolute inset-0" />}
    actions={<CloseButton />}
    collapsedBackground={<View className="h-full" style={{ background: gradient }} />}
    collapsedContent={<View className="pt-16 pb-3 px-5">…</View>}
  >
    <CollapsingHeaderHeading>
      <Text role="heading">{title}</Text>
    </CollapsingHeaderHeading>
    {page}
  </CollapsingHeader>
</Sheet>
```

It works the same in a plain `ScrollView`. The header shrinks to the height of `collapsedContent`, so give that room for the buttons above its text. Without a `CollapsingHeaderHeading`, the small title is there once the picture is small. Pass `animated={false}` for Reduce Motion, and the title only fades.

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

### Blur drawer

To blur the native header too, wrap the navigator in `BlurDrawer`. The stack owns the
title and back button. A drawer mounted inside a screen only covers that screen’s content.
The menu slides over the stationary stack and the footer fades in without sliding.
Use `bottomFade` to fade a long menu out behind the footer.

```tsx
import { BlurDrawer, useBlurDrawer } from '@hanskristoffer/nitro-ui';
import { Pressable } from '@hanskristoffer/nitro-kit';
import { Text } from '@nucss/nitro-ui';

function MenuToggle() {
  const { toggle, isOpen } = useBlurDrawer();
  return (
    <Pressable onPress={toggle}>
      <Text>{isOpen ? 'Close menu' : 'Open menu'}</Text>
    </Pressable>
  );
}

function Home() {
  return (
    <>
      <MenuToggle />
      <Content />
    </>
  );
}

function AppStack() {
  return (
    <Stack.Navigator
      layout={({ children }) => (
        <BlurDrawer drawer={<Menu />} footer={<MenuBar />} bottomFade={84}>
          {children}
        </BlurDrawer>
      )}
    >
      <Stack.Screen name="Home" component={Home} />
    </Stack.Navigator>
  );
}
```

The screen, menu and footer share `useBlurDrawer()`. Its `open()`, `close()` and `toggle()`
are also available on a `BlurDrawerRef`. Use `defaultOpen` for the initial position or
`open` with `onOpenChange` to control it. `onTransitionEnd` reports the settled state.
Subscribe to `onProgress` only if you need per-frame updates. Progress runs from 0 to 1
and can exceed 1 when the user pulls past the end.

- `side` defaults to `"left"`. Set `"right"` to mirror the gesture, blur and panel.
  `drawerWidth` defaults to `"80%"`. `slideDistance` defaults to 40% of the view width, up to 172 points.
- `edgeWidth` limits where a swipe can start. It defaults to `"full"`. Set
  `gestureEnabled={false}` to disable swipes or `closeOnPressOutside={false}` to ignore outside taps.
- `tint` accepts `"auto"`, `"light"`, `"dark"` or a pair of translucent CSS colors
  such as `{ near: '#222b', far: '#2223' }`. `blurRadius` defaults to 24 and `blurFalloff`
  to 0.3, the share left at the far edge. iOS approximates 0–24 with public UIKit materials.
- `overKeyboard` defaults to true. Place the drawer near the root to cover the full screen.
  iOS relies on detecting UIKit’s keyboard window, which may change between OS versions.
  Set `overKeyboard={false}` to keep the overlay in the app window. Android can blur the
  keyboard uniformly only when the device allows cross-window blur.

Try [Drawer in the playground](playground/src/Drawer.tsx). Adapted from
[Mehdi Davoodi’s expo-blur-drawer](https://github.com/mahdidavoodi7/expo-blur-drawer)
under the [MIT license](packages/nitro-ui/BlurDrawer.LICENSE).

### Fading blur with glass buttons

Views blur what is drawn before them, so the order matters: content first, then the blur, then the buttons.

```tsx
import { LiquidGlassButton, ProgressiveBlurView } from '@hanskristoffer/nitro-blur';
import { View } from 'nitro-ui-renderer';

<View layout={{ flex: 1 }}>
  <PhotoGrid />
  <ProgressiveBlurView
    direction="blurredTopAndBottomClearCenter"
    blurAmount={100}
    blurRadius={40} // Android only, iOS uses blurAmount
    overlayColor="#101010bd"
    fadeOverlay
    isUserInteractionEnabled={false} // lets touches reach the grid
    layout={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
  />
  <LiquidGlassButton
    accessibilityLabel="Filter"
    onPress={openFilter}
    layout={{ position: 'absolute', top: 60, right: 20 }}
  >
    <FilterIcon />
  </LiquidGlassButton>
</View>
```

The button is Apple's Liquid Glass on iOS 26 and later, our own glass shader on Android 13 and later, and a frosted blur on older versions.

### Header buttons that morph between screens

`<HeaderButtons>` puts native buttons in the header of a `nitro-ui-navigation` stack. Render it once per screen.

```tsx
import { HeaderButtons } from '@hanskristoffer/nitro-ui';

// Home: two buttons, each with its own glass
<HeaderButtons
  buttons={[
    { id: 'search', title: 'Search', systemImage: 'magnifyingglass', androidIcon: SEARCH_PATH, separate: true, onPress: openSearch },
    { id: 'settings', title: 'Settings', systemImage: 'gearshape', androidIcon: SETTINGS_PATH, separate: true, onPress: openSettings },
  ]}
/>

// Thread: two buttons that share one piece of glass
<HeaderButtons
  buttons={[
    { id: 'terminal', title: 'Terminal', systemImage: 'terminal', androidIcon: TERMINAL_PATH, onPress: openTerminal },
    {
      id: 'more',
      title: 'More',
      systemImage: 'ellipsis',
      androidIcon: MORE_PATH,
      menu: [{ id: 'rename', title: 'Rename' }, { id: 'delete', title: 'Delete', destructive: true }],
      onSelect: (itemId) => runAction(itemId),
    },
  ]}
/>
```

On iOS 26 and later the system draws the glass and morphs it when you move between the screens. Older iOS versions and Android show normal header buttons.

`androidIcon` is the `d` attribute of a 24×24 SVG, like the ones on [Google Fonts Icons](https://fonts.google.com/icons). Without an icon the button shows its title.

`tintColor` on `<HeaderButtons>` colors all icons. A button can have its own, such as a close button in the text color next to a Save button in your accent color. A disabled `prominent` button is drawn as a normal one until it is enabled.

### Large title, search and pull to refresh

`<HeaderBar>` sets up the header of a `nitro-ui-navigation` stack. Render it once per screen, after the scroll view.

```tsx
import { HeaderBar, RefreshControlView } from '@hanskristoffer/nitro-ui';
import { ScrollView } from 'nitro-ui-renderer';

<ScrollView layout={{ flex: 1 }}>
  <RefreshControlView refreshing={isRefreshing} onRefresh={refresh} />
  {rows}
</ScrollView>
<HeaderBar largeTitle subtitle="9 units" searchPlaceholder="Search units" onSearchChange={setQuery} />
```

The title comes from the screen's `title` option. The subtitle needs iOS 26 or Android. With `largeTitle` the screen's scroll view or `List` starts below the header, so don't add padding for it. At accessibility text sizes iOS uses the inline title to avoid clipping. Changing the search text on iOS brings the first result below the header. Focusing the field alone keeps your place.

### Form controls

`<SwitchView>`, `<DatePickerView>` and `<TextFieldView>` are the system's own controls. You keep the value:

```tsx
<TextFieldView
  value={email}
  onChangeText={setEmail}
  onSubmit={() => passwordRef.current?.focus()}
  keyboardType="email"
  contentType="username" // lets the system offer saved passwords
  returnKey="next"
/>
<TextFieldView ref={passwordRef} value={password} onChangeText={setPassword} secure contentType="password" />
<SwitchView value={isOn} onValueChange={setIsOn} accessibilityLabel="Alerts" />
<DatePickerView value={date} onValueChange={setDate} maximumDate={new Date()} />
```

## Upgrading from 0.4 to 0.5

- **`nitro-kit` and `nitro-webview`** use [`@nucss/nitro-ui`](https://github.com/sakhnyuk/nucss/blob/v0.4.0/docs/MIGRATING-NITRO-UI.md) instead of `@nucss/core`, which nucss has deprecated. This matters if you use `<WebView>`, `<Pressable>`, `<RemoteImage>` or `<Sheet>`. Move your app to `@nucss/nitro-ui` first; its versions from 0.5 on need NitroUI 0.7. If your `package.json` pointed `@nucss/core` at `@nucss/nitro-ui`, remove that line.

## Upgrading from 0.2 to 0.3

- **`nitro-ota`** needs NitroUI 0.7.0 or newer, and `@nucss/core` 0.3.2 only goes up to 0.6.1. So leave `nitro-ota` out for now if you use nucss or our components that need it: `<WebView>`, `<Pressable>`, `<RemoteImage>` and `<Sheet>`. Otherwise, follow [the steps in its README](packages/nitro-ota#upgrading-from-02) and copy [the workflow files](packages/nitro-ota#4-github-actions-workflows) over your old ones. The other packages build with NitroUI 0.4.0 to 0.7.0.
- **Session cookie:** the Better Auth plugin now sends it to the auth server only. If your API has another origin, send it along yourself: `headers: { cookie: await authClient.getCookie() }`.
- **Secure storage** throws when it can't save or delete a value, instead of losing it quietly. Android now encrypts it. Old values are converted on first use, and going back to 0.2 after that signs people out.
- **Links on iOS:** copy the `SceneDelegate` code [above](#ios-appdelegate--scenedelegate-wiring-optional-for-deep-links--apns). With the old code, a link that starts the app gets lost.
- **WebView:** `onMessage` no longer gets messages from frames inside the page. A second argument says which origin a message came from. It's empty on Android phones whose WebView is too old to tell, and there frames still get through.
- **Photos and QR on Android:** the calls reject, because there is no picker or scanner there yet. They used to look like "cancelled" and "camera refused".
- **Live Activities:** `updateLiveActivity` keeps the fields you leave out. Pass `null` to clear one.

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
