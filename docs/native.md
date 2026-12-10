# Native apps for macOS, iOS and Android

`apps/native` is a Tauri 2 window onto `https://app.darkbeacon.space`, for macOS and iOS. The
builds are production builds: bundle id `space.darkbeacon.app`, signed for distribution with the
ZanReal team `BX78M62ADB`, APNs production, shipped through TestFlight (iOS and the Mac). The model
is Zanek's shell (zanreal-labs/zanek, `apps/shell`).

- **The window shows the site, not a bundled copy.** Sign-in is the site's own: EVE SSO and
  Discord run inside the window, and the session cookie lands there, as in a browser.
- **Links to other sites open in the browser.** That covers zKillboard, Dotlan and anything else
  that is not the site or a sign-in page (`src-tauri/src/route.rs`, `bridge.js`).
- **Notifications come from APNs.** WKWebView has no Web Push. The app registers with APNs, and the
  page sends the device token to the server (`PUT /api/notifications/push/native`) at every launch
  once signed in. The bell's "On this device" turns that off and on, per device. The server sends
  every notification to browsers (Web Push) and to the apps (APNs) with the same content. A tap
  opens the notification's page.
- The "Install app" offers of the PWA are hidden inside the apps.

The same project builds an Android app, an APK for testers that is not in Google Play. It has no
notifications from outside the app: see [Android](#android).

The Apple apps are built on a Mac, never on mothership or northstar. The Android app is built on
northstar. Each step below is run from `apps/native` unless it says otherwise.

## What a Mac needs

- Xcode, with an Apple ID of the ZanReal team added in Xcode › Settings › Accounts.
- Rust through rustup. `rust-toolchain.toml` pins the version, and rustup installs it on first use.
  Add the targets:
  `rustup target add aarch64-apple-darwin x86_64-apple-darwin aarch64-apple-ios aarch64-apple-ios-sim`.
- Node 22 or newer, with npm.
- For iOS: Homebrew, and `brew install cocoapods xcodegen`. `tauri ios init` asks for whatever is
  still missing.

```bash
cd apps/native
npm ci
npm run tauri -- ios init            # iOS only; makes src-tauri/gen/apple (gitignored)
# The app's icons (not in git), from the PWA's full-bleed icon. AFTER `ios init`: init writes
# Tauri's placeholder icons into gen/apple, and only a later `tauri icon` replaces them.
npm run tauri -- icon ../web/public/icons/icon-maskable-512.png
```

## What the Apple account has

All under team `BX78M62ADB`. Nothing secret lives in the repo.

| What                                          | Where / id                                                                              |
| --------------------------------------------- | --------------------------------------------------------------------------------------- |
| App ID `space.darkbeacon.app`, Push           | developer.apple.com › Identifiers (`G3WWT85T4R`)                                        |
| Apple Distribution certificate                | the builder's keychain (`Apple Distribution: ZANREAL Mateusz Janota (BX78M62ADB)`)      |
| Mac Installer certificate                     | the builder's keychain (`3rd Party Mac Developer Installer: …`), signs the `.pkg`       |
| Profiles "Darkbeacon App Store iOS" / "macOS" | developer.apple.com › Profiles; the macOS one is `src-tauri/embedded.provisionprofile`  |
| App Store Connect API key                     | `5LJT4DMU4Q`, `~/.appstoreconnect/private_keys/AuthKey_5LJT4DMU4Q.p8` (builds, uploads) |
| APNs key (team)                               | key id `QQ4U7W66LK`; the `.p8` lives only on the builder's Mac and on the server        |
| App Store Connect app record                  | App Store Connect › Apps › Darkbeacon (`space.darkbeacon.app`), made by hand            |

The App Store Connect API cannot create the app record: press + › New App in App Store Connect
(platforms iOS and macOS, name Darkbeacon, bundle id `space.darkbeacon.app`) before the first
upload.

## Release builds (TestFlight)

Raise `bundle.iOS.bundleVersion` and `bundle.macOS.bundleVersion` in `tauri.conf.json` for every
upload; App Store Connect refuses a build number it already has.

```bash
export APPLE_API_KEY=5LJT4DMU4Q APPLE_API_ISSUER=6e657831-ba66-409f-b989-6a944432596d \
  APPLE_API_KEY_PATH=~/.appstoreconnect/private_keys/AuthKey_5LJT4DMU4Q.p8

# iOS: after `ios init` and `tauri icon`
./scripts/ios-push.sh                                    # aps-environment=production
npm run tauri -- ios build --export-method app-store-connect
xcrun altool --upload-app -t ios -f src-tauri/gen/apple/build/arm64/Darkbeacon.ipa \
  --apiKey "$APPLE_API_KEY" --apiIssuer "$APPLE_API_ISSUER"

# macOS (Mac App Store sandbox, signed .pkg); embedded.provisionprofile = the macOS App Store profile
APPLE_SIGNING_IDENTITY="Apple Distribution: ZANREAL Mateusz Janota (BX78M62ADB)" \
  npm run tauri -- build --config src-tauri/tauri.macos-push.conf.json
productbuild --component src-tauri/target/release/bundle/macos/Darkbeacon.app /Applications \
  --sign "3rd Party Mac Developer Installer: ZANREAL Mateusz Janota (BX78M62ADB)" Darkbeacon.pkg
xcrun altool --upload-app -t macos -f Darkbeacon.pkg \
  --apiKey "$APPLE_API_KEY" --apiIssuer "$APPLE_API_ISSUER"
```

After a Mac build, unregister and remove the built app, or Spotlight lists two Darkbeacons:
`lsregister -u src-tauri/target/release/bundle/macos/Darkbeacon.app` (lsregister is in
`/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/`),
then move it to the Trash.

### Gotcha: SwiftPM 6.4 and `tauri-plugin-notifications` 0.4.6

With Xcode's SwiftPM 6.4, a release (`-c release`) build of the plugin's Swift package leaves
`_init_plugin_notification` as a local symbol (`nm` shows `t`, not `T`), so the release link fails
with `Undefined symbols … _init_plugin_notification`. Debug builds of the package are fine. Until
the plugin or swift-rs is fixed, link the release app against the debug Swift library:

- **macOS:** in the plugin's SwiftPM build folder, point `.build/arm64-apple-macosx/release` at the
  debug products (`ln -sfn ../out/Products/Debug …/release`), then
  `cargo clean -p tauri-plugin-notifications --release` and build again.
- **iOS:** build once with `--debug` (for `Debug-iphoneos/libtauri-plugin-notifications.a`), copy
  that `.a` over the one in
  `target/aarch64-apple-ios/release/build/tauri-plugin-notifications/<hash>/out/swift-rs/tauri-plugin-notifications/out/Products/Release-iphoneos/`,
  delete the plugin library's `fingerprint` folder (the other `<hash>` folder, without `run`) so
  Cargo re-bundles the `.a` into the rlib, and build again.

Check with `nm -g` on the `.a` that the symbol is `T` before building.

## Development builds

A development build talks to Apple's APNs sandbox: build it with
`DARKBEACON_APNS_ENVIRONMENT=sandbox`, sign with an Apple Development certificate and a development
profile, and set `APS_ENVIRONMENT=development` for `ios-push.sh`. The entitlements in the repo are
the production ones (`Entitlements.push.plist`: aps-environment production, App Sandbox); a Mac
development build needs a development profile and `aps-environment` development in a local copy.

## macOS

```bash
npm run tauri -- dev                 # the window onto the site; no notifications (see below)
npm run tauri -- build --debug       # src-tauri/target/debug/bundle/macos/Darkbeacon.app
```

`tauri dev` runs the bare binary. Apple's notification framework works only in a bundled, signed
`.app`, so `dev` is for the window, sign-in and links.

### macOS with notifications

APNs on the Mac needs the entitlement `com.apple.developer.aps-environment`, and a provisioning
profile bundled in the app that grants it. Without the profile, macOS refuses to start an app that
has the entitlement. That is why both live in an extra config,
`src-tauri/tauri.macos-push.conf.json`.

1. Go to developer.apple.com › Certificates, IDs & Profiles.
   - Under Identifiers, the App ID `space.darkbeacon.app.dev` needs Push Notifications ticked. The
     iOS steps below create the App ID; on the Mac alone, create it with the + button.
   - Under Devices, add this Mac by its Provisioning UDID (System Information › Hardware).
2. Under Profiles, press + and choose macOS App Development. Pick that App ID, your Apple
   Development certificate and this Mac. Download the profile and save it as
   `src-tauri/embedded.provisionprofile` (gitignored).
3. Build signed with the development certificate, then open the app:

   ```bash
   security find-identity -v -p codesigning        # the "Apple Development: … (…)" line
   APPLE_SIGNING_IDENTITY="Apple Development: Name (ID)" \
     npm run tauri -- build --debug --config src-tauri/tauri.macos-push.conf.json
   codesign -d --entitlements - src-tauri/target/debug/bundle/macos/Darkbeacon.app   # aps-environment: development
   open src-tauri/target/debug/bundle/macos/Darkbeacon.app
   ```

## iOS (on a device)

APNs does not deliver to the Simulator's apps from a server, so test notifications on an iPhone.
Turn on Developer Mode on the iPhone (Settings › Privacy & Security), connect it, and trust the Mac.

```bash
npm run tauri -- ios init            # makes src-tauri/gen/apple (gitignored); again after a Tauri update
./scripts/ios-push.sh                # adds aps-environment=development to the app's entitlements
npm run tauri -- ios dev --open      # opens Xcode: pick the iPhone, then Run
```

- **Signing:** Xcode signs automatically with the team in `tauri.conf.json` (`BX78M62ADB`). The
  first build registers the App ID with Push Notifications, along with the iPhone and a
  development profile.
- **If the script warns that the project does not use its entitlements file:** open the target's
  Signing & Capabilities in Xcode and add Push Notifications there.
- **Without `tauri ios dev`:** `npm run tauri -- ios build --debug`, then open
  `src-tauri/gen/apple/*.xcodeproj` and Run it on the iPhone.

The first launch after signing in asks for notification permission.

## Android

The same window, links and sign-in as on the iPhone, as an APK that testers download from our CDN.
The Gradle project `src-tauri/gen/android` (from `tauri android init`, then `tauri icon`) is in
git. Its build outputs, the Rust libraries and `tauri.properties` are gitignored.

- **App:** `space.darkbeacon.app`, named Darkbeacon. versionName is `version` in `tauri.conf.json`
  and versionCode is `bundle.android.versionCode`. Raise the versionCode for every APK, or Android
  will not install it over the one already installed. minSdk is 24 (Android 7.0) and targetSdk 37.
- **No notifications outside the app.** Android has no APNs, and the app has no Firebase Cloud
  Messaging (FCM), so it has no notifications plugin and no push permissions. The page's bridge is
  there (`platform: 'android'`), so the PWA's install offers stay hidden. Its `pushToken()` refuses
  with "Darkbeacon for Android cannot show notifications on this device yet", and the bell's "On
  this device" shows that message. While the app is open, the bell, its list and the live updates
  work as on the site. Push in the background needs an FCM project, its `google-services.json` in
  the app, an Android push plugin and an FCM sender on the server.
- **The bars:** Android 15 and later draw every app edge to edge. `MainActivity.kt` keeps the web
  view clear of the status bar, the navigation bar, a display cutout and the keyboard. The strips
  behind the bars have the site's dark background with light icons, and they do not follow a light
  theme as the iPhone's strip does.
- **Back** goes back in the window's history, and on the first page it closes the app (Tauri's
  `WryActivity`).

