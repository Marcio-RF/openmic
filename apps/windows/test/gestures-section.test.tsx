import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { GesturesSection } from "../src/diagnostics/GesturesSection.tsx";
import type {
  DiagnosticsSnapshot,
  Gesture,
} from "../src/diagnostics/snapshot.ts";
import { type Language, LanguageContext } from "../src/language.tsx";

function render(
  language: Language,
  snapshot: Partial<DiagnosticsSnapshot>,
): string {
  const html = renderToStaticMarkup(
    <LanguageContext value={language}>
      <GesturesSection
        snapshot={{
          holdThresholdMs: 300,
          hook: { status: "listening" },
          slowestCallbackMicros: 42,
          dictating: false,
          gestures: [],
          insertOnGesture: false,
          pasteWith: "automatic",
          insertion: null,
          ...snapshot,
        }}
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
    const text = renderGesture({
      kind: "handsFree",
      heldMs: 142,
      releasedFirst: "win",
    });
    expect(text).toContain("Tapped: dictation goes on until the next tap");
    expect(text).toContain("Ctrl+Win for 142 ms · Win was released first");
  });

  test("a hold and the second tap are told apart", () => {
    const finished = { kind: "finished", heldMs: 800, releasedFirst: "ctrl" };
    expect(renderGesture({ ...finished, by: "hold" } as Gesture)).toContain(
      "Held to talk",
    );
    expect(renderGesture({ ...finished, by: "tap" } as Gesture)).toContain(
      "Tapped again",
    );
  });

  test("each cancellation says its reason", () => {
    const cancelled = (by: "otherKey" | "esc" | "lostRelease") =>
      renderGesture({ kind: "cancelled", by, heldMs: null });
    expect(cancelled("otherKey")).toContain("Cancelled by another key");
    expect(cancelled("esc")).toContain("Cancelled by Esc");
    expect(cancelled("lostRelease")).toContain("Windows did not report");
  });

  test("an Esc without a dictation is shown as ignored", () => {
    expect(renderGesture({ kind: "escPassed" })).toContain("Esc ignored");
  });

  test("the texts follow the interface language", () => {
    const text = render("pt-BR", { dictating: true });
    expect(text).toContain("Escutando o teclado");
    expect(text).toContain("Ditado em curso");
    expect(text).toContain("Menos de 300 ms é tocar");
  });

  test("a hook that Windows refused is not shown as listening", () => {
    const text = render("en", {
      hook: { status: "failed", message: "access denied" },
    });
    expect(text).toContain("Listening to the keyboard failed: access denied");
  });
});
