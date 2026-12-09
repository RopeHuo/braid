# Release

Packaging uses [electron-builder](https://www.electron.build/). The macOS build
target is Apple Silicon (`arm64`) and produces a DMG and a zip under `dist/`.

## Build

```bash
pnpm dist:mac              # ad-hoc signed when no Developer ID is installed
pnpm dist:mac:notarized    # Developer ID signed and notarized
```

The `after-pack` hook detects a `Developer ID Application` identity. If one is
present, it leaves signing to electron-builder. If none is present, it ad-hoc
signs the bundle so the app still runs on Apple Silicon. `spctl` will reject an
ad-hoc build until it is signed and notarized.

## Signed and notarized build

Prerequisites:

1. A `Developer ID Application` certificate and its private key in the login
   keychain. Verify with:

   ```bash
   security find-identity -v -p codesigning
   ```

2. Notarization credentials in the environment:

   ```bash
   export APPLE_ID="you@example.com"
   export APPLE_TEAM_ID="YOURTEAMID"
   export APPLE_APP_SPECIFIC_PASSWORD="xxxx-xxxx-xxxx-xxxx"
   ```

Then:

```bash
pnpm dist:mac:notarized
```

electron-builder signs with the discovered identity, submits the app to Apple,
and staples the ticket. Verify with:

```bash
codesign --verify --deep --strict --verbose=2 dist/mac-arm64/Braid.app
spctl -a -vv dist/mac-arm64/Braid.app
xcrun stapler validate dist/Braid-0.1.1-arm64.dmg
```

## Upload

```bash
VERSION=0.1.1

gh release create "v$VERSION" \
  "dist/Braid-$VERSION-arm64.dmg" \
  "dist/Braid-$VERSION-arm64.zip" \
  --title "v$VERSION" \
  --notes-file "release-notes/v$VERSION.md" \
  --latest
```

Never replace assets under an existing tag. Any change to the binaries gets a new
patch version so a tag always maps to one build. Attach the matching `.blockmap`
files only when an auto-update feed is in use. 0.1 has no auto-update.

## Unsigned test builds

Without a Developer ID, users must open the app explicitly after downloading:

- Right-click the app → **Open**, then confirm.
- Or remove quarantine after copying to `/Applications`:

  ```bash
  xattr -dr com.apple.quarantine /Applications/Braid.app
  ```

Label these builds as unsigned test builds. Do not present them as notarized.
