// What the tests of the sections share: the real core, over fake ports, and the
// section as the user sees it.
import type { Core } from "@openmic/core";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createCore } from "../../../packages/core/src/index.ts";
import {
  FakeClock,
  FakeHttp,
  FakeStorage,
  FakeSystem,
} from "../../../packages/core/test/fakes.ts";
import { type Language, LanguageContext } from "../src/language.tsx";

export { FakeStorage };

/** On a system in Portuguese. No request to Groq is expected. */
export function coreOver(
  storage: FakeStorage,
  now = "2026-01-02T03:04:05.000Z",
): Core {
  const clock = new FakeClock(now);
  return createCore({
    http: new FakeHttp([], clock),
    storage,
    clock,
    system: new FakeSystem("pt-BR"),
  });
}

export function renderIn(language: Language, section: ReactNode): string {
  return renderToStaticMarkup(
    <LanguageContext value={language}>{section}</LanguageContext>,
  );
}

/** After the promises that are already on their way. */
export const settled = () => new Promise((resolve) => setTimeout(resolve));
