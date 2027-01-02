# Hanzio Playground

Run the private app from the repository root. It imports the workspace sources
directly and needs no accounts, app environment variables or npm release.

```sh
bun install --frozen-lockfile
bun run playground
```

Keep the server running. In another terminal at the same root, run one build.
Choose a connected device or a running simulator when prompted.

```sh
bun run playground ios       # Mac with Xcode
bun run playground android   # JDK 17 and Android SDK
```

The launcher creates missing native projects from the pinned NitroUI CLI.
Subsequent builds reuse them. The bundle ID is `com.hanzio.playground`. To test
on a physical iPhone, select your signing team in `playground/ios/NitroUI.xcodeproj`
and use `bun run playground ios --device <UDID>`. Use an available bundle ID
if your team requires one. The native projects are ignored, including signing
changes. The separate `native-check` fixture still regenerates its projects.

## Things to try

- Push a detail screen and swipe back or use Android Back.
- In Sheets, compare two rows and thirty. Reach “End of sheet”, scroll back to
  the first row and drag down. On iOS compare the UIKit detents with the gesture sheet.
- In Sheets, open the photo sheet and scroll. The picture shrinks and stays, and the title moves onto it.
  The close button never moves.
- Hold the glass button on supported iOS devices. Force the solid fallback to
  compare it with older iOS versions and Android.
- In Drawer, swipe right and check that the notebook list covers the header and back
  button. Android Back should close the menu and leave you on the same screen.
  Scroll the list and select a notebook. Switch sides and try a left swipe. Open it
  again while typing a quick note, then tap outside or use the footer to return to the draft.
- Edit the headline, dismiss the keyboard, disable the slider and move it after re-enabling.
- Switch between single and stacked bars and scrub across the chart.
- Compare taps with long presses and toggle press feedback.

Use Debug for Fast Refresh. Edit `packages/nitro-kit/src/Pressable.tsx` to see a
shared change here or in a linked app. Rebuild for Swift or Kotlin edits. After
spec edits run `bun run codegen`, then `bun run playground prepare` and rebuild.
Use `--release` on a build command for an embedded bundle that runs without the server.

## Link another NitroUI app

One-time setup in the consuming app, with both repos installed locally:

1. Copy Hanzio's `scripts/hanzio.ts` to `scripts/hanzio.ts` in the app.
2. Add `.hanzio-local/` to the app's `.gitignore` and `"./scripts/hanzio.ts"`
   to the beginning of `bundler.plugins` in `app.json`. Keep existing plugins and
   native module paths. The plugin is inactive when unlinked.
3. Add these entries to the app's package scripts.

```json
{
  "hanzio:link": "bun scripts/hanzio.ts link",
  "hanzio:status": "bun scripts/hanzio.ts status",
  "hanzio:unlink": "bun scripts/hanzio.ts unlink"
}
```

Then run the following in the app, using the path to a trusted checkout.

```sh
bun run hanzio:link ../hanzio-nitro
bun run hanzio:status
# Restart the app's dev server and rebuild. Iterate in Hanzio.
bun run hanzio:unlink
# Restart the dev server and rebuild to use the installed packages again.
```

The linker finds direct `@hanskristoffer/nitro-*` dependencies installed under
the app's `node_modules`. It swaps each directory or symlink for a link to
`packages/<name>`, resolves shared peers from the app and runs `nitro-ui prepare`.
The original installs and a copy of the unlink script stay in `.hanzio-local/`
so unlink works even if the Hanzio checkout moves. Neither command changes the
app's dependency versions or lockfile.

Unlink before running an install or changing dependency versions. If another
install has already replaced a link, move that replacement aside, unlink, then
run the app's frozen install. Keep `.hanzio-local/` until the originals are restored.
For spec edits run codegen in Hanzio and prepare in the app before rebuilding.

When editing on Linux and building on a Mac, sync the two source revisions and
install dependencies separately on each host. Run the link command on the Mac
with its own path. Avoid syncing `node_modules`, `.nitro` or `.hanzio-local`.
