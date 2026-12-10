# Release

Packaging uses [electron-builder](https://www.electron.build/). The macOS build
target is Apple Silicon (`arm64`); the Windows build target is `x64`. Both
produce an installer plus a zip under `dist/`.

## Build

```bash
pnpm dist:mac              # ad-hoc signed when no Developer ID is installed
pnpm dist:mac:notarized    # Developer ID signed and notarized
pnpm dist:win              # Windows x64 installer and zip
```

`dist:mac` runs `sparkle:rebuild` first. It compiles the Sparkle bridge against
the Electron version in `package.json`, so Xcode Command Line Tools are
required. The build produces the DMG, the zip, and the Sparkle framework inside
`Braid.app`.

The `after-pack` hook detects a `Developer ID Application` identity. If one is
present, it leaves signing to electron-builder. If none is present, it ad-hoc
signs the bundle so the app still runs on Apple Silicon. `spctl` will reject an
ad-hoc build until it is signed and notarized.

Windows builds are not code-signed yet. `pnpm dist:win` cross-builds from macOS,
and the `package-windows` GitHub workflow builds the same targets on
`windows-latest`. The installer triggers SmartScreen on first launch.

## macOS updates

macOS updates use [Sparkle](https://sparkle-project.org/) with EdDSA signatures,
not Squirrel.Mac. Sparkle does not require an Apple Developer ID; it works with
the ad-hoc signing used by the current builds. The update itself is
cryptographically signed by the EdDSA key, so a modified zip is rejected.

The app carries two keys in `Info.plist`, configured in `electron-builder.yml`:

- `SUFeedURL`:
  `https://github.com/RopeHuo/braid/releases/latest/download/appcast.xml`
- `SUPublicEDKey`: the public half of the Sparkle key.

The private key lives outside the repository:

```text
~/.config/braid/sparkle-ed25519.key
```

Override it with `SPARKLE_ED_KEY_FILE`. **Back it up and never commit it.** If
the private key is lost, existing clients cannot verify updates signed with a
new key; you would need one more manual install to rotate it.

The feed is the `appcast.xml` asset on the latest GitHub release. Each release
also carries the zip that Sparkle downloads. The app checks shortly after launch
and every four hours, downloads in the background, and offers a restart in the
sidebar. It installs on quit if the user does not restart immediately.

### Publishing a macOS update

1. Bump the version in `package.json` and write `release-notes/v<version>.md`.
2. Dry run:

   ```bash
   pnpm release:mac:dry
   ```

   This builds, fetches the previous appcast, generates and signs the new one,
   and prints the assets without publishing.

3. Publish:

   ```bash
   pnpm release:mac
   ```

   The script refuses to publish unless `main` is pushed, so the tag points at
   the release commit. It creates a draft release with the macOS assets and
   `appcast.xml`, then publishes it as latest. If the release already exists
   (for example after the Windows workflow uploaded its assets), it uploads the
   macOS assets and appcast and marks the release latest.

4. Windows assets: build them with the `package-windows` workflow, download the
   artifacts into `dist/`, and run `pnpm release:mac` so the release carries
   both platforms. The script includes `Braid-<version>-x64.exe` and
   `Braid-<version>-x64.zip` when they are present.

Never replace assets under an existing tag. Any binary change gets a new patch
version so a tag always maps to one build.

### First Sparkle release

`0.3.0` is the first build with the updater. Users on `0.2.0` must install
`0.3.0` manually once; after that, updates arrive in the app. The `appcast.xml`
must be attached to the release; `pnpm release:mac` does that.

Windows auto-update is not wired yet; the updater UI is macOS-only for now.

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
xcrun stapler validate dist/Braid-<version>-arm64.dmg
```

Sparkle works with a Developer ID signature too. When a certificate is present,
the `after-pack` hook skips ad-hoc signing and lets electron-builder sign.

## Unsigned test builds

Without a Developer ID, users must open the app explicitly after downloading:

- Right-click the app → **Open**, then confirm.
- Or remove quarantine after copying to `/Applications`:

  ```bash
  xattr -dr com.apple.quarantine /Applications/Braid.app
  ```

On Windows, the unsigned installer triggers SmartScreen: choose **More info** →
**Run anyway**. The portable zip does not install anything; extract it and run
`Braid.exe`.

Label these builds as unsigned test builds. Do not present them as notarized.
