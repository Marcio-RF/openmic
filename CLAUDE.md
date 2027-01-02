## Agent skills

### Issue tracker

Issues are tracked in GitHub Issues (`Marcio-RF/openmic`) using the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Uses the five default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Windows app

After changing the interface in `apps/windows/src`, see it in the real app: `pnpm --filter @openmic/windows dev-check` starts the dev app, prints the text of each window and stops it. The tests render static markup only, so no effect or handler runs in them. To click in a section, without the app and with documents in memory, use `node apps/windows/scripts/click.ts <clicks.tsx>`: its first lines show how.

`dev-check` also fails if any thread of the app panics, and checks which commands each window can call. Add a new command that changes nothing to `CALLS` in `apps/windows/scripts/dev-check.ts`.

After changing `set_up` in `main.rs` or a command that a page calls as it loads, run `dev-check` with `--starts 10` too: a crash as the app opens may not come every time.

The tests of both sides read the examples in `apps/windows/wire/`. After changing one, run both: `pnpm --filter @openmic/windows test` and `pnpm --filter @openmic/windows check:rust`.

`check:rust` needs the PC unlocked: on a locked screen Windows refuses the clipboard, and the four `clipboard::tests` fail with `WIN32_ERROR(5)`.

Rust and Android also read from the core: the files in `packages/core/wire/`, and Rust some of `packages/core/cases/`, which must stay complete, without a `base` (`grep -rn "core/cases" apps/windows/src-tauri/src` lists them). After changing one, run `check:rust` and the Android tests too.

The rules of the session of a Ditado that both apps follow are cases in `packages/core/wire/dictation-session.json`, which `session_cases.rs` and `DictationSessionTest.kt` run. After changing the file, or one of these rules in an app, run both: `check:rust` and the Android tests. What is different on purpose stays out of the file, with the reason at the top of `session.rs` and of the class `Dictation`.

## Android app

While you work, run `pnpm turbo run test:unit --filter=@openmic/android`: JUnit only, with the core built first. Before you finish, run `test`, which adds the Android lint. Never run both at the same time. `test` builds the APK before the lint, so a red lint still leaves a new APK in `app/build/outputs/apk/debug`.

JUnit covers plain Kotlin only. After changing a screen or a service of `apps/android`, run `dev-check` on an emulator:

1. With the emulator closed, build the dev APK: `pnpm turbo run build --filter=@openmic/android`.
2. Open the emulator, as below.
3. `pnpm --filter @openmic/android dev-check` installs that APK, stores an invented Histórico, Dicionário and options in it, prints the texts of the settings and of the start of the first use, and fails if the app crashes or stops responding, if the settings do not show what is stored, if the accessibility tree has the key that it types, or if the first use does not open or lets you past the key step without a key. It deletes the Histórico, the Dicionário and the options of the dev app, and turns its Accessibility Service off. It only commands an emulator, also with a phone connected.

It does not reach the Accessibility Service, the FAB or a Ditado: look at those yourself, with `adb logcat -s OpenMic`.

On an emulator: `emulator -avd Medium_Phone_API_37.0 -read-only -no-snapshot` (the name is that of the `.ini` file in `~/.android/avd`, not of the `.avd` folder). Start it when no Gradle build is running and the Gradle daemon is stopped (`node gradle.ts --stop` in `apps/android`), or this PC runs out of memory. Check its network before you test anything that needs it: `adb -s emulator-5554 shell ping -c 1 raw.githubusercontent.com`. When a phone is connected too, pass `-s emulator-5554` to every adb command. A new install and `am force-stop` can turn the Accessibility Service off: turn it on again before you look for the FAB. `uiautomator dump` restarts that service, which cancels a Ditado: during one, look with `exec-out screencap -p` and the log. Never drive the user's phone with adb beyond installing and reading the log.

To see a whole Ditado on the emulator, use the `fake` variant ("OpenMic Fake"), which talks to `tools/fake-groq` on this PC and hears an invented voice, because the emulator only hears silence. It is for the emulator only: elsewhere it refuses to run. Build it with the emulator closed:

1. `pnpm turbo run build:fake --filter=@openmic/android`
2. `node tools/fake-groq/src/main.ts`, which stays open. `curl "localhost:8123/answer?type=429"` changes what it answers; without a valid type, it lists them.
3. `adb -s emulator-5554 install -r apps/android/app/build/outputs/apk/fake/app-fake.apk`
4. In the app, `io.github.marciorf.openmic.fake`, save an invented key.

`test` fails if the dev or the release APK has anything of `src/fake`. What the variants do differently goes in `Outside.kt`, of `src/real` and of `src/fake`.

## Release

Only the user runs `tools/release`, because only they type the passwords: its tests have a fake git, `gh` and builders. Read "Making a release" in the README before changing it. The version is only in the `package.json` of the root.

## Reports

When you report a ticket as done, list the tests that you never saw fail on an assertion: written after the code, or red only because the code was a stub.

Judge a check by its exit code, which a pipe to `tail` or `grep` hides. To break the code and see tests fail, use `node apps/windows/scripts/break.ts <breaks.json>`: it breaks a copy of the worktree, and first runs it with nothing broken, which must pass.
