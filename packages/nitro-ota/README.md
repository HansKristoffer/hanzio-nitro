# `@hanskristoffer/nitro-ota`

Self-hosted, ECDSA P-256 (`ES256`) signed Over-The-Air (OTA) updates for NitroUI apps (iOS & Android), backed by static files on any S3-compatible bucket (Cloudflare R2, AWS S3, MinIO) — zero database, zero server.

## How it works

- **CLI-owned `<major>.<minor>` versioning:**
  - **1 native fingerprint = 1 Major (`1.0`, `2.0`, `3.0`...)** tracked globally per platform in `<app>/<platform>/majors.json` (reserved via `nitro-ota reserve-major` before `stamp` and native build).
  - **JS, bitmap image & font OTAs = next Minor (`1.1`, `1.2`, `2.1`...)** compiled as standalone Hermes `.hbc` bundles plus content-addressed bitmap images (`.png`/`.jpg`/`.webp`) and fonts (`.ttf`/`.otf`) served via NitroUI's `OTAAssetRegistry`. Vector assets (`.svg`/`.pdf`) stay in the native fingerprint and require a Major build.
  - **PR previews** publish to isolated `pr-<number>` channels signed with a separate preview key and display as **`1.pr-102.1`**, **`1.pr-102.2`**.
- **New store builds keep their own code:** `stamp` saves the newest update that the build already contains, so only a newer update or a `rollback` replaces the build's own code. `stamp` needs the full git history (`fetch-depth: 0`) and the bucket, with credentials or over `baseUrl`. Otherwise it fails.
- **Forced store upgrades (`minMajor`):** raise `policy.{ios,android}.minMajor` in `ota.json` on `main` (e.g. `minMajor: 2`) to block all `1.x` binaries and send them to the App Store / Google Play (persisted offline in `state.json`).
- **Crash & render-error safety:** pre-evaluation rollback (`evaluatingInProgress` marker + foreground-only boot threshold `2`), rollback of a release that used to work after five failed launches in a row, rollback on an uncaught error at startup, foreground watchdog (`bootWatchdogMs`, paused when backgrounded), single-retry mount recovery on both iOS and Android, and content-addressed (`sha256`) storage in a no-backup directory.
- **Fixes reach an app that keeps crashing:** if the app dies within 30 seconds of starting, the next launch looks for an update in native code, next to the app's own check. After three such crashes in a row, the app waits up to four seconds for that update before it starts.
- **Fast updates:** an update has only your own code and the images and fonts that changed, and most phones download just a patch ([below](#what-makes-updates-fast)).

## 1. One-time storage & keygen setup

Create an R2 (or S3-compatible) bucket behind a public HTTPS custom domain (e.g. `https://ota.example.com`). From your app's folder, install the package and run `init` to generate signing keys, write `ota.json`, register the module in `app.json`, and gitignore stamped `hanzio-ota.json` files in one step:

```bash
bun add @hanskristoffer/nitro-ota
bunx --no-install @hanskristoffer/nitro-ota init \
  --app myapp \
  --base-url https://ota.example.com \
  --keys-dir ~/ota-keys-myapp \
  --initial-major 1 \
  --ios-store-url https://apps.apple.com/app/id000000000 \
  --android-store-url https://play.google.com/store/apps/details?id=com.example.app
```

(Or generate keys individually with `bunx --no-install @hanskristoffer/nitro-ota keygen --key-id k1 --out-dir ./ota-keys`.)

Always pass `--no-install` and run the CLI from the app's folder. It handles your signing key, and plain `bunx` downloads and runs the newest version from npm when it can't find a local one.

Put `k1.private.pem` into a **GitHub Environment restricted to `main` and `release/*`** as `OTA_SIGNING_PRIVATE_KEY`, and `preview-1.private.pem` into a second one named `ota-preview`, restricted to `main`, as `OTA_PREVIEW_SIGNING_PRIVATE_KEY`. Delete `./ota-keys` locally.

Commit `ota.json` beside your app's `app.json`:

```json
{
  "app": "myapp",
  "baseUrl": "https://ota.example.com",
  "productionChannel": "production",
  "channel": "production",
  "initialMajor": 1,
  "nativeEpoch": 1,
  "publicKeys": {
    "k1": "<base64 SPKI DER from k1.public.txt>"
  },
  "signingKeyIds": ["k1"],
  "previewPublicKeys": {
    "preview-1": "<base64 SPKI DER from preview-1.public.txt>"
  },
  "previewSigningKeyIds": ["preview-1"],
  "bootWatchdogMs": 10000,
  "policy": {
    "ios": { "minMajor": 1, "storeUrl": "https://apps.apple.com/app/id000000000" },
    "android": { "minMajor": 1, "storeUrl": "https://play.google.com/store/apps/details?id=com.example.app" }
  }
}
```

## 2. Native setup

You need NitroUI 0.7.0 or newer. There is no native code to write: the package registers itself with NitroUI's own update hooks on both platforms, and debug builds always run your local code.

```bash
bun run nitro-ui prepare
```

Add the generated stamped resource to your `.gitignore`:

```gitignore
ios/NitroUI/hanzio-ota.json
android/app/src/main/assets/hanzio-ota.json
```

On iOS, ensure `ios/NitroUI/Info.plist` uses `$(MARKETING_VERSION)` for `CFBundleShortVersionString` so CLI Major injection (`MARKETING_VERSION=2.0`) takes effect. On Android, read `-PversionName` and `-PversionCode` in `android/app/build.gradle.kts`.

Run `doctor` from your app folder to verify the whole setup before cutting a store build:

```bash
bunx --no-install @hanskristoffer/nitro-ota doctor
```

`init` also sets `"ota": { "enabled": true }` in `app.json`, and every command that bundles your app needs it. It is NitroUI's own switch for store builds that take updates, so this package can't turn it on from outside.

### What makes updates fast

You don't have to set up any of this:

- **Only your code.** React and NitroUI stay in the store build. In a small test app that took an update from 191 KB to 5 KB. A new NitroUI or React version needs a new store build (the next Major).
- **Only what changed.** `publish` makes patches from the last three updates and from the bundle inside the store build, and `rollback` makes them too. A patch of up to 2 KB comes with the check itself, so there is nothing left to download. A phone that can't use a patch downloads the whole update.
- **No image twice.** `stamp` writes down which images and fonts the store build has, and phones only download new ones, up to six files at a time.
- **An early start.** The check starts together with the app, so the answer is usually there by the time `useOtaUpdates` asks. Everything after it uses the same connection.
- **Servers nearby.** Files end in `.bin`, which Cloudflare caches without a cache rule. The signed `.json` lists are not cached there, so phones see a new update right away. If you add a rule that caches them, they can be a minute old.

PR previews have no patches.

`publish --source-map-dir <dir>` writes `<platform>-<version>-<sha>.hbc.map`, which turns the stack trace of an update back into your code. Source maps contain your source code, so they never go to the bucket. The release workflow saves them as an artifact of the run.

## 3. App boot, PostHog telemetry & update check

Use `useOtaUpdates` from `@hanskristoffer/nitro-ota/react` (or `createOtaUpdater` from `@hanskristoffer/nitro-ota` outside React) to confirm boot, emit telemetry, check on launch & foreground with cooldown/deduplication, download updates, and handle mandatory reloads:

```tsx
import { subscribeAppState } from '@hanskristoffer/nitro-device';
import { formatOtaVersionSuffix, getOta, reportOtaBootError } from '@hanskristoffer/nitro-ota';
import { useOtaUpdates } from '@hanskristoffer/nitro-ota/react';

function AppShell() {
  const { storeUpdate } = useOtaUpdates({
    onBoot: (state) => {
      posthog.register({ ota_version: state.version, ota_major: state.major, ota_channel: state.channel });
      posthog.capture('ota_boot', state);
    },
    onUpdateReady: (reload) => {
      toast.show({ label: 'Update Available', actionLabel: 'Restart', onActionPress: reload });
    },
    subscribeForeground: (onForeground) =>
      subscribeAppState((appState) => {
        if (appState === 'active') onForeground();
      }),
  });

  if (storeUpdate) {
    return <StoreUpdateScreen storeUrl={storeUpdate.storeUrl} />;
  }
  // ...
}

// Version string for Settings: e.g. "MyApp v2.0 · OTA 2.3" (empty suffix in debug/unstamped builds)
const versionLabel = `MyApp v2.0${formatOtaVersionSuffix(getOta().getState())}`;
```

### Downloads

`onDownloadProgress` in `useOtaUpdates` and `createOtaUpdater` gets `{ downloadedBytes, totalBytes }` while an update downloads. The total grows when a patch doesn't work and the phone needs the whole update after all. An update that came with the check has no progress.

`getState().lastInstall` tells how the last download went, also after a restart: `outcome` (`staged` or `failed`), `method` (`patch`, `full` or `assets`), `downloadedBytes`, `durationMs`, `error`, and `afterCrash` when the native check did it. It is handy in the `ota_boot` event.

After a download that broke off, the next one goes on with the files that are already there.

A download that isn't the signed file is skipped for 24 hours, so a broken file in the bucket doesn't cost every phone a download per check.

For full manual control, call `ota.markReady()`, `ota.getState()`, `ota.check()`, `ota.download(sha256)`, `ota.stageRevertToEmbedded()`, and `ota.reload()` directly.

### Errors at startup

The first time an update runs, any uncaught error up to half a second after `markReady()` rolls it back right away. It doesn't matter if it comes from a screen, an effect or a timer. A rejected promise doesn't count, so a failed request is fine. The phone won't try that update again, so fix the error and publish a new one.

An error while the app is in the background is different, because an app can't do everything there. The update gets one more chance when the app is visible again.

Errors that an error boundary catches only count if you pass them on from there:

```tsx
componentDidCatch(error: Error) {
  reportOtaBootError(error, getOta()); // same time limit
}
```

### Developer channel & version switcher

When a non-production build is stamped with `--allow-dev-menu` (refused on `productionChannel`), developers can switch channels (including `pr-<number>` previews) and pin a specific release (`sha256`), `'latest'`, or `OTA_EMBEDDED_TARGET` (`'__embedded__'`). Use `useOtaDevMenu()` from `@hanskristoffer/nitro-ota/react` (or call `listDevTargets` / `selectDevTarget` / `resetDevTarget` directly):

```tsx
import { OTA_EMBEDDED_TARGET } from '@hanskristoffer/nitro-ota';
import { useOtaDevMenu } from '@hanskristoffer/nitro-ota/react';

function OtaDevMenu() {
  const { enabled, state, tracks, loading, busyKey, loadTargets, selectTarget, resetTarget } =
    useOtaDevMenu();
  if (!enabled) return null;
  // Render loadTargets(), compatible `tracks`, selectTarget(channel, 'latest' | sha256 | OTA_EMBEDDED_TARGET), resetTarget()
}
```

## 4. GitHub Actions workflows

Call the reusable workflows in `HansKristoffer/hanzio-nitro` directly (pin to a release tag), or copy the standalone templates in `templates/` if you need custom build steps:

- `HansKristoffer/hanzio-nitro/.github/workflows/ota-release.yml` (`templates/nitro-release.yml`) — push-to-`main` deploys (auto Minor vs Major + `sync-policy`), `release/*` `--ota-only` hotfixes, and `workflow_dispatch` (`deploy`, `rollback`, `prune`).
- `HansKristoffer/hanzio-nitro/.github/workflows/ota-pr-check.yml` (`templates/nitro-pr-check.yml`) — builds `refs/pull/<n>/merge` with zero secrets, shows changed native inputs in the run summary, and uploads the prebuilt bundle + assets artifact.
- `HansKristoffer/hanzio-nitro/.github/workflows/ota-pr-preview.yml` (`templates/nitro-pr-preview.yml`, optional) — posts the sticky PR comment (`<!-- nitro-ota-status -->`), publishes `pr-<number>` previews signed with the preview key, and deletes them when the PR closes.

Give the `ota-preview` environment the `OTA_R2_*` secrets and `OTA_PREVIEW_SIGNING_PRIVATE_KEY`. An R2 key can write to its whole bucket, and previews have to share the production bucket because the app finds both behind `baseUrl`. Keeping the PR's code away from that key is what protects production.

## Runbooks

- **Hotfixing `1.x` after `2.0` ships (`1.0 -> 1.1 -> 2.0 -> 2.1 -> 1.2`):** Branch `release/1.x` from the live `1.1` commit, apply your JS fix, and push. `nitro-release.yml` runs `--ota-only`, resolves `fp_1` → Major `1`, verifies `1.1` is an ancestor of `HEAD`, and publishes `1.2` without touching `2.0` (`fp_2`) or `policy.json`.
- **Forcing everyone to reload:** `publish --mandatory` reloads the app as soon as the update is there. A phone that missed it also reloads for the update after it, even if that one isn't mandatory.
- **Sunsetting `1.x`:** Set `policy.ios.minMajor = 2` (and Android) in `ota.json` on `main`. `sync-policy` updates `policy.json` in seconds; all `1.x` devices show the blocking store-update screen (persisted across airplane mode).
- **Rolling out slowly:** `publish --rollout 10` gives the update to 10% of phones. To reach more, run the same command on the same commit with a higher number (keep `--mandatory` if you used it). A lower number, even `0`, only affects phones that don't have the update yet. `rollback` removes it from every phone.
- **Rolling back:** Run `rollback`, or start `nitro-release.yml` by hand with that operation. Then revert the broken commit on `main`, or your next update or store build brings it back. Phones go back one update, even from a newer store build, because that can contain the broken code. With no earlier update they run their store build, even a broken one.
- **Forcing a new Major with no native file changes:** Bump `nativeEpoch` in `ota.json` (`1 -> 2`).
- **Zero-downtime key rotation:** Generate `k2`, add `k2` to `publicKeys` and set `signingKeyIds: ["k1", "k2"]`, bind per-key env vars `OTA_SIGNING_PRIVATE_KEY_K1` and `OTA_SIGNING_PRIVATE_KEY_K2` in `nitro-release.yml` (under `jobs.release.env`), ship a new Major, wait until `minMajor` passes older binaries, then drop `k1` and revert to single-key `OTA_SIGNING_PRIVATE_KEY`.