### The toolchain on northstar

northstar is Linux on arm64. Google ships no arm64 Linux build of the SDK's build tools, and the
only NDK with an official arm64 Linux build is r31 beta 1. That is enough: Rust links with that
NDK, and AGP 9.5 downloads an arm64 `aapt2` from Google's Maven by itself. Everything is in the
home folder, and `~/.cache/dbk-android/env.sh` sets the paths.

| What                                                                         | Where                                                     |
| ---------------------------------------------------------------------------- | --------------------------------------------------------- |
| JDK 21 (Temurin): the system's Java 21 has no `javac`                        | `~/.cache/dbk-android/jdk-21` (`JAVA_HOME`)               |
| Android SDK: cmdline-tools 19.0, platform-tools, platform 36/37, build-tools | `~/.cache/dbk-android/sdk` (`ANDROID_HOME`)               |
| NDK r31 beta 1 (`31.0.16996043`, linux-arm64)                                | `~/.cache/dbk-android/sdk/ndk/31.0.16996043` (`NDK_HOME`) |
| Rust 1.100.1 (`rust-toolchain.toml`) with the four Android targets           | `~/.rustup`, `~/.cargo`                                   |

Things that are different on arm64:

- **cmdline-tools 19.0, not the latest.** From 24.0, `sdkmanager` calls the new `android` CLI,
  which is x86-64 only.
