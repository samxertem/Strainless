# Shipping Strainless to the app stores

Android first. Everything for it can be done on Windows and the app is tested there. iOS needs a
Mac and comes second. Store rules below were checked in December 2026; they change, so follow the
links before relying on a number.

## Where things stand

| | Android | iOS |
|---|---|---|
| App runs | Yes, tested on an Android 15 emulator | Not built yet, needs a Mac |
| Layout for phones | Done | Shared with Android |
| Reminders with the app closed | Done | Same code, untested |
| Store texts and privacy policy | Drafted | Drafted |
| Store pictures | Done, English and Turkish | Need new ones in Apple's sizes |
| Signing | Set up, needs your key | Needs an Apple Developer account |

## Decide before the first upload

1. **App id.** `com.strainless.app` can never change after the first upload. The desktop app keeps
   its data in a folder with the same name, so keeping it is the easy choice.
2. **Name.** Search both stores for "Strainless" and check it isn't taken or trademarked. The
   listing uses "Strainless: Study Planner".
3. **Contact email.** It's shown publicly on Google Play and goes in the privacy policy. Consider a
   separate address instead of a university or personal one.
4. **Version.** It is `1.0.0` now. Android's version code is worked out from it, so every later
   upload needs a higher one, in `package.json`, `src-tauri/tauri.conf.json` and
   `src-tauri/Cargo.toml`.

## Android

### 1. Google Play account

Create it at <https://play.google.com/console>. There is a one-time fee and an identity check.

**Personal accounts created after 13 November 2023 must run a closed test first: at least 12 testers,
opted in for 14 days in a row.** Only then can you ask for production access.
([Google's page](https://support.google.com/googleplay/android-developer/answer/14151465))
Start collecting Gmail addresses of friends with Android phones now. Ask 15 to 20, because the count
must not drop below 12.

### 2. Make the upload key

Once, in a terminal. Keep the file outside this repository:

```
keytool -genkeypair -v -keystore %USERPROFILE%\strainless-upload.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000
```

Then create `src-tauri/gen/android/keystore.properties` (git ignores it):

```
storeFile=C:/Users/YOU/strainless-upload.jks
password=THE PASSWORD YOU CHOSE
keyAlias=upload
```

Back up the `.jks` file and the password somewhere safe. Accept **Play App Signing** in the console:
Google then holds the real signing key, and a lost upload key can be replaced.

### 3. Build

Needs Android Studio, its SDK, NDK 28 or later, and the Rust Android targets
(`rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android`).
In PowerShell:

```
$env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:NDK_HOME = "$env:ANDROID_HOME\ndk\28.2.13676358"
npx tauri android build --aab
```

Upload `src-tauri/gen/android/app/build/outputs/bundle/universalRelease/app-universal-release.aab`.

### 4. Fill in the console

1. **Store listing**: text from [store/listing.md](store/listing.md), images from
   `docs/store/images`: the icon, the feature graphic, and eight phone pictures each in `en` and `tr`.
2. **Privacy policy**: put your email in [privacy-policy.md](privacy-policy.md), publish it (GitHub
   Pages is enough) and paste the link.
3. **App content**: Data safety, ads, target audience, content rating. The answers are in the listing file.

### 5. Test, then release

1. **Internal testing**: up to 100 people, available almost at once. Install it on your own phone and
   go through the checklist below.
2. **Closed testing**: the 12 testers for 14 days. Ask them for feedback and write it down; the
   production form asks what you learned.
3. **Production access**: apply, then roll out to 20% first and watch *Android vitals* for crashes.

### Checklist on a real phone

- [ ] Add a task, a course, a topic
- [ ] Add a large PDF (50 MB or more) and a PowerPoint file, open both
- [ ] Highlight text, draw with the pen
- [ ] A reminder arrives with the app closed, and after restarting the phone
- [ ] Back up to Google Drive, delete the app, reinstall, restore
- [ ] Move a backup from the desktop app to the phone
- [ ] Turkish keyboard, large system font, dark mode
- [ ] Connect it to the computer with a code, on home Wi-Fi and on the phone's hotspot
- [ ] Share a PDF from WhatsApp and one from Google Drive
- [ ] Read the exam schedule and the weekly timetable from a photo
- [ ] Photograph the board during a class
- [ ] Put the widget on the home screen; look at it again the next morning
- [ ] Weekly backup into a folder; check that the file is there

## iOS

1. **Get a Mac**, or use GitHub's macOS runners for builds. Trying it on a real iPhone is still needed.
2. **Join the Apple Developer Program** (yearly fee).
3. Uploads must be built with Xcode 26 and the iOS 26 SDK or later, and support iOS 13 or later.
   ([Apple's page](https://developer.apple.com/news/upcoming-requirements/))
4. `npx tauri ios init`, then set the signing team in Xcode.
5. Code still to write:
   - `NSLocalNetworkUsageDescription` in Info.plist, or syncing is blocked without a word.
   - "Open in app": use the iOS share sheet. The current way only works on Android and desktop.
   - A privacy manifest (`PrivacyInfo.xcprivacy`) stating the reasons for the system APIs used.
   - Android only so far, and missing on iOS: the widget, sharing into the app, weekly backups.
   - Test the file picker, saving backups and exports, the notch and the keyboard.
6. TestFlight, then App Review. The main risk is guideline 4.2 ("minimum functionality"), because
   the app is built with a web view. Reminders, offline files and the pen are the answer to that;
   mention them in the review notes.
