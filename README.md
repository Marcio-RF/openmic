# OpenMic

OpenMic is a free, open source dictation app for Windows and Android. You speak,
and the text appears in the field you were in. It uses your own Groq API key:
there is no OpenMic server, no account and no telemetry.

**Status:** early development. There is nothing to install yet.

## Repository

| Path              | What it is                                                 |
| ----------------- | ---------------------------------------------------------- |
| `apps/android`    | The Android app: Kotlin, with screens in Jetpack Compose   |
| `apps/windows`    | The Windows app: Tauri v2, with React in `src`             |
| `packages/core`   | The product rules, in pure TypeScript, shared by both apps |
| `tools/groq-risk` | A local check of how Groq's transcription behaves          |
| `docs/adr`        | Architecture decisions (in Portuguese)                     |
| `GLOSSARY.md`     | The project's vocabulary (in Portuguese)                   |

## Development

You need Node 22.18 or newer, [pnpm](https://pnpm.io) and, for the Android app,
what is in [its section](#the-android-app).

```sh
pnpm install
pnpm check   # lint, types and tests of every package
pnpm build   # the bundles of the core, the Windows web files and the Android dev APK
```

GitHub Actions runs `pnpm check` on every push and pull request, on Linux. The
Rust code of the Windows app only builds on Windows: elsewhere `pnpm check` says
that it skipped it, and the job "Rust (Windows)" checks it.

### The Windows app

You need Windows 10 22H2 or newer, [Rust](https://rustup.rs) and the
[Tauri prerequisites](https://tauri.app/start/prerequisites/). The first build
takes several minutes.

```sh
pnpm --filter @openmic/windows dev
```

This opens "OpenMic Dev" in the tray, without a window. It has its own
identifier and data, and only one OpenMic, released or dev, can be open at a
time: quit one from the tray menu to open the other. Opening it again only shows
the settings of the one that is open.

A left click on the tray icon opens the settings. The tray menu of the dev
variant also has Diagnostics, which lists the recognized Ctrl+Win gestures.

Diagnostics also has a switch, off at every start, that makes a finished gesture
insert a test text into the field in focus, and shows what came of it. This
replaces what you had in the clipboard, and the text goes into the Windows
clipboard history.

`pnpm --filter @openmic/windows dev-check [absolute folder for screenshots]`
starts the dev app, prints the text of each window and stops the app.

The Groq key goes to Windows Credential Manager. The dev variant has its own
entry there, `groq-api-key.io.github.marciorf.openmic.dev`.

| To add                    | Where                                                        |
| ------------------------- | ------------------------------------------------------------ |
| A Tauri command           | Its own module in `src-tauri/src`, and the list in `main.rs` |
| A permission for a window | `src-tauri/capabilities/<window>.json`                       |
| A section in a window     | A component in `src/<window>`                                |
| Interface texts           | A `strings.ts` next to the component, in pt-BR and English   |
| A port of the core        | Its adapter in `src-tauri/src`, and `src/core.ts`            |

### The Android app

You need a JDK from 17 on, in `JAVA_HOME`, and the Android SDK, in
`ANDROID_HOME`. Android Studio brings both. Gradle comes with the project.
Without `ANDROID_HOME`, `pnpm check` and `pnpm build` skip the Android app
with a warning and pass; in CI they fail.

```sh
pnpm turbo run build --filter=@openmic/android   # the dev APK
pnpm turbo run test --filter=@openmic/android    # Android lint and JUnit
adb install -r apps/android/app/build/outputs/apk/debug/app-debug.apk
```

Go through Turborepo and not only Gradle: it builds the bundle of the core,
which Gradle copies to the assets of the app. The dev variant is "OpenMic Dev",
`io.github.marciorf.openmic.dev`, with its own data.

A foreground service, `CoreService`, keeps the only instance of the core, in
QuickJS. The app opens in Diagnostics, which makes the core use HTTP, storage and
the clock. The notification of the service has the same test, for when the screen
is closed. `adb logcat -s OpenMic` shows the results.

| To add                   | Where                                                          |
| ------------------------ | -------------------------------------------------------------- |
| An operation of the core | Nothing here: call it by its name with `CoreService.call`      |
| A port of the core       | `core/Ports.kt`, its adapter, and the script in `core/Core.kt` |
| Interface texts          | `res/values` (English) and `res/values-pt`                     |

### The core

The core runs in a webview on Windows and in QuickJS on Android, so it uses no
Node or browser API. HTTP, storage and the clock are ports that each platform
provides (`packages/core/src/ports.ts`).

Its tests are JSON files in `packages/core/cases`. Each one gives the stored
documents, the clock, the scheduled HTTP responses and a call, and states the
expected result, HTTP requests and written documents. To add a test, add a file:
the format is `CoreCase` in `packages/core/test/run-case.ts`. Every case runs
against both the source and the bundle in Vitest, and against the bundle in
QuickJS in the JUnit tests of the Android app.

### The Groq risk check

`tools/groq-risk` answers, with your own Groq key, how language detection and
request limits behave. `pnpm check` tests its code but never runs it.

Set `GROQ_API_KEY` in your environment and keep the audios outside the
repository: the command refuses a folder inside it. `--list` numbers them without calling Groq; `--spoken` then says
which languages each one has, so that the summary can judge the detection:

```sh
node tools/groq-risk/src/main.ts D:/my-audios --list
node tools/groq-risk/src/main.ts D:/my-audios --spoken 1=pt --spoken 2=pt+en
```

Each run makes 6 requests plus up to 4 per audio: one without a prompt on each
model, and two on the default model with Termos, in another language and in the
detected one. Each of those 4 is tried once more after a short rate limit (429),
so the most a run can make is 6 plus 8 per audio.

The summary, on stdout, has no transcribed text or file names and can be pasted
in an issue. Do not paste stderr: it has the file names, and the transcribed
text with `--transcripts`.

## Contributing

Contributions are welcome and are accepted under the MIT License, the same
license as the project. There is no CLA and no DCO to sign. Code, documentation
and commit messages are in English.

Never commit API keys, keystores, audio recordings or personal text.

## License

[MIT](LICENSE). Attributions for third-party code are in [NOTICE](NOTICE).
