import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default defineConfig(
  globalIgnores([
    "**/dist/",
    "**/.turbo/",
    "**/target/",
    "**/gen/",
    // Nobody changes what was released.
    "packages/core/released/",
  ]),
  {
    files: ["**/*.{ts,tsx}"],
    extends: [js.configs.recommended, tseslint.configs.strictTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true },
    },
  },
  {
    files: ["apps/windows/src/**/*.{ts,tsx}"],
    extends: [reactHooks.configs.flat.recommended],
  },
  {
    // What crosses to Rust has its names and types in one place.
    files: ["apps/windows/**/*.{ts,tsx}"],
    ignores: ["apps/windows/src/native.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        ...[
          "@tauri-apps/api",
          "@tauri-apps/api/core",
          "@tauri-apps/api/event",
        ].map((name) => ({
          name,
          message: "Only src/native.ts talks to Rust.",
        })),
      ],
    },
  },
  {
    // What keeps `adb` away from a phone is in one place.
    files: ["apps/android/{scripts,test}/**/*.ts"],
    ignores: ["apps/android/scripts/adb.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        ...["node:child_process", "child_process"].map((name) => ({
          name,
          message: "Only scripts/adb.ts runs adb.",
        })),
      ],
    },
  },
  {
    // The TypeScript `lib` already hides Node and browser globals from the
    // core. `Intl` is part of that lib, but QuickJS does not ship it.
    files: ["packages/core/src/**/*.ts"],
    rules: {
      "no-restricted-globals": [
        "error",
        { name: "Intl", message: "QuickJS has no Intl." },
      ],
    },
  },
);
