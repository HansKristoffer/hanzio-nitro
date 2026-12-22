# `@hanskristoffer/nitro-ota`

Self-hosted, ECDSA P-256 (`ES256`) signed Over-The-Air (OTA) updates for NitroUI apps (iOS & Android), backed by static files on any S3-compatible bucket (Cloudflare R2, AWS S3, MinIO) — zero database, zero server.

## How it works

- **CLI-owned `<major>.<minor>` versioning:**
  - **1 native fingerprint = 1 Major (`1.0`, `2.0`, `3.0`...)** tracked globally per platform in `<app>/<platform>/majors.json` (reserved via `nitro-ota reserve-major` before `stamp` and native build).
  - **JS-only changes = next Minor (`1.1`, `1.2`, `2.1`...)** compiled as standalone Hermes `.hbc` bundles and published automatically to `<channel>/tracks/<fp>.json`.
  - **PR previews** publish to isolated `pr-<number>` channels signed with a separate preview key and display as **`1.pr-102.1`**, **`1.pr-102.2`**.
- **Forced store upgrades (`minMajor`):** raise `policy.{ios,android}.minMajor` in `ota.json` on `main` (e.g. `minMajor: 2`) to block all `1.x` binaries and send them to the App Store / Google Play (persisted offline in `state.json`).
- **Crash & render-error safety:** pre-evaluation rollback (`evaluatingInProgress` marker + foreground-only boot threshold `2`), foreground watchdog (`bootWatchdogMs`, paused when backgrounded), `Ota.reportBootError()` for root `ErrorBoundary`, single-retry mount recovery on both iOS and Android, and content-addressed (`sha256`) storage in a no-backup directory.

## 1. One-time storage & keygen setup

Create an R2 (or S3-compatible) bucket behind a public HTTPS custom domain (e.g. `https://ota.example.com`). From your app's folder, install the package and generate a production signing keypair (and optionally a separate preview keypair for `pull_request` previews):

```bash
bun add @hanskristoffer/nitro-ota
bunx --no-install @hanskristoffer/nitro-ota keygen --key-id k1 --out-dir ./ota-keys
bunx --no-install @hanskristoffer/nitro-ota keygen --key-id preview-1 --out-dir ./ota-keys
```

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

## 2. Install & patch `nitro-ui-runtime@0.4.0`

```bash
bunx --no-install @hanskristoffer/nitro-ota init-patch
bun install
bun run nitro-ui prepare
```

Add the generated stamped resource to your `.gitignore`:

```gitignore
ios/NitroUI/hanzio-ota.json
android/app/src/main/assets/hanzio-ota.json
```

On iOS, ensure `ios/NitroUI/Info.plist` uses `$(MARKETING_VERSION)` for `CFBundleShortVersionString` so CLI Major injection (`MARKETING_VERSION=2.0`) takes effect.

## 3. Native host hooks

### iOS (`AppDelegate.swift`)

```swift
import HanzioOta
import NitroUIRuntime
import UIKit

@main
final class AppDelegate: NitroUIAppDelegate {
  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    HanzioOtaBoot.registerReloader { [weak self] in self?.reloadRuntime() }
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  override func releaseBundleURL() -> URL { HanzioOtaBoot.releaseBundleURL() }
  override func didEvaluateReleaseBundle(at url: URL) { HanzioOtaBoot.didEvaluateReleaseBundle(at: url) }
  override func shouldRetryReleaseBundle(at url: URL, after error: Error) -> Bool {
    HanzioOtaBoot.shouldRetryReleaseBundle(at: url, after: error)
  }
  override func willMountReleaseRootWindow() { HanzioOtaBoot.willMountReleaseRootWindow() }
  override func shouldRetryReleaseMount(after error: Error) -> Bool {
    HanzioOtaBoot.shouldRetryReleaseMount(after: error)
  }
}
```

### Android (`MainActivity.kt`)

```kotlin
package com.example.myapp

import com.margelo.nitro.hanzio.ota.HanzioOtaBoot
import com.margelo.nitroui.runtime.NitroActivity
import java.io.File

class MainActivity : NitroActivity() {
  override fun releaseBundleFile(): File? = HanzioOtaBoot.releaseBundleFile(this)
  override fun didStartReleaseBundle(file: File?) = HanzioOtaBoot.didStartReleaseBundle(this, file)
  override fun shouldRetryReleaseBundle(file: File, error: Throwable): Boolean =
    HanzioOtaBoot.shouldRetryReleaseBundle(this, file, error)
}
```

## 4. App boot, PostHog telemetry & update check

