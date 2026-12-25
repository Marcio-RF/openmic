# OpenMic

OpenMic is a free, open source dictation app for Windows and Android. You speak,
and the text appears in the field you were in. It uses your own Groq API key:
there is no OpenMic server, no account and no telemetry.

**Status:** early development. There is nothing to install yet.

## Repository

| Path | What it is |
|---|---|
| `packages/core` | The product rules, in pure TypeScript, shared by both apps |
| `docs/adr` | Architecture decisions (in Portuguese) |
| `GLOSSARY.md` | The project's vocabulary (in Portuguese) |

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

## Contributing

Contributions are welcome and are accepted under the MIT License, the same
license as the project. There is no CLA and no DCO to sign. Code, documentation
and commit messages are in English.

Never commit API keys, keystores, audio recordings or personal text.

## License

[MIT](LICENSE). Attributions for third-party code are in [NOTICE](NOTICE).
