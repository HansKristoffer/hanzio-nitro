# @hanskristoffer/nitro-sync

Local-first sync engine for NitroUI (iOS & Android) that hides slow backend latency without requiring backend or API changes:

- **Synchronous MMKV reads on frame 1:** UI reads persisted snapshots immediately without spinners or async hydration waterfalls.
- **Native off-thread HTTP with ETag + SHA-256 byte-hash skip (`HanzioSync`):** Fetches on `URLSession` (iOS) / `HttpURLConnection` (Android) background threads, sends `If-None-Match` when available, and hashes raw response bytes natively with SHA-256. Unchanged polls never cross JSI into Hermes and never trigger `JSON.parse` or UI re-renders.
- **1-hop navigation prefetch graph:** Declares which resources each screen `needs`, what to prefetch 1 hop ahead (`next`), which screens run a live `poll` timer, and which screens `pauseAllReads` (e.g. checkout/payment). Leaving a screen aborts its in-flight prefetches natively via `cancelGroup`.
- **Event-driven refresh triggers & idle-aware polling:** Replaces global timers with domain triggers (`emit('orderCompleted')`), deterministic per-device jitter, automatic idle pause (`pauseAfterIdleMs`), and active-touch deferral.
- **Anti-flicker optimistic overlays:** `applyOverlay` updates UI in `<1 ms` and prevents stale in-flight background polls from reverting state until a subsequent fresh sync confirms.
- **Drop-in TanStack Query adapter (`@hanskristoffer/nitro-sync/tanstack`):** Plugs synchronous MMKV boot hydration, native off-thread `HanzioSync` `ETag` + SHA-256 skip inside `queryFn`, 1-hop screen prefetching, idle-aware polling, and anti-flicker overlays straight underneath an existing TanStack `QueryClient` with zero extra runtime dependencies.
- **Bun-test safe:** Guarded behind `'NitroModulesProxy' in globalThis`, falling back transparently to `fetch` + in-memory `KVStore` under `bun test`.

## Native Frameworks

- **iOS:** `Foundation`, `CryptoKit`
- **Android:** `java.net.HttpURLConnection`, `java.security.MessageDigest` (zero third-party Gradle dependencies)