- **The NDK by hand.** sdkmanager 19.0 does not pick the arm64 archive, so the NDK is unzipped from
  `android-ndk-r31-beta1-linux-arm64.zip` into `sdk/ndk/31.0.16996043`.
- **A symlink in the NDK.** The Tauri CLI looks only in `toolchains/llvm/prebuilt/linux-x86_64`, so
  that name points to `linux-arm64`: `ln -s linux-arm64 linux-x86_64` in that folder.
- On an x86-64 builder, install the SDK and a stable NDK with sdkmanager instead, and skip all of
  this.

```bash
. ~/.cache/dbk-android/env.sh
rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android i686-linux-android
cd apps/native && npm ci
# After a Tauri update, `npm run tauri -- android init` again and check `git diff`: init rewrites
# MainActivity.kt, the themes and the signing in app/build.gradle.kts. Then `tauri icon` as for iOS.
```

### Release build (signed APK)

```bash
. ~/.cache/dbk-android/env.sh
set -a; . ~/.android-release/darkbeacon-release.env; set +a
nice -n 10 npm run tauri -- android build --apk    # all four ABIs in one universal APK
apk=src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk
"$ANDROID_HOME"/build-tools/36.1.0/apksigner verify --print-certs "$apk"   # java, runs on arm64
~/.cache/dbk-android/aapt2/aapt2 dump badging "$apk"                        # arm64 aapt2 9.5.3
```

