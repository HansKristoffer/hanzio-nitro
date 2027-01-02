# Changelog

## [0.12.0](https://github.com/HansKristoffer/hanzio-nitro/compare/v0.11.0...v0.12.0) (2027-01-02)


### Features

* **kit:** add a photo header that shrinks to a small title while the page scrolls ([#35](https://github.com/HansKristoffer/hanzio-nitro/issues/35)) ([95099ad](https://github.com/HansKristoffer/hanzio-nitro/commit/95099adc5eecf349590f575c51477b29cbf196fd))

## [0.11.0](https://github.com/HansKristoffer/hanzio-nitro/compare/v0.10.0...v0.11.0) (2027-01-02)


### Features

* **ota:** fix apps stuck in a crash loop, and make updates 4x faster ([#33](https://github.com/HansKristoffer/hanzio-nitro/issues/33)) ([7c7cdca](https://github.com/HansKristoffer/hanzio-nitro/commit/7c7cdca6746626d50df7192735d85d96bd3b6164))

## [0.10.0](https://github.com/HansKristoffer/hanzio-nitro/compare/v0.9.0...v0.10.0) (2026-12-30)


### Features

* **kit:** add floating trays that morph from their trigger ([#31](https://github.com/HansKristoffer/hanzio-nitro/issues/31)) ([d9150f8](https://github.com/HansKristoffer/hanzio-nitro/commit/d9150f8e7846fbfee4b747c88a70b5be96cd23b5))
* **ui:** add a native blur drawer that can cover the navigation header ([9e33d08](https://github.com/HansKristoffer/hanzio-nitro/commit/9e33d08a7cd9ed86ce3752be7ec9e4a61a7de412))
* **ui:** refine native gestures, overlays and control animations ([6a23350](https://github.com/HansKristoffer/hanzio-nitro/commit/6a2335017dc32089d84b2ff2fa426a9648178c98))

## [0.9.0](https://github.com/HansKristoffer/hanzio-nitro/compare/v0.8.0...v0.9.0) (2026-12-29)


### Features

* **sync:** support native off-thread POST requests and async request descriptors ([fbc6332](https://github.com/HansKristoffer/hanzio-nitro/commit/fbc633286632bd5b3d585ee75f52ab982925e296))
* **sync:** support native off-thread POST requests and async request descriptors ([573ab51](https://github.com/HansKristoffer/hanzio-nitro/commit/573ab51f58ca871d5968143d2b8cc72d9b70b539))
* **ui,kit,blur:** add native TextArea, Slider, Popover, kit primitives, and interaction polish ([#28](https://github.com/HansKristoffer/hanzio-nitro/issues/28)) ([b97c1ba](https://github.com/HansKristoffer/hanzio-nitro/commit/b97c1ba3dad9016e233a4461cd62014d3ab418c8))

## [0.8.0](https://github.com/HansKristoffer/hanzio-nitro/compare/v0.7.0...v0.8.0) (2026-12-29)


### Features

* **ota:** updater hooks, init/doctor CLI, reusable workflows, rolledBackReason, parallel fetches & OTA assets ([#26](https://github.com/HansKristoffer/hanzio-nitro/issues/26)) ([af3b724](https://github.com/HansKristoffer/hanzio-nitro/commit/af3b724577858aa5cb6a153f7cba20a5b831c6d1))

## [0.7.0](https://github.com/HansKristoffer/hanzio-nitro/compare/v0.6.0...v0.7.0) (2026-12-29)


### Features

* **ui,kit:** add native BarChartView, glass Toast, render warmup, and polish ([#24](https://github.com/HansKristoffer/hanzio-nitro/issues/24)) ([b3bc074](https://github.com/HansKristoffer/hanzio-nitro/commit/b3bc0746307af67d18a319fe3f882d567ce2f53f))

## [0.6.0](https://github.com/HansKristoffer/hanzio-nitro/compare/v0.5.0...v0.6.0) (2026-12-29)


### Features

* **ui,kit,device:** untitled menu sections, button role default, and startup/haptics perf ([#22](https://github.com/HansKristoffer/hanzio-nitro/issues/22)) ([b6dc751](https://github.com/HansKristoffer/hanzio-nitro/commit/b6dc7514a2b25099c103e7b7546db240ddb72ff8))

## [0.5.0](https://github.com/HansKristoffer/hanzio-nitro/compare/v0.4.0...v0.5.0) (2026-12-28)


### ⚠ BREAKING CHANGES

* **kit:** nitro-kit and nitro-webview need @nucss/nitro-ui. nucss has deprecated @nucss/core.

### Features

* **kit:** use @nucss/nitro-ui instead of @nucss/core ([5769fdb](https://github.com/HansKristoffer/hanzio-nitro/commit/5769fdb160c7a11feb08fb4cf57fa7f6c56e7d10))
* **ui:** give header buttons their own color ([dd30a81](https://github.com/HansKristoffer/hanzio-nitro/commit/dd30a813999e1586bfef6a9b2ab58dfdd1673739))
* **ui:** give header buttons their own color ([bb88bef](https://github.com/HansKristoffer/hanzio-nitro/commit/bb88befe5ec3862f781d882746a4588caa87c586))


### Bug Fixes

* **kit:** close sheets on iOS when their content is dragged down ([03e6473](https://github.com/HansKristoffer/hanzio-nitro/commit/03e6473fe0ee1995876b067a184a31984f0e8f15))
* **ui:** show large titles from the first frame on iOS ([8959cc0](https://github.com/HansKristoffer/hanzio-nitro/commit/8959cc0a8db891a5f1878a99aaa0c3de711bba7d))
* **ui:** show large titles from the first frame on iOS ([99dd65c](https://github.com/HansKristoffer/hanzio-nitro/commit/99dd65ca3dbd04365081ec73989991e24745bb8e))
* **ui:** use a current search icon in Android headers ([c1086c1](https://github.com/HansKristoffer/hanzio-nitro/commit/c1086c1e0cbb9fd26c092e31d191da9e2ab8cab4))
* **ui:** use a current search icon in Android headers ([636a197](https://github.com/HansKristoffer/hanzio-nitro/commit/636a197d715aa44264781e8a3fbdd191d4835834))


### Performance Improvements

* **device:** read secure items from the Keychain once on iOS ([4d3d7b3](https://github.com/HansKristoffer/hanzio-nitro/commit/4d3d7b3f8fa7b2c312d1e89be6c3c65461a288ee))

## [0.4.0](https://github.com/HansKristoffer/hanzio-nitro/compare/v0.3.0...v0.4.0) (2026-12-28)


### Features

* **ui:** add HeaderBar, switch, date picker, text field and pull to refresh ([7396172](https://github.com/HansKristoffer/hanzio-nitro/commit/73961727efc3ce7ed34a6bb31c24bcc528780f19))
* **ui:** add native header, switch, date picker, text field and pull to refresh ([53a744a](https://github.com/HansKristoffer/hanzio-nitro/commit/53a744a5271fde93d35b6ce20a9f3f62aa335465))


### Bug Fixes

* **device:** don't crash on haptics without the vibrate permission ([c4a3961](https://github.com/HansKristoffer/hanzio-nitro/commit/c4a39611a828cf61758dcc5bfded67d3e1150bf4))
* **kit:** let sheets scroll and keep the backdrop behind them ([a5a2efb](https://github.com/HansKristoffer/hanzio-nitro/commit/a5a2efb28cf189dc081dbf90fc3e984d0dd53e74))
* make web views, sheets and haptics work in a real Android app ([7587a8d](https://github.com/HansKristoffer/hanzio-nitro/commit/7587a8d7bc335d9021721330cc8b925645b5d957))
* **webview:** show pages that use the full height ([eec58bb](https://github.com/HansKristoffer/hanzio-nitro/commit/eec58bbf48a445a96741e79205ca22b72cadde13))

## [0.3.0](https://github.com/HansKristoffer/hanzio-nitro/compare/v0.2.0...v0.3.0) (2026-12-28)


### ⚠ BREAKING CHANGES

* **ota:** nitro-ota needs NitroUI 0.7.0. Remove the patch, its patchedDependencies entry and the HanzioOtaBoot lines from your app. nitro-ota init-patch is gone.

### Features

* add native glass buttons, header buttons and a fading blur ([09ece24](https://github.com/HansKristoffer/hanzio-nitro/commit/09ece2498b947b6552305040556e3950615dadaf))
* **blur:** add glass buttons, a stronger Android blur and a fading overlay ([4677d43](https://github.com/HansKristoffer/hanzio-nitro/commit/4677d436cfcc3c03d80f6c728968f31ee0f1c7ac))
* **blur:** add nitro-blur native blur and Liquid Glass package ([71a6573](https://github.com/HansKristoffer/hanzio-nitro/commit/71a657333fd7b80f16895b5a029e905eb6bd082f))
* **blur:** add nitro-blur native blur and Liquid Glass package ([469f2c4](https://github.com/HansKristoffer/hanzio-nitro/commit/469f2c4c48d25c47c4db3e420f3ef9a02651a88e))
* **device:** make setStatusBarStyle work on Android ([e68c6da](https://github.com/HansKristoffer/hanzio-nitro/commit/e68c6da6a4130d89cc475fbe2136a9a1abe255a6))
* **ota:** use NitroUI's own update hooks instead of a runtime patch ([494f074](https://github.com/HansKristoffer/hanzio-nitro/commit/494f074e71d594507b095a964795eb9a1cfc203a))
* **photos:** add maxDimension and includeBase64 ([78a19c8](https://github.com/HansKristoffer/hanzio-nitro/commit/78a19c8d3afca8c347fe5a6811d761da345b6d09))
* **sync:** add @hanskristoffer/nitro-sync local-first sync engine ([cad29c1](https://github.com/HansKristoffer/hanzio-nitro/commit/cad29c18b6bf4680a77351c909bd8cdf10ab9d1f))
* **sync:** add @hanskristoffer/nitro-sync local-first sync engine ([ffcb4a9](https://github.com/HansKristoffer/hanzio-nitro/commit/ffcb4a9cc990e669d7c23c49a484ce5eae66561f))
* **sync:** add TanStack Query adapter with MMKV hydration and HanzioSync transport ([452da07](https://github.com/HansKristoffer/hanzio-nitro/commit/452da076ea45918ebaee2191eef33acdbbf5b6e5))
* **ui:** add native header buttons that morph between screens ([eee4c2c](https://github.com/HansKristoffer/hanzio-nitro/commit/eee4c2c7236d45c26ff00574316d35c60a6f1fae))


### Bug Fixes

* **android:** make device, sync, ui, video and webview compile ([0ade7ac](https://github.com/HansKristoffer/hanzio-nitro/commit/0ade7ac875e02bfd667319c7863cd9c7cd25d264))
* **android:** say so when a feature isn't there ([b34b397](https://github.com/HansKristoffer/hanzio-nitro/commit/b34b397afce578859d4ed3ede91d8dc90d75fb04))
* **apple-auth:** support a nonce and stop parallel sign-ins hanging ([ddded12](https://github.com/HansKristoffer/hanzio-nitro/commit/ddded12bcb967d4895669f3d5210e73ecc07c5c0))
* **blur:** show the blur behind a glass button on Android ([c247a70](https://github.com/HansKristoffer/hanzio-nitro/commit/c247a70a7afdfc6ca43178a7e12e8616f39426e3))
* **device:** encrypt secure storage on Android ([9bb4feb](https://github.com/HansKristoffer/hanzio-nitro/commit/9bb4feb4ff4073756a24d6d6db2fcd3e834378ac))
* **device:** fail loudly instead of running without security ([0ca87a0](https://github.com/HansKristoffer/hanzio-nitro/commit/0ca87a04eef2d1fa7e2d9d6bb13c1f3f744856cc))
* **device:** notice when an Android phone goes offline ([e8d7897](https://github.com/HansKristoffer/hanzio-nitro/commit/e8d7897e7e01acfea2b104ed6c2293cef4390f0e))
* **device:** open each deep link once ([996e2cc](https://github.com/HansKristoffer/hanzio-nitro/commit/996e2cc0f99fa53328961977dd0a07d6dcbc2c7d))
* **device:** stop shareTextFile crashing on iPad ([c91ae85](https://github.com/HansKristoffer/hanzio-nitro/commit/c91ae8564f4ffbb9a2d9ce8c3ee0095e19000f98))
* **ios:** make apple-auth, device, photos, qr, video and widgets compile ([77275de](https://github.com/HansKristoffer/hanzio-nitro/commit/77275de287e93f176c4f42c42aba7f7b9f3456e6))
* **ios:** open alerts, sheets and the photo picker after a closing screen ([af6f8e7](https://github.com/HansKristoffer/hanzio-nitro/commit/af6f8e766a4aecb0d670b58817bd375aa7db52ee))
* **kit:** keep the session cookie with the auth server ([4840dea](https://github.com/HansKristoffer/hanzio-nitro/commit/4840deaa2743b81776d3fe3c78e044ed5431c8b4))
* **kit:** make fetchWithTimeout cover the response body ([737da6b](https://github.com/HansKristoffer/hanzio-nitro/commit/737da6b2e58f689d5c60100be0576f9b5fb1bb28))
* **kit:** stop different images sharing one cache entry ([460ba91](https://github.com/HansKristoffer/hanzio-nitro/commit/460ba917a2c1e9f2b21cf302c1364461df3e866c))
* **kit:** stop the offline queue losing or repeating writes ([dcf0f3f](https://github.com/HansKristoffer/hanzio-nitro/commit/dcf0f3f2310f6e32cd27202415a45c138e2c5217))
* make every package build on iOS and Android, and fix 29 audit findings ([7560bfd](https://github.com/HansKristoffer/hanzio-nitro/commit/7560bfd84b138ff5bb5aecd030ab35d8ede6712e))
* **ota:** don't replace a new store build with an older update ([01f5756](https://github.com/HansKristoffer/hanzio-nitro/commit/01f575644a72ed2b3ff946bb2dc034f238ba8d91))
* **ota:** don't start a release that was rolled back after download ([189e9b9](https://github.com/HansKristoffer/hanzio-nitro/commit/189e9b942ad7c116cc83b55fd1f28fa1dad4a73d))
* **ota:** don't start an update when the phone can't save that it started ([3667c01](https://github.com/HansKristoffer/hanzio-nitro/commit/3667c01c42b22dca7cd9755f2657068c6dd6d1e7))
* **ota:** five update fixes we learned from NitroUI's own package ([ae17a59](https://github.com/HansKristoffer/hanzio-nitro/commit/ae17a5983bfc13e11c209c4132cd6d1eb79b29f2))
* **ota:** keep an update on phones when its rollout is lowered ([52713a7](https://github.com/HansKristoffer/hanzio-nitro/commit/52713a7ed001008ff30e75bd8c05c2c8d753a6a2))
* **ota:** keep build errors inside the PR report's table ([0ec3b12](https://github.com/HansKristoffer/hanzio-nitro/commit/0ec3b128690749855798e352c1c0311c57ed23c0))
* **ota:** keep pull request code away from the bucket key and the preview key ([5a23ddc](https://github.com/HansKristoffer/hanzio-nitro/commit/5a23ddca1ea5b67466002d7c81abed53c2ce164e))
* **ota:** keep the private signing key out of terminals and logs ([6ef3b62](https://github.com/HansKristoffer/hanzio-nitro/commit/6ef3b6246372c1a4d6e686919da3a3651afa1e75))
* **ota:** only run the installed CLI with the signing key ([898322c](https://github.com/HansKristoffer/hanzio-nitro/commit/898322cfb96ba393a8abe9e0ac5183eec9727b56))
* **ota:** roll back a release that starts crashing later ([f1bd57d](https://github.com/HansKristoffer/hanzio-nitro/commit/f1bd57d92994d660d60a4db05c835266b865be3e))
* **ota:** roll back at once when the first screen fails ([a489050](https://github.com/HansKristoffer/hanzio-nitro/commit/a489050546651c07904193b041a6a6cf513edcf3))
* **ota:** stop the CLI ignoring flags it doesn't know ([52be84c](https://github.com/HansKristoffer/hanzio-nitro/commit/52be84cd5f20d8f0e5f6bcc45257d20567f22099))
* **photos:** finish when the picker is swiped away ([bbd69dc](https://github.com/HansKristoffer/hanzio-nitro/commit/bbd69dc0cb21c6f65f6eef382337b9cd048b323b))
* **photos:** stop a second photo picker hanging the first ([e844d92](https://github.com/HansKristoffer/hanzio-nitro/commit/e844d92127641ca16b27ddee9ab8eb3e098fd7de))
* **sync:** deliver response chunks in order on iOS ([1beedef](https://github.com/HansKristoffer/hanzio-nitro/commit/1beedef65dd52212c51950073de4979e3cbe81a4))
* **sync:** harden native iOS/Android transport, sync engine races, and TanStack v5 adapter ([5f896fe](https://github.com/HansKristoffer/hanzio-nitro/commit/5f896fe83ed0b039283e7b06706d6929ad82ab1f))
* **sync:** keep a cancelled request from interrupting another one on Android ([b75add9](https://github.com/HansKristoffer/hanzio-nitro/commit/b75add98f2f4e4a18ef6640150d3a3e13dd7137f))
* **sync:** stop serving stale data after a clock change or a push ([c6b3d48](https://github.com/HansKristoffer/hanzio-nitro/commit/c6b3d486ce9c1171f333ee239c480876084eba4d))
* **ui:** make the menus and glass buttons behave like native ones ([fd38006](https://github.com/HansKristoffer/hanzio-nitro/commit/fd38006663b1e2efd6c01e3cd51ee1e0845268bc))
* **video:** show the picture on Android ([ef82871](https://github.com/HansKristoffer/hanzio-nitro/commit/ef828718441945c854450f2003d938e479f536ee))
* **webview:** accept messages from the page only, and say where they came from ([9432bb9](https://github.com/HansKristoffer/hanzio-nitro/commit/9432bb9df800212e49eb63388620ea8818fd0256))
* **widgets:** keep Live Activity fields an update leaves out ([a696eb8](https://github.com/HansKristoffer/hanzio-nitro/commit/a696eb8736744592a62595b63af37cca68620300))


### Performance Improvements

* **kit:** stop rewriting the whole query cache on every event ([4a66d6a](https://github.com/HansKristoffer/hanzio-nitro/commit/4a66d6acb0d14617fa4ac4bbf2f5b43be0f81f72))
* **ota:** halve the download of an update ([eb8217d](https://github.com/HansKristoffer/hanzio-nitro/commit/eb8217dd53618bd0f9ca2704310cf91baa0bf17f))
* **ota:** stop downloading the same update again ([8024e91](https://github.com/HansKristoffer/hanzio-nitro/commit/8024e91ae2d66d68c2d33f45965d188a985d0e7c))
* **sync:** stop rewriting the payload on every unchanged poll ([eb586a9](https://github.com/HansKristoffer/hanzio-nitro/commit/eb586a951767ab6a705e5914ee21cce3da80823a))

## [0.2.0](https://github.com/HansKristoffer/hanzio-nitro/compare/v0.1.0...v0.2.0) (2026-12-09)


### Features

* **ota:** add @hanskristoffer/nitro-ota self-hosted OTA package ([9325b86](https://github.com/HansKristoffer/hanzio-nitro/commit/9325b8693d07bc30597d9f65338f1607f53fc189))
* **ota:** add @hanskristoffer/nitro-ota self-hosted OTA package ([298d131](https://github.com/HansKristoffer/hanzio-nitro/commit/298d131315e8f8cab152f356241abceae17a8c7c))


### Bug Fixes

* **kit:** remove DOM globals, fix Better Auth plugin types, add KVStore.getAllKeys ([261deb9](https://github.com/HansKristoffer/hanzio-nitro/commit/261deb9714377cfd453512cd432d745a551fe6c5))
* **kit:** remove DOM lib globals, fix Better Auth plugin typing, add KVStore.getAllKeys and combined bundler plugin ([e9acc34](https://github.com/HansKristoffer/hanzio-nitro/commit/e9acc34bee4efce58735316258a31a5ead45b7e7))
* **kit:** support Better Auth URL/set-auth-cookie/Headers and Pressable disabled alias ([21d5f20](https://github.com/HansKristoffer/hanzio-nitro/commit/21d5f20065480c9e82659706cd8cbe92c8755288))
* **nitro-ota:** address dual-model review findings and harden workflows ([2174df5](https://github.com/HansKristoffer/hanzio-nitro/commit/2174df569e5bc3980b5ab1c40fd332e9cbf6a031))

## 0.1.0 (2026-12-08)


### Features

* add nitro-ui, nitro-qr, and T3-inspired native upgrades ([e72ddf9](https://github.com/HansKristoffer/hanzio-nitro/commit/e72ddf961c99eb175a8614b2a22a2f75233aee05))
* add nitro-widgets, requestAppReview, and nitro-kit helpers ([7c4085c](https://github.com/HansKristoffer/hanzio-nitro/commit/7c4085ca251f16dd5fe02736e418ef1365018008))
* initial hanzio-nitro monorepo with NitroUI native modules and kit ([a7cab85](https://github.com/HansKristoffer/hanzio-nitro/commit/a7cab858527aa6bd831cea1a7fd2dd922bb4d06b))
