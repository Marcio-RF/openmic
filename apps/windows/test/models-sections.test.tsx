import type {
  DictationDiagnosis,
  ModelsFileDiagnosis,
  StepDiagnosis,
} from "@openmic/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { Sections } from "../src/diagnostics/Diagnostics.tsx";
import { LastDictationSection } from "../src/diagnostics/models/LastDictationSection.tsx";
import { ModelsFileSection } from "../src/diagnostics/models/ModelsFileSection.tsx";
import { type Language, LanguageContext } from "../src/language.tsx";
import { modelsFileReads, snapshots, steps, tryFailures } from "./wire.ts";

function textOf(section: React.ReactNode, language: Language) {
  return renderToStaticMarkup(
    <LanguageContext value={language}>{section}</LanguageContext>,
  )
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ");
}

const dictation = (
  diagnosis: DictationDiagnosis | null,
  language: Language = "en",
) => textOf(<LastDictationSection dictation={diagnosis} />, language);

const modelsFile = (
  diagnosis: ModelsFileDiagnosis | null,
  language: Language = "en",
) => textOf(<ModelsFileSection modelsFile={diagnosis} />, language);

const answered: StepDiagnosis = {
  type: "run",
  defaultSkipped: null,
  failures: [],
  answeredBy: { model: "whisper-large-v3-turbo", role: "default" },
};

test("the diagnostics screen has what the core tells of the models", () => {
  const { inUse } = snapshots;
  const screen = textOf(<Sections snapshot={inUse} />, "en");
  expect(screen).toContain(dictation(inUse.dictation));
  expect(screen).toContain(modelsFile(inUse.modelsFile));
});

describe("the last Ditado on the diagnostics screen", () => {
  test("before the first one, there is nothing to show", () => {
    expect(dictation(null)).toContain("No dictation yet");
  });

  test("the reserve that answered comes after why the default model failed", () => {
    expect(dictation(snapshots.inUse.dictation)).toMatch(
      /Transcription whisper-large-v3-turbo \(default\) failed: Groq answered 503 whisper-large-v3 \(reserve\) answered Cleanup/,
    );
  });

  test("a reserve that was asked first comes with the reason", () => {
    expect(dictation(snapshots.inUse.dictation)).toContain(
      "Cleanup qwen/qwen3.8-27b (default) was not asked: it is at its usage limit openai/gpt-oss-120b (reserve) failed: timed out No model gave a result",
    );
    const offline: StepDiagnosis = {
      ...answered,
      defaultSkipped: { model: "a-model", because: "offline" },
    };
    expect(dictation({ transcription: offline, cleanup: answered })).toContain(
      "a-model (default) was not asked: it is marked as offline",
    );
  });

  test("both steps can fail", () => {
    const failed = (...types: (keyof typeof tryFailures)[]): StepDiagnosis => ({
      ...answered,
      answeredBy: null,
      failures: types.map((type, index) => ({
        model: `model-${String(index)}`,
        role: index === 0 ? "default" : "reserve",
        failure: tryFailures[type],
      })),
    });
    const text = dictation({
      transcription: failed("status", "network-error"),
      cleanup: failed("unusable"),
    });
    expect(text).toContain("model-1 (reserve) failed: no network");
    expect(text).toContain("the answer (200) cannot be used");
    expect(text.match(/No model gave a result/g)).toHaveLength(2);
    expect(text).not.toContain(") answered");
  });

  test("a step that did not happen is not shown as a failure", () => {
    const text = dictation({
      transcription: answered,
      cleanup: steps["not-run"],
    });
    expect(text).toContain("Cleanup Did not happen");
    expect(text).not.toContain("failed");
    expect(text).not.toContain("No model gave a result");
  });

  test("the texts follow the interface language", () => {
    const text = dictation(snapshots.inUse.dictation, "pt-BR");
    expect(text).toContain("Último Ditado");
    expect(text).toContain("whisper-large-v3 (reserva) respondeu");
    expect(text).toContain("Limpeza");
  });
});

describe("the models file on the diagnostics screen", () => {
  const at = new Date(2026, 0, 2, 3, 4, 5).getTime();

  test("shows which file is in use, and the last read with its day", () => {
    const text = modelsFile({
      inUse: "embedded",
      lastRead: { at, outcome: modelsFileReads.status },
    });
    expect(text).toContain("In use The copy that comes with the app");
    expect(text).toMatch(/Last read The server answered 404 .*2026.*3:04:05/);
  });

  test("a stored file is told from the copy of the app", () => {
    const text = modelsFile(snapshots.inUse.modelsFile);
    expect(text).toContain("In use The stored one");
    expect(text).not.toContain("copy");
  });

  test("without a read there is no time", () => {
    expect(modelsFile({ inUse: "embedded", lastRead: null })).toContain(
      "Last read None",
    );
  });

  test("a read of before the app opened has its time and no result", () => {
    const text = modelsFile({
      inUse: "stored",
      lastRead: { at, outcome: null },
    });
    expect(text).toMatch(/result is not kept.*2026/);
  });

  test("nothing is made up before the core tells", () => {
    const text = modelsFile(null);
    expect(text).toContain("Not known yet");
    expect(text).not.toContain("In use");
  });

  test("the texts follow the interface language", () => {
    const text = modelsFile(snapshots.inUse.modelsFile, "pt-BR");
    expect(text).toContain("Arquivo de modelos");
    expect(text).toContain("Em uso O guardado");
  });
});
