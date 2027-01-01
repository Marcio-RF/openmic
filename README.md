# OpenMic

OpenMic is a free, open source dictation app for Windows and Android. You speak,
and the text appears in the field you were in. It uses your own Groq API key:
there is no OpenMic server, no account and no telemetry.

**Status:** early development. There is nothing to install yet.

## Repository

| Path                  | What it is                                                 |
| --------------------- | ---------------------------------------------------------- |
| `apps/android`        | The Android app: Kotlin, with screens in Jetpack Compose   |
| `apps/windows`        | The Windows app: Tauri v2, with React in `src`             |
| `packages/core`       | The product rules, in pure TypeScript, shared by both apps |
| `models.v1.json`      | The models, prompts and parameters that the apps use       |
| `tools/fake-groq`     | A fake Groq, for the Android app on an emulator            |
| `tools/groq-risk`     | A local check of how Groq's transcription behaves          |
| `tools/limpeza-check` | A local check of the quality of the cleanup of the text    |
| `docs/adr`            | Architecture decisions (in Portuguese)                     |
| `GLOSSARY.md`         | The project's vocabulary (in Portuguese)                   |

## Development

You need Node 22.18 or newer, [pnpm](https://pnpm.io) and, for the Android app,
what is in [its section](#the-android-app).

```sh
pnpm install
pnpm check   # lint, types and tests of every package
pnpm build   # the bundles and expanded cases of the core, the Windows web files and the Android dev APK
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
variant also has Diagnostics, which lists the recognized Ctrl+Win gestures. It
also shows which model served each step of the last dictation, why the one before
it failed, and which models file is in use, with the result of its last read.
Only the dev variant keeps this, in memory, and it is not in the log.

To dictate, save your Groq key in the settings, put the cursor in a field and
use Ctrl+Win: tap it to start and again to finish, or hold it while you speak.
The text only goes into the field where you started, through the clipboard, which
then gets back what you had there. The text does not stay in the clipboard
history (Win+V). If it cannot go in, or if nobody can tell whether it did, it is
left in the clipboard for you to paste, and then it is in the history, but never
in the sync with other devices. In a password field there is no dictation.
Diagnostics shows what came of the last insertion, without the text.

When the text went in, the app follows that field for up to 30 seconds. If you
correct a word that you dictated, the new spelling becomes a term of the
dictionary, and the settings show it in "Recently learned". It stops when you
leave the field or dictate again, and it never reads a password field, nor learns
from an app that does not let its text be read. `src-tauri/src/observation.rs`
says when the text is ready, and `packages/core/src/correction.ts` what is learned
from it. Like every term, that spelling goes to Groq with later dictations. The
rest of the text goes nowhere else, not even to the log.

The Widget, above the taskbar, shows the dictation: ✓ finishes it, and ✕ or Esc
cancels it. A recording lasts up to 5 minutes, with a countdown in the last 30
seconds, and one that is too short or silent is discarded. If a dictation fails,
its audio is kept until the app closes, only the last one, to try again from the
Widget or from the tray menu. The General section of the settings has the FAB, a
button that is always on the screen to dictate with the mouse, the start with
Windows, and the sounds.

A dictation always ends. When a part of it crashes, does not get a thread from
Windows or does not answer within its deadline (`src-tauri/src/session.rs`), the
dictation goes on without it if it can, or ends in an error, and the next one can
start. A text whose insertion is stuck is left in the clipboard. The exception is
an insertion stuck because an app does not hand over what it has in the clipboard:
nobody else can use the clipboard then, so the dictation ends in an error, with
its audio and its text kept. Another try only delivers that text. The stuck
insertion may still go in later, so look at the field before you try again, or the
text may be there twice.

The log file tells, with the date and time, when a dictation fails or gives up
waiting for something, when its text could not be cleaned or may not be in the
field, and when the microphone, the keyboard hook, Credential Manager or a window
has a problem. It also has the
duration and the loudness of each finished recording, only as numbers, to adjust
what counts as silent. When the app crashes (a panic in Rust), it has the place in
the code and the name of the thread, or `unknown` if the thread is not one that
the app started (`src-tauri/src/threads.rs`). When the app cannot start, it has
the cause, or `an unexpected error` if the app does not know it. The message of a
crash never goes there, because it could have a text or the key: only a
development build prints it, and only for the main thread. A crash in the first
moments, before the file is open, is not in it. Both the released app and the dev
variant write it, and the dev variant also prints it in the terminal of
`pnpm dev`. The file is `%LOCALAPPDATA%\<identifier of the app>\logs\openmic.log`:
`io.github.marciorf.openmic` is the identifier of the released app, and the dev
variant adds `.dev` to it. When it reaches 1 MB it becomes `openmic.log.1`, in
place of the previous one, and a new file starts. The log never has dictated
text, the text of a field or the Groq key: it only takes a `Line`
(`src-tauri/src/log_file.rs`), which cannot carry them.

`pnpm --filter @openmic/windows dev-check [absolute folder]` starts the dev app,
prints the text of each window, checks that each one can call only its own
commands, with calls that change nothing, and stops the app. It also shows each
state of the Widget in its page, with the window hidden, and checks that the text
fits, that the circle stays in place, that each button can be pressed and that
the window refuses the focus. With a folder, it saves there the text and a
screenshot of each window and of each state of the Widget: compare two runs with
`git diff --no-index`. A new command that changes nothing can join `CALLS` in
`apps/windows/scripts/dev-check.ts`. With `--starts <n>` in place of the folder,
it only opens and stops the app that many times, to find a crash that does not
come every time.

The Groq key goes to Windows Credential Manager. The dev variant has its own
entry there, `groq-api-key.io.github.marciorf.openmic.dev`.

| To add                             | Where                                                                                                                                                                      |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A Tauri command                    | A module in `src-tauri/src`, the lists in `main.rs`, `build.rs` and `access.rs`, `src/native.ts`, and `src-tauri/capabilities/<window>.json` for each window that calls it |
| A type that crosses to the webview | `src/native.ts`, and examples in `wire/` for the tests of both sides                                                                                                       |
| A permission for a window          | `src-tauri/capabilities/<window>.json`                                                                                                                                     |
| A section in a window              | A component in `src/<window>`                                                                                                                                              |
| Interface texts                    | A `strings.ts` next to the component, in pt-BR and English                                                                                                                 |
| A port of the core                 | An adapter in `src-tauri/src` with its command, as above, `src/core.ts`, and examples in `packages/core/wire/` for the tests of both sides                                 |

### The Android app

You need a JDK from 17 on, in `JAVA_HOME`, and the Android SDK, in
`ANDROID_HOME`. Android Studio brings both. Gradle comes with the project.
Without `ANDROID_HOME`, `pnpm check` and `pnpm build` skip the Android app
with a warning and pass; in CI they fail.

```sh
pnpm turbo run build --filter=@openmic/android   # the dev APK
pnpm turbo run test --filter=@openmic/android    # Vitest, lint, JUnit (dev and fake), check of the APKs
adb install -r apps/android/app/build/outputs/apk/debug/app-debug.apk
```

Go through Turborepo and not only Gradle: it builds the bundle of the core,
which Gradle copies to the assets of the app. The dev variant is "OpenMic Dev",
`io.github.marciorf.openmic.dev`, with its own data.

A foreground service, `CoreService`, keeps what the app has only one of: the
core, in QuickJS, the vault of the Groq key and the recorder. The Accessibility
Service, `FieldService`, shows the Widget over the other apps and puts the text
in their fields. The icon opens the first use until the user has finished it, and
then the settings. The dev and `fake` variants
have a second icon, Diagnostics, which makes the core use HTTP, storage and the
clock. There, the notification of the service has the same test, for when the
screen is closed.
`adb logcat -s OpenMic` shows the results.

| To add                    | Where                                                                                                                                                                |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An operation of the core  | Nothing here: call it by its name with `CoreService.call`. Only one that needs JavaScript around it, as `importDictionaryText`, goes in the script of `core/Core.kt` |
| A port of the core        | `core/Ports.kt`, its adapter, the script in `core/Core.kt`, and examples in `packages/core/wire/` for the tests of both sides                                        |
| A section in the settings | An entry in `SectionId` and in `SettingsActivity`, in the order of the page, with a component in `settings`                                                          |
| Interface texts           | `res/values` (English) and `res/values-pt`                                                                                                                           |

### The core

The core runs in a webview on Windows and in QuickJS on Android, so it uses no
Node or browser API. HTTP, storage, the clock and the language of the system are
ports that each platform provides (`packages/core/src/ports.ts`).

Its tests are JSON files in `packages/core/cases`. Each one gives the stored
documents, the clock, the system language, the scheduled HTTP responses and a
call, and states the expected result, HTTP requests and written documents. The
first four are the ports: the core may not use one that the case does not have.
Every case runs against both the source and the bundle in Vitest, and against
the bundle in QuickJS in the JUnit tests of the Android app.

To add a test, add a file. It can have a whole case, or name another one as its
`base` and give only the differences:

```json
{
  "base": "dictation-reserve-offline",
  "description": "With both models marked as offline, the reserve is still asked",
  "add": {
    "documents.model-status.data.offline.1": {
      "model": "whisper-large-v3",
      "markedAt": 1767236645001
    }
  }
}
```

Besides `add`, there are `change`, which also has a value for each path, and
`remove`, a list of paths. The formats are `CoreCase` and `CaseDifferences` in
`packages/core/test/expand-cases.ts`. A change to a case also reaches those that
start from it. `pnpm build` writes every case in full in
`packages/core/dist/cases`, for the runners that are not in TypeScript.

`packages/core/src/common-words.json` has the frequent words that the core does
not take as a wrong spelling of a term. `packages/core/scripts/common-words.ts`
makes it, and says from what: run it again after a change to `word-forms.ts`.

`models.v1.json` has the default and the reserve model of the transcription and
of the cleanup of the text, each with its parameters and, for the cleanup, its
prompt. Its format is `ModelsFile` in `packages/core/src/models.ts`. The app
comes with a copy of it, `packages/core/src/models.v1.json`: change both, or the
tests of the core fail.

The apps read the file from the `main` branch when they start and after each
dictation, at most once a day, so a merge that changes it reaches the apps
already installed. Only a try that got an answer counts for that limit, whatever
the answer was: without network, the next occasion tries again. They keep
the last valid one in the document `models-file`, until an update of the app
brings another copy, and drop a field that they do not know. They ignore a file
without a field that they need, or with a new parameter: such a change needs a
`models.v2.json`. The core adds the language of the dictation to the end of the
prompt, puts the text between `<ditado>` and `</ditado>`, and limits the tokens
of the answer by the length of the text (`packages/core/src/cleanup.ts`).

With one language in the settings, the core tells it to Groq. With more, it asks
Groq to detect the language, and transcribes the audio again in the first one of
the list when the detected language is not there
(`packages/core/src/dictation-language.ts`).

When Groq cannot serve a default model, the core asks the reserve in the same
dictation (`packages/core/src/reserve.ts`). The document `model-status` keeps
which models are offline and until when the cleanup one is at its limit. A model
counts as offline for a day, and then the next dictation asks it again. When
both models of a step are offline, the core reads the file again, at most once
an hour, and tells the user that there is no cleanup, at most once a day
(`cleanup-notice`). On Windows, each document is a JSON file in
`%LOCALAPPDATA%\<identifier of the app>\documents`.

#### The released formats

`packages/core/released` has a folder for each released version, with what that
version left on the devices of the users:

| File                   | What it is                                                                                                      |
| ---------------------- | --------------------------------------------------------------------------------------------------------------- |
| `core.quickjs.js`      | The bundle of the core of that version: what really reads the files in the apps that are installed              |
| `documents.json`       | The settings, the dictionary and the history that it stored, for an invented user who changed almost everything |
| `dictionary-file.json` | The dictionary that it exports                                                                                  |

A sample is made once, for each release and before its tag, and goes in by a pull
request. Nobody edits it after that: ESLint and Prettier skip the folder, and no
app packs it. `create` refuses a version that already has a sample. `check`
changes nothing, and fails if the sample is missing or is not what the code makes:

```sh
pnpm --filter @openmic/core released create 0.1.0
pnpm --filter @openmic/core released check 0.1.0
```

If `check` fails because the code of the core changed before the release, even
only in a comment, which the bundle keeps, delete the folder and create it
again. Once the version is published, never do that. `0.0.0` was never released:
it holds the place until the first release, and can go then.

`packages/core/test/released.test.ts` runs the code and the files of now against
every sample. When it fails, the sample is right, and the change would break the
apps that are installed:

| What fails                                         | What to do                                                                                                                                                |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The code of now reads its documents                | Write a migration, in the `migrations` of the document (`settings.ts`, `dictionary.ts` or `history.ts`), or fix the one that loses a field                |
| A change to its documents loses nothing else       | Fix the change: it has to keep what it does not change                                                                                                    |
| The code of now imports its file of the Dicionário | Keep reading that version of the file, next to the new one (`dictionary-file.ts`)                                                                         |
| It accepts the `models.v1.json` of the repository  | Leave `models.v1.json` as it was, and put the change in a new `models.v2.json` ([ADR 0004](docs/adr/0004-modelos-e-prompts-em-arquivo-no-repositorio.md)) |
| It has an answer for a Dicionário exported now     | Raise the version of the file of the dictionary (`VERSION` in `dictionary-file.ts`), and keep reading the older ones                                      |
| There is a released version to test against        | Bring the folder back: without a sample, nothing is tested                                                                                                |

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

### The Limpeza check

The Limpeza is the cleanup of the dictated text. `tools/limpeza-check` runs
fixed cases of it through the core, with your own Groq key, and prints a summary
for a person to judge. Run it before any change to a model or a prompt of
`models.v1.json`, and paste the summary in the pull request. `pnpm check` tests
its code but never runs it.

Set `GROQ_API_KEY` in your environment and keep the audios outside the
repository, with the names in `tools/limpeza-check/cases/audio.json`. `--list`
shows which audio each case found, without calling Groq. The cases without an
audio are skipped with a warning:

```sh
node tools/limpeza-check/src/main.ts D:/my-audios --list
node tools/limpeza-check/src/main.ts D:/my-audios
node tools/limpeza-check/src/main.ts D:/my-audios --models D:/new-models.json
node tools/limpeza-check/src/main.ts --case texto-autocorrecao-horario
```

Each text makes 2 requests, one to each model of the Limpeza. Each audio makes 3:
it is transcribed once, by the default model, and both clean the same text. A
request is sent again, up to 3 times, after a short rate limit (429).

Unlike the one of the risk check, the summary, on stdout, has the text of the
cases and what was heard in your audios: record only invented speech. Do not
paste stderr.

To add a case, see
[`tools/limpeza-check/cases/README.md`](tools/limpeza-check/cases/README.md).

## Contributing

Contributions are welcome and are accepted under the MIT License, the same
license as the project. There is no CLA and no DCO to sign. Code, documentation
and commit messages are in English.

Never commit API keys, keystores, audio recordings or personal text.

## License

[MIT](LICENSE). Attributions for third-party code are in [NOTICE](NOTICE).
