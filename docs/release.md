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

## Windows updates

Windows uses [`electron-updater`](https://www.electron.build/auto-update) with
the NSIS installer. The app reads `app-update.yml` from its resources, checks the
latest GitHub release, downloads the installer in the background, and offers a
restart in the sidebar. If the user quits without restarting, it installs on
quit.

The release must carry `latest.yml` next to `Braid-<version>-x64.exe`. The
manifest contains the installer's SHA-512 and size; `electron-updater` verifies
both after download. It does not verify a publisher certificate because the
builds are unsigned. This is integrity checking over HTTPS from GitHub, not
publisher identity. If the GitHub account or release is compromised, a malicious
`latest.yml` and installer could be served.

`pnpm verify:win-update` checks that `dist/latest.yml` matches the installer.
The `package-windows` workflow runs it, launches the packaged app with a
temporary `Uninstall Braid.exe` marker to exercise the updater initialization,
and uploads `latest.yml` and the blockmap with the installer. The release script
runs the manifest check again before publishing.

The portable zip has no uninstaller, so Braid disables the updater there. Use
the NSIS installer to receive updates.

### Publishing a release

1. Bump the version in `package.json` and write `release-notes/v<version>.md`.
2. Push `main`. The release script refuses to publish otherwise, so the tag
   points at a pushed commit.
3. Build the Windows assets with the `package-windows` workflow on `main`:

   ```bash
   gh workflow run package-windows.yml --ref main
   ```

   Download the `braid-windows-x64` artifact into `dist/`. It contains the
   installer, the blockmap, `latest.yml`, and the portable zip.
4. Dry run:

   ```bash
   pnpm release:mac:dry
   ```

   This builds the macOS app, fetches the previous appcast, generates and signs
   the new one, and prints every asset without publishing. It also verifies that
   `latest.yml` matches the Windows installer.
5. Publish:

   ```bash
   pnpm release:mac
   ```

   The script builds macOS again, then creates a draft release with the macOS
   assets, `appcast.xml`, the Windows assets, and `latest.yml`, and marks it
   latest.

   If you already recorded SHA256 values from the built files, publish those
   exact files without rebuilding:

   ```bash
   node scripts/release-mac.mjs
   ```

   `pnpm release:mac` rebuilds the macOS app and changes its DMG hash, so only
   use it before recording hashes.

Never replace assets under an existing tag. Any binary change gets a new patch
version so a tag always maps to one build.

### First auto-update release

macOS: `0.3.0` is the first build with Sparkle. Users on `0.2.0` must install
`0.3.0` manually once.

Windows: `0.4.0` is the first build with `electron-updater`. Users on `0.3.0`
must install `0.4.0` manually once. The first real Windows update path is
exercised by the next release after `0.4.0`.

The release must include both `appcast.xml` and `latest.yml`; the release script
adds them.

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
**Run anyway**. The installed app updates in place. The portable zip does not
install anything; extract it and run `Braid.exe`, and update it manually because
Braid disables the updater when there is no uninstaller.

Label these builds as unsigned test builds. Do not present them as notarized.
