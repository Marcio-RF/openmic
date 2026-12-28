import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { type Language, LanguageContext } from "../src/language.tsx";
import type { Notice, Problem, WidgetState } from "../src/native.ts";
import { createClicker } from "../src/widget/clicker.ts";
import { emptyView, nextView, type View } from "../src/widget/view.ts";
import { WidgetView } from "../src/widget/WidgetView.tsx";
import { problems, widgetPresses, widgetStates } from "./wire.ts";

function render(view: View, language: Language = "en"): string {
  return renderToStaticMarkup(
    <LanguageContext value={language}>
      <WidgetView
        view={view}
        onCancel={() => undefined}
        onFinish={() => undefined}
        onAct={() => undefined}
        onDiscard={() => undefined}
      />
    </LanguageContext>,
  );
}

const renderState = (state: WidgetState, language?: Language) =>
  render(nextView(emptyView, { state }), language);

/** The buttons and the circle, from left to right. */
const parts = (html: string) =>
  [...html.matchAll(/aria-label="([^"]*)"|class="(circle \w+)"/g)].map(
    ([, button, circle]) => button ?? circle,
  );

/** Each text that is on the screen. */
const texts = (html: string) =>
  [...html.matchAll(/>([^<]+)</g)].map(([, text]) => text);

const recording = nextView(emptyView, { state: widgetStates.recording });

