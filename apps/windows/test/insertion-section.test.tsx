import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { InsertionSection } from "../src/diagnostics/insertion/InsertionSection.tsx";
import type {
  Attempt,
  FieldContent,
  Insertion,
} from "../src/diagnostics/snapshot.ts";
import { type Language, LanguageContext } from "../src/language.tsx";

const inserted: Attempt = {
  target: { app: "chrome.exe", windowClass: "Chrome", elevated: false },
  field: {
    controlType: "Edit",
    className: "",
    content: { kind: "editable", text: "Olá! Deu certo?" },
  },
  shortcut: "ctrlV",
  outcome: { kind: "inserted" },
};

function renderHtml(
  insertion: Insertion | null,
  language: Language,
  insertOnGesture = false,
) {
  return renderToStaticMarkup(
    <LanguageContext value={language}>
      <InsertionSection
        insertion={insertion}
        insertOnGesture={insertOnGesture}
        onInsertOnGesture={() => undefined}
        pasteWith="automatic"
        onPasteWith={() => undefined}
        onInsertLater={() => undefined}
      />
    </LanguageContext>,
  );
}

function render(insertion: Insertion | null, language: Language = "en") {
  return renderHtml(insertion, language)
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ");
}

function renderAttempt(attempt: Partial<Attempt>, language?: Language) {
  return render(
    { status: "done", at: 0, attempt: { ...inserted, ...attempt } },
    language,
  );
}

function withContent(content: FieldContent): Partial<Attempt> {
  return { field: { controlType: "Edit", className: "", content } };
}

describe("the last insertion on the diagnostics screen", () => {
  test("a confirmed insertion shows the app, the text and the shortcut", () => {
    const text = renderAttempt({});
    expect(text).toContain("Inserted: the text was seen in the field");
    expect(text).toContain("App chrome.exe");
    expect(text).toContain("Elevated window No");
    expect(text).toContain("Password field No");
    expect(text).toContain("Shortcut sent Ctrl+V");
    expect(text).toContain("Olá! Deu certo?");
  });

  test("an unconfirmed insertion does not claim that the text went in", () => {
    const text = renderAttempt({
      ...withContent({ kind: "editable", text: null }),
      outcome: { kind: "unconfirmed", because: { reason: "unreadable" } },
    });
    expect(text).toContain("Sent, but not confirmed");
    expect(text).toContain("the app does not let the field be read");
    expect(text).not.toContain("Inserted:");
  });

  test("a password field is shown as such, without a text", () => {
    const text = renderAttempt({
      ...withContent({ kind: "password" }),
      shortcut: null,
      outcome: { kind: "refused", because: { reason: "password" } },
    });
    expect(text).toContain("Not inserted: it is a password field");
    expect(text).toContain("Password field Yes");
    expect(text).toContain("Not read, because it is a password field");
    expect(text).toContain("Shortcut sent None");
  });

  test("what is not known about an elevated window is not made up", () => {
    const text = renderAttempt({
      target: { app: null, windowClass: "Shell", elevated: true },
      field: null,
      shortcut: null,
      outcome: { kind: "refused", because: { reason: "elevated" } },
    });
    expect(text).toContain("Elevated window Yes");
    expect(text).toContain("Password field Not checked");
    expect(text).toContain("App Unknown (Shell)");
  });

  test("an empty field is told apart from one that cannot be read", () => {
    expect(
      renderAttempt(withContent({ kind: "editable", text: "" })),
    ).toContain("Empty");
  });

  test("the message of Windows is shown when there is one", () => {
    const text = renderAttempt({
      field: null,
      outcome: {
        kind: "refused",
        because: { reason: "clipboardFailed", message: "no memory" },
      },
    });
    expect(text).toContain("no memory");
  });

  test("an old result is not shown while another attempt runs", () => {
    expect(render(null)).toContain("No attempt yet");
    expect(render({ status: "waiting" })).toContain("Go to the target app");
    expect(render({ status: "running" })).toContain("Inserting");
  });

  test("the switch of the insertion by gesture shows whether it is on", () => {
    const switchIn = (html: string) =>
      /<input[^>]*checkbox[^>]*>/.exec(html)?.[0];
    expect(switchIn(renderHtml(null, "en", true))).toContain("checked");
    expect(switchIn(renderHtml(null, "en", false))).not.toContain("checked");
    expect(render(null)).toContain(
      "Insert a test text when a dictation finishes",
    );
  });

  test("the texts follow the interface language", () => {
    expect(renderAttempt({}, "pt-BR")).toContain(
      "Inseriu: o texto foi visto no campo",
    );
  });
});
