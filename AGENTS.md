# hanzio-nitro

Shared NitroUI native modules and `@nucss/nitro-ui` utilities. Thin layer over NitroUI (`nitro-core`, `nitro-ui-renderer`, `@nucss/nitro-ui`).

## Rules

1. **Zero domain code.** No app-specific themes, colors, bundle IDs, routes, auth flows, or feature flags. Everything visual or behavioral is parameterized by the caller.
2. **Small, opt-in packages.** Keep Apple/Android framework links separated by package (`WebKit`, `AVFoundation`, `PhotosUI`, `AuthenticationServices`) so apps never pay for unused frameworks and can drop a package when official NitroUI modules replace it.
3. **Unique Nitro namespaces.** Every native package owns a unique `cxxNamespace`, `apple.moduleName`, and `android.cxxLibName` (`HanzioDevice`, `HanzioWebView`, `HanzioVideo`, `HanzioPhotos`, `HanzioAppleAuth`, `HanzioWidgets`, `HanzioUI`, `HanzioQr`, `HanzioOta`, `HanzioSync`, `HanzioBlur`).
4. **Bun-test safe.** Never top-level import `nitro-core`, `nitro-ui-renderer` constructors, or `#nitro/*` bindings unconditionally. Guard runtime native access behind `'NitroModulesProxy' in globalThis`.
5. **Commit generated Nitrogen bindings.** Published NitroUI modules ship `nitrogen/generated` in the npm tarball (matching `nitro-ui-glass` and `nitro-mmkv`). Run `bun run codegen` after changing any `.nitro.ts` spec.
6. **Call JS from the main thread in Kotlin.** `callOnUI` (import it from `com.margelo.nitro.core`) calls straight into JS. When Android calls you on another thread, as `ConnectivityManager` and `@JavascriptInterface` do, post to the main looper first. Swift's `callAndForget` works from any thread.
7. **Missing features speak up.** A function that can't work on a platform rejects its promise or logs a warning, and is listed under "What Android doesn't have yet" in the README.
8. **The OTA store exists twice.** Change `HanzioOtaStore.kt` and `HanzioOtaStore.swift` together, each with its test in `android-tests` and `swift-tests`. The same goes for `HanzioOtaUpdateClient`, `HanzioOtaPatch` and `HanzioOtaSelection`.
9. **The OTA selection and file names exist three times.** `HanzioOtaSelection` (Kotlin, Swift) repeats `selectOtaAction` from `src/core/selection.ts`, and `parseReleases` repeats the keys from `src/cli/config.ts`. After a change, run `bun test/generate-parity.ts` in `packages/nitro-ota`. All three languages test against the `test/parity.json` it writes.

## Commands

- `bun run codegen` — regenerate `nitrogen/generated` for all native packages
- `bun run typecheck` — TypeScript check across all packages
- `bun run test` — run all Bun unit tests
- `bun run check` — run codegen, typecheck, and tests. It compiles no Swift or Kotlin.
- `bun run check:android` / `bun run check:ios` — compile every package in a real NitroUI app (`native-check/`). Run them after any native change. Without a Mac, the `ios` job in CI is your Swift compiler.