describe("the Widget", () => {
  test("a recording has the ✕ on the left and the ✓ on the right", () => {
    const html = renderState(widgetStates.recording);
    expect(parts(html)).toEqual(["Cancel (Esc)", "circle recording", "Finish"]);
    expect(html).toContain("Recording");
  });

  test.each([
    [30, "0:30"],
    [9, "0:09"],
  ])(
    "with %i seconds left, the time is in the place of the wave",
    (secondsLeft, time) => {
      const state = { ...widgetStates.ending, secondsLeft } as WidgetState;
      const html = renderState(state);
      expect(parts(html)).toEqual(["Cancel (Esc)", "circle ending", "Finish"]);
      expect(html).toContain(`>${time}<`);
      expect(html).not.toContain("wave");
    },
  );

  test("a screen reader hears of the last seconds once, and not each of them", () => {
    const spoken = (secondsLeft: number, language: Language) =>
      /role="status">([^<]*)</.exec(
        renderState({ kind: "ending", secondsLeft }, language),
      )?.[1];
    expect(spoken(30, "en")).toBe("Recording: it stops in 30 seconds");
    expect(spoken(12, "en")).toBe(spoken(30, "en"));
    expect(spoken(30, "pt-BR")).toBe("Gravando: para em 30 segundos");
  });

  test("the processing can only be cancelled", () => {
    const html = renderState(widgetStates.processing);
    expect(parts(html)).toEqual(["Cancel (Esc)", "circle processing"]);
  });

  test("the processing has no ✕ once it is too late to cancel", () => {
    const html = renderState({ kind: "processing", canCancel: false });
    expect(parts(html)).toEqual(["circle processing"]);
    expect(html).toContain("Processing");
  });

  test("once the text is in, there is nothing to press", () => {
    const html = renderState(widgetStates.done);
    expect(parts(html)).toEqual(["circle done"]);
    expect(html).toContain("Text inserted");
  });

  test.each([
    [
      "copied",
      "Texto copiado: cole com Ctrl+V",
      "Text copied: paste with Ctrl+V",
    ],
    [
      "copiedWithoutCleanup",
      "Texto copiado sem Limpeza: cole com Ctrl+V",
      "Text copied without cleanup: paste with Ctrl+V",
    ],
    [
      "endMissing",
      "O fim da fala não foi gravado",
      "The end of your speech was not recorded",
    ],
    [
      "passwordField",
      "Ditado desativado em campo de senha",
      "Dictation is off in password fields",
    ],
    ["nothingHeard", "Nada ouvido", "Nothing heard"],
    [
      "insertedWithoutCleanup",
      "Inserido sem Limpeza",
      "Inserted without cleanup",
    ],
    [
      "cleanupUnavailable",
      "Limpeza indisponível no momento. O texto entra sem Limpeza.",
      "Cleanup is unavailable right now. The text goes in without it.",
    ],
  ] satisfies [Notice, string, string][])(
    "the notice %s is a text above a circle, with nothing to press",
    (notice, portuguese, english) => {
      const state = { kind: "notice", notice } as const;
      expect(parts(renderState(state))).toEqual(["circle notice"]);
      expect(renderState(state)).toContain(`role="status">${english}</p>`);
      expect(renderState(state, "pt-BR")).toContain(`>${portuguese}</p>`);
    },
  );

  test.each([
    ["noConnection", "Sem conexão", "Tentar de novo"],
    [
      "rateLimited",
      "Limite da Groq atingido",
      "Volta em 2 min",
      "Tentar de novo",
    ],
    ["keyRefused", "Chave Groq inválida", "Configurações"],
    ["unavailable", "Transcrição indisponível", "Tentar de novo"],
    ["textLost", "O texto não entrou nem foi copiado", "Tentar de novo"],
    ["microphone", "Microfone indisponível", "Abrir privacidade"],
    // There is nothing to do about it.
    ["recordingFailed", "A gravação falhou"],
  ] satisfies [Problem["kind"], ...string[]][])(
    "the error %s has a title, what to do about it and a way to discard it",
    (kind, ...expected) => {
      const state = { kind: "error", problem: problems[kind] } as const;
      const html = renderState(state, "pt-BR");
      expect(texts(html)).toEqual([...expected, "Descartar", "!"]);
      expect(parts(html)).toEqual(["circle error"]);
      expect(html).toContain('role="alert"');
    },
  );

  test("the limit of Groq has no time when it is not known", () => {
    const problem = { kind: "rateLimited", minutes: null } as const;
    expect(texts(renderState({ kind: "error", problem }))).toEqual([
      "Groq limit reached",
      "Try again",
      "Discard",
      "!",
    ]);
  });

  test("at rest it shows nothing", () => {
    expect(renderState(widgetStates.idle)).toBe("");
  });

  test("the FAB has nothing beside it", () => {
    const html = renderState(widgetStates.fab);
    expect(parts(html)).toEqual(["circle fab"]);
    expect(html).toContain("Ready to dictate");
  });

  test("the texts follow the interface language", () => {
    const html = renderState(widgetStates.recording, "pt-BR");
    expect(parts(html)).toEqual([
      "Cancelar (Esc)",
      "circle recording",
      "Concluir",
    ]);
    expect(html).toContain("Gravando");
  });

  test("the wave has the newest level in the middle, and the circle follows it", () => {
    const view = [0.2, 0.4, 0.6, 0.8].reduce(
      (view, level) => nextView(view, { level }),
      recording,
    );
    const levels = [...render(view).matchAll(/--level:([\d.]+)/g)];
    expect(levels.map(([, level]) => level)).toEqual([
      "0.8",
      ...["0.4", "0.6", "0.8", "0.6", "0.4"],
    ]);
  });

  test("a new recording does not begin with the wave of the last one", () => {
    const loud = nextView(recording, { level: 1 });
    const next = nextView(loud, { state: widgetStates.recording });
    expect(next).toEqual(recording);
  });
});

describe("a click on the Widget", () => {
  /** A page with a button at each x, from 0 to 99 and from 100 to 199. */
  function page() {
    const clicked: string[] = [];
    const button = (name: string) => ({ click: () => clicked.push(name) });
    const [cancel, finish] = [button("cancel"), button("finish")];
    const press = createClicker((x) => {
      if (x < 0 || x >= 200) return null;
      return x < 100 ? cancel : finish;
    });
    return { clicked, press };
  }
  const { down, up } = widgetPresses;

  test("begins and ends on the same button", () => {
    const { clicked, press } = page();
    press({ ...down, x: 20 });
    expect(clicked).toEqual([]);
    press({ ...up, x: 60 });
    expect(clicked).toEqual(["cancel"]);
    press({ ...up, x: 60 });
    expect(clicked).toEqual(["cancel"]);
  });

  test("does nothing if it ends elsewhere", () => {
    const { clicked, press } = page();
    press(down);
    press(up);
    press(down);
    press({ ...up, x: 150 });
    press({ ...down, x: 250 });
    press({ ...up, x: 250 });
    expect(clicked).toEqual([]);
  });
});
