# TextPad E2E Tests

External installed-app smoke tests for TextPad using TypeScript, Cucumber, Appium 2, and WebdriverIO.

## Scope

These tests exercise TextPad as an installed Android app. They complement, but do not replace, the Gradle tests under:

- `TextPad/app/src/test`: fast JVM/unit tests for app logic
- `TextPad/app/src/androidTest`: Android instrumentation and Espresso tests

Use this harness for release smoke flows where the real installed app, Android UI, and device storage matter.

## Project Layout

```text
scripts/
  package.json
  tsconfig.json
  cucumber.js
  features/
  src/
    drivers/
    pages/
    steps/
    support/
    world/
  artifacts/   generated reports, screenshots, and page sources
  dist/        generated compiled JavaScript
```

## Prerequisites

- Node.js 20+
- Appium 2 server already running
- Android device or emulator already running
- TextPad already installed on the target
- Appium UiAutomator2 driver installed on the Appium server

This project does not start Appium, boot emulators, or install TextPad for you.

Device-storage cleanup uses Appium's `mobile: shell` command when available. If your Appium server blocks shell commands, start it with relaxed security or rely on generated test filenames:

```sh
appium --relaxed-security
```

## Setup

```sh
cd TextPad/scripts
npm install
```

Optional local configuration can be placed in `.env`:

```sh
APPIUM_SERVER_URL=http://127.0.0.1:4723
APPIUM_WAIT_TIMEOUT_MS=20000

ANDROID_DEVICE_NAME=Android
ANDROID_UDID=
ANDROID_PLATFORM_VERSION=
ANDROID_AUTOMATION_NAME=UiAutomator2

TEXTPAD_APP_PACKAGE=com.maxistar.textpad
TEXTPAD_APP_ACTIVITY=com.maxistar.textpad.activities.EditorActivity
TEXTPAD_E2E_TEST_FILE_DIR=/sdcard/Download
TEXTPAD_E2E_TEST_FILE_PREFIX=textpad-e2e-save
```

`TEXTPAD_E2E_TEST_FILE_DIR` must match where Android's document picker saves the test file. The default assumes the picker creates files in Downloads.

## Commands

```sh
cd TextPad/scripts
npm run build
npm run test:smoke
```

`npm run test:smoke` compiles the TypeScript sources and runs the save-file smoke feature.

## Experimental editor scenarios

Demo mode is experimental. Use a dedicated
Android 13 or later AVD with TextPad installed, never an emulator containing
personal data. Demo mode verifies both the emulator serial and AVD name, then
**clears all TextPad app data** on that emulator before each scenario. It sets
the app locale, screen size, density (420 dpi), system font scale, light mode,
and status-bar demo mode on that emulator. These settings persist on the AVD.
The installed app version is printed during preparation.

One tested profile is `TextPad_Demo` with an Android 15 Google APIs Play Store
image, 1080x1920 screen, and 420 dpi. Create and boot an AVD using Android
Studio's Device Manager or `avdmanager`, install the desired debug APK with
`adb -s emulator-5554 install -r <path-to-apk>`, and start Appium separately.
Choose the serial shown by `adb devices` and confirm its name with
`adb -s emulator-5554 emu avd name` before substituting it below.

```sh
npm run build
TEXTPAD_MODE=demo TEXTPAD_DEMO_SERIAL=emulator-5554 \
  TEXTPAD_DEMO_AVD=TextPad_Demo TEXTPAD_DEMO_LOCALE=ru \
  TEXTPAD_DEMO_TEXT='Простой текстовый редактор.' \
  npx cucumber-js features/editor-typing.feature
```

Replace the feature path with `features/editor-font-size.feature` to record the
font-size walkthrough. Setup creates, saves and reopens a test file before
recording, and turns on Open Last. The app currently labels its font-size dialog
“Choose a font type”; review the generated walkthrough before publication.

`TEXTPAD_DEMO_TEXT` accepts Unicode and line breaks. Without `TEXTPAD_MODE=demo`,
the same feature uses fast input and the normal E2E device settings. Set
`TEXTPAD_MODE=fast` with the same explicit serial and AVD variables to run the
editor scenarios quickly with the same isolated reset, but without recording or
FFmpeg. For example:

```sh
TEXTPAD_MODE=fast TEXTPAD_DEMO_SERIAL=emulator-5554 \
  TEXTPAD_DEMO_AVD=TextPad_Demo npm run test:editor
```

With neither mode set, no app-data reset is performed. The ordinary `npm run test:smoke` never invokes video
recording or FFmpeg. Both modes assert the exact editor text. Paced Unicode input
uses Appium's `mobile: type`; its speed depends on the emulator and Appium.
Demo mode additionally needs `ffmpeg` and `ffprobe` on `PATH`. Each successful
run creates a silent `demo.webm`, `poster.png`, `metadata.json`, and the original
`raw.webm` under `artifacts/demos/`; failed runs keep only diagnostic artifacts.
The emulator limits recordings to 180 seconds and output is limited to 20 MiB.
These are review artifacts: watch the full clip and inspect the poster before
using them on the website. The font-size scenario saves and reopens a test file
and enables Open Last before recording. This works around an application defect
that can reopen an empty editor after changing settings; the defect remains to
be fixed independently, including for unsaved and externally opened documents.

## Smoke Test Behavior

The save-file smoke scenario:

1. Terminates any already-running TextPad instance.
2. Opens the installed TextPad app.
3. Waits for the editor to be ready.
4. Enters predictable test text.
5. Opens the Save action through the overflow menu.
6. Saves with a generated filename using the Android document picker or legacy TextPad file dialog.
7. Verifies the editor remains available after saving.
8. Reads the saved file from the configured device-storage path and verifies the content.
9. Stops TextPad before closing the Appium session.

Generated filenames use the configured prefix and a timestamp so repeated local runs do not fail only because a previous file exists.

## Diagnostics

Generated diagnostics are written under `TextPad/scripts/artifacts/`:

- `cucumber-report.html`: readable scenario and step summary
- `save-flow/<timestamp>/*.png`: screenshots captured on failure
- `save-flow/<timestamp>/*.xml`: Appium page source dumps captured on failure

The `artifacts/` and `dist/` directories are generated output and are ignored by Git.

For demo troubleshooting:

- If AVD verification fails, check both the serial from `adb devices` and its
  name with `adb -s SERIAL emu avd name`; do not substitute a physical device.
- If an unexpected recovery or file-picker dialog appears, inspect the failure
  PNG and XML, confirm the dedicated AVD and Downloads location, and rerun with
  `TEXTPAD_MODE=fast` or `demo` so TextPad data is reset on that AVD.
- If capture or processing fails, check that `ffmpeg` and `ffprobe` are on
  `PATH` and inspect the raw recording. Long input can exceed the emulator's
  180-second limit; shorten the text or use the fast scenario for testing.
- The emulator keyboard can briefly appear during input. Inspect the complete
  clip as well as the poster; metadata records the active input method for new
  outputs. A failed scenario or failed capture is not a publishable demo.