If the env file is not loaded, Gradle builds the APK unsigned and Tauri names it
`app-universal-release-unsigned.apk`. The build tools' own `aapt2` and `zipalign` are x86-64 and do
not run on northstar. AGP aligns the APK itself. For `dump badging`, `~/.cache/dbk-android/aapt2` is
the arm64 `aapt2` from Google's Maven (`com.android.tools.build:aapt2:9.5.3-16666295:linux_arm64`).

### The release key

`app/build.gradle.kts` signs the release build with the key that these variables name. Nothing
of it is in git.

| Variable                               | What                                                          |
| -------------------------------------- | ------------------------------------------------------------- |
| `DARKBEACON_ANDROID_KEYSTORE_PASSWORD` | the keystore's password; without it the APK is unsigned       |
| `DARKBEACON_ANDROID_KEY_PASSWORD`      | the key's password (the same value: PKCS12 has one password)  |
| `DARKBEACON_ANDROID_KEYSTORE`          | optional; default `~/.android-release/darkbeacon-release.jks` |
| `DARKBEACON_ANDROID_KEY_ALIAS`         | optional; default `darkbeacon`                                |

On northstar the keystore is `~/.android-release/darkbeacon-release.jks`: PKCS12, alias
`darkbeacon`, RSA 4096, valid until December 2056. The passwords are in
`~/.android-release/darkbeacon-release.env`. The folder is 700 and both files are 600. The owner
keeps a copy of both in the secret store.

The certificate's SHA-256 is
`12:66:F9:83:F5:D7:9E:ED:6F:8F:1C:A5:21:83:BB:7D:81:41:A1:68:AD:79:7D:B8:68:13:6A:E2:0F:92:8D:F4`.
Every update must be signed with this key. Android refuses an APK with another key over an
installed one, and the tester then has to uninstall the app first. That also signs them out.

### Publishing for testers

The APK goes to the R2 bucket `platform`, which the cdn Worker serves at
`https://cdn.zanreal.com/public/<key>`:

```bash
name=Darkbeacon-0.1.0-1.apk                       # Darkbeacon-<versionName>-<versionCode>.apk
npx wrangler r2 object put "platform/public/darkbeacon/android/$name" --remote --file "$apk" \
  --content-type application/vnd.android.package-archive --cache-control no-cache
curl -sI "https://cdn.zanreal.com/public/darkbeacon/android/$name"   # 200, the type, the length
```

