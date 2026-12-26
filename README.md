# OpenMic

OpenMic is a free, open source dictation app for Windows and Android. You speak,
and the text appears in the field you were in. It uses your own Groq API key:
there is no OpenMic server, no account and no telemetry.

**Status:** early development. There is nothing to install yet.

## Repository

| Path              | What it is                                                 |
| ----------------- | ---------------------------------------------------------- |
| `packages/core`   | The product rules, in pure TypeScript, shared by both apps |
| `tools/groq-risk` | A local check of how Groq's transcription behaves          |
| `docs/adr`        | Architecture decisions (in Portuguese)                     |
| `GLOSSARY.md`     | The project's vocabulary (in Portuguese)                   |

The apps will live in `apps/`.

## Development

You need Node 22.18 or newer and [pnpm](https://pnpm.io).

```sh
pnpm install
pnpm check   # lint, types and tests of every package
pnpm build   # bundles of the core, in packages/core/dist
```

GitHub Actions runs `pnpm check` on every push and pull request.

### The core

The core runs in a webview on Windows and in QuickJS on Android, so it uses no
Node or browser API. HTTP, storage and the clock are ports that each platform
provides (`packages/core/src/ports.ts`).

Its tests are JSON files in `packages/core/cases`. Each one gives the stored
documents, the clock, the scheduled HTTP responses and a call, and states the
expected result, HTTP requests and written documents. To add a test, add a file:
the format is `CoreCase` in `packages/core/test/run-case.ts`. Every case runs
against both the source and the QuickJS bundle.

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
