import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { GesturesSection } from "../src/diagnostics/GesturesSection.tsx";
import { type Language, LanguageContext } from "../src/language.tsx";
import type {
  CancelledBy,
  FinishedBy,
  Gesture,
  Snapshot,
} from "../src/native.ts";
import {
  gestures,
  hookStatuses,
  snapshots,
  waysToCancel,
  waysToFinish,
} from "./wire.ts";

function render(language: Language, snapshot: Partial<Snapshot>): string {
  const html = renderToStaticMarkup(
    <LanguageContext value={language}>
      <GesturesSection
        snapshot={{ ...snapshots.atStart, ...snapshot }}
        onClear={() => undefined}
      />
    </LanguageContext>,
  );
  return html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
}

function renderGesture(gesture: Gesture): string {
  return render("en", { gestures: [{ id: 1, at: 0, gesture }] });
}

describe("the gestures on the diagnostics screen", () => {
  test("a tap shows how long it was held and which key went up first", () => {
    const text = renderGesture(gestures.handsFree);
    expect(text).toContain("Tapped: dictation goes on until the next tap");
    expect(text).toContain("Ctrl+Win for 142 ms · Win was released first");
  });

  test("a hold and the second tap are told apart", () => {
    const finished = (by: FinishedBy) =>
      renderGesture({ ...gestures.finished, by } as Gesture);
    expect(finished(waysToFinish.hold)).toContain("Held to talk");
    expect(finished(waysToFinish.tap)).toContain("Tapped again");
  });

  test("each cancellation says its reason", () => {
    const cancelled = (by: CancelledBy) =>
      renderGesture({ ...gestures.cancelled, by } as Gesture);
    expect(cancelled(waysToCancel.otherKey)).toContain(
      "Cancelled by another key",
    );
    expect(cancelled(waysToCancel.esc)).toContain("Cancelled by Esc");
    expect(cancelled(waysToCancel.lostRelease)).toContain(
      "Windows did not report",
    );
  });

  test("an Esc without a dictation is shown as ignored", () => {
    expect(renderGesture(gestures.escPassed)).toContain("Esc ignored");
  });

  test("the texts follow the interface language", () => {
    const text = render("pt-BR", {
      hook: hookStatuses.listening,
      dictating: true,
    });
    expect(text).toContain("Escutando o teclado");
    expect(text).toContain("Ditado em curso");
    expect(text).toContain("Menos de 300 ms é tocar");
  });

  test("a hook that Windows refused is not shown as listening", () => {
    const text = render("en", { hook: hookStatuses.failed });
    expect(text).toContain("Listening to the keyboard failed: access denied");
  });
});