Testers open the link on the phone and allow their browser to install unknown apps when Android
asks.

## Build settings

| Setting                                  | What                                                                                    |
| ---------------------------------------- | --------------------------------------------------------------------------------------- |
| `DARKBEACON_URL` (at build)              | another site for the window (a preview), instead of `https://app.darkbeacon.space`      |
| `DARKBEACON_APNS_ENVIRONMENT` (at build) | `production` (the default: TestFlight and the stores) or `sandbox` (development builds) |
| `APPLE_SIGNING_IDENTITY`                 | the macOS signing certificate                                                           |

The device tells the server which APNs environment its token is for. A development build's token
works only with Apple's sandbox. The server keeps the environment per token and sends there.

## The server

APNs uses token-based auth: one `.p8` key of the Apple developer team, with the "Apple Push
Notifications service" enabled. It works for every app of the team, sandbox and production alike.
The App Store Connect API key Zanek uses for releases is a different kind of key and cannot send
pushes.

| Variable        | What                                                                             |
| --------------- | -------------------------------------------------------------------------------- |
| `APNS_KEY_ID`   | the key's id: `QQ4U7W66LK`, the team's APNs key                                  |
| `APNS_TEAM_ID`  | `BX78M62ADB`                                                                     |
| `APNS_KEY_PATH` | the `.p8` file inside the container, read at start                               |
| `APNS_TOPIC`    | the apps' bundle id: `space.darkbeacon.app` (the code's default is still `.dev`) |

**APNs stays off unless all three of `APNS_KEY_ID`, `APNS_TEAM_ID` and `APNS_KEY_PATH` are set
and the file reads as a key.** If only some are set, or the file is missing or unreadable, the
server logs `APNs off: …` and starts anyway. Devices may still sign up meanwhile; nothing is sent
to them until APNs is on. When it is on, the log says `APNs on for space.darkbeacon.app.dev`.
`GET /api/notifications/push/key` answers `native: true`, and the bell's switch says so.

On mothership the key lives at `/opt/darkbeacon/apns/AuthKey.p8`. Both colours mount that folder
read-only at `/run/secrets/apns`, with `APNS_KEY_PATH=/run/secrets/apns/AuthKey.p8` in `.env`.
This goes under `x-app` › `volumes` in `/opt/darkbeacon/docker-compose.bluegreen.yml`:

```yaml
volumes:
  - data:/data
  - /opt/darkbeacon/apns:/run/secrets/apns:ro
```

The container runs as `node` (uid 1000), which must be able to read the file
(`chown 1000 AuthKey.p8 && chmod 0400 AuthKey.p8`). If the folder does not exist, Docker creates
it empty and APNs stays off.

APNs answers that change what is kept:

- **410:** the token is forgotten.
- **400 `BadDeviceToken`:** usually a sandbox token sent to production or the reverse. The token is
  forgotten too.
- **Other refusals:** logged as `push: APNs answered …`.

The tests use a fake APNs over HTTP/2: `apps/server/src/adapters/notifications/apns-sender.test.ts`.

## What may open where

`route.rs` decides for every navigation:

- **Loads in the window:** the site, `login.eveonline.com` and `discord.com`, and anything at all
  while one of those providers' pages is shown (another login option, a captcha).
- **Opens in the system:** `mailto:` and `tel:`.
- **Cancelled:** everything else.

The web view does not say which frame a navigation is for. So an address of another site is
never opened in the browser from a navigation, since it might be a frame that a script made.
Instead, the page's bridge sends links and `window.open` calls to other sites to the app's one
command, `open_external`, which opens them in the browser.

Only the site's own pages in the main window may call the app. They get that one command and the
notification plugin's push commands, through a capability the app makes at start.

## If CCP refuses the window

Some account providers refuse sign-in inside an embedded web view. If EVE SSO ever does, the
fallback is Zanek's way: the system sign-in sheet on iPhone, or the browser on the Mac, ending at
a `darkbeacon://` address with a one-time code. The site would then trade that code for its
session cookie in the window. That needs a small server endpoint, which does not exist yet.