```ts
import { getOta } from '@hanskristoffer/nitro-ota';

// Call inside a root useEffect after first successful React commit:
const ota = getOta();
ota.markReady();
const state = ota.getState();
posthog.register({ ota_version: state.version, ota_major: state.major, ota_channel: state.channel });
posthog.capture('ota_boot', state);

// In your root ErrorBoundary (e.g. OtaErrorBoundary) componentDidCatch:
ota.reportBootError(error.message);

// Background check on launch / foreground:
const result = await ota.check();
switch (result.status) {
  case 'store-update-required':
    // Render non-dismissable "Update in App Store / Play Store" screen (result.storeUrl)
    break;
  case 'ota-available':
    await ota.download(result.release.sha256);
    if (result.release.mandatory) ota.reload();
    break;
  case 'revert-to-embedded':
    ota.stageRevertToEmbedded();
    if (result.mandatory) ota.reload();
    break;
  case 'up-to-date':
  case 'disabled':
    break;
}
```

### Root React ErrorBoundary

Wrap your root tree so uncaught React render errors trigger an automatic rollback while the OTA boot is still unconfirmed (calling `ota.reportBootError()` is a no-op once `markReady()` has confirmed the boot):

```tsx
import { Component, type ReactNode } from 'react';
import { getOta } from '@hanskristoffer/nitro-ota';

export class OtaErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: Error) {
    getOta().reportBootError(error.message);
  }

  render() {
    return this.state.hasError ? null : this.props.children;
  }
}
```

### Developer channel & version switcher

When a non-production build is stamped with `--allow-dev-menu` (refused on `productionChannel`), developers can switch channels (including `pr-<number>` previews) and pin a specific release (`sha256`), `'latest'`, or `OTA_EMBEDDED_TARGET` (`'__embedded__'`):

```ts
import { getOta, OTA_EMBEDDED_TARGET } from '@hanskristoffer/nitro-ota';

const ota = getOta();
if (ota.getState().allowDevMenu) {
  const tracks = await ota.listDevTargets();
  const compatible = tracks.filter((t) => t.compatible); // matches this binary's fingerprint
  await ota.selectDevTarget('pr-102', 'latest'); // fetches, verifies, downloads & reloads
  await ota.selectDevTarget('staging', compatible[0]!.releases[1]!.sha256); // pin older minor
  await ota.selectDevTarget('staging', OTA_EMBEDDED_TARGET); // pin embedded <major>.0
  ota.resetDevTarget(); // return to defaultChannel + embedded
}
```

## 5. GitHub Actions workflows

Copy the templates into `.github/workflows/`:

- `templates/nitro-release.yml` — push-to-`main` deploys (auto Minor vs Major + `sync-policy`), `release/*` `--ota-only` hotfixes, and `workflow_dispatch` (`deploy`, `rollback`, `prune`).
- `templates/nitro-pr-check.yml` — builds `refs/pull/<n>/merge` and shows the exact changed native inputs, or how to fix a blocked PR, in the run summary. It runs the PR's code, so it has no secrets and reads the signed files over `baseUrl`.
- `templates/nitro-pr-preview.yml` (optional) — posts that result as one sticky PR comment (`<!-- nitro-ota-status -->`), publishes `pr-<number>` previews signed with the preview key, and deletes them when the PR closes. It has the secrets, so it never runs the PR's code.

Give the `ota-preview` environment the `OTA_R2_*` secrets and `OTA_PREVIEW_SIGNING_PRIVATE_KEY`. An R2 key can write to its whole bucket, and previews have to share the production bucket because the app finds both behind `baseUrl`. Keeping the PR's code away from that key is what protects production.

If you copied an older `nitro-pr-check.yml`, replace it: it gave the PR's code the bucket key and the preview signing key.

## Runbooks

- **Hotfixing `1.x` after `2.0` ships (`1.0 -> 1.1 -> 2.0 -> 2.1 -> 1.2`):** Branch `release/1.x` from the live `1.1` commit, apply your JS fix, and push. `nitro-release.yml` runs `--ota-only`, resolves `fp_1` → Major `1`, verifies `1.1` is an ancestor of `HEAD`, and publishes `1.2` without touching `2.0` (`fp_2`) or `policy.json`.
- **Sunsetting `1.x`:** Set `policy.ios.minMajor = 2` (and Android) in `ota.json` on `main`. `sync-policy` updates `policy.json` in seconds; all `1.x` devices show the blocking store-update screen (persisted across airplane mode).
- **Forcing a new Major with no native file changes:** Bump `nativeEpoch` in `ota.json` (`1 -> 2`).
- **Zero-downtime key rotation:** Generate `k2`, add `k2` to `publicKeys` and set `signingKeyIds: ["k1", "k2"]`, bind per-key env vars `OTA_SIGNING_PRIVATE_KEY_K1` and `OTA_SIGNING_PRIVATE_KEY_K2` in `nitro-release.yml` (under `jobs.release.env`), ship a new Major, wait until `minMajor` passes older binaries, then drop `k1` and revert to single-key `OTA_SIGNING_PRIVATE_KEY`.
