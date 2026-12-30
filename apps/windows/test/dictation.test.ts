import type {
  Core,
  Correction,
  DictationResult,
  Recording,
  Term,
} from "@openmic/core";
import { expect, test } from "vitest";
import dictationResults from "../../../packages/core/wire/dictation-result.json";
import { answerDictations, startMainWebview } from "../src/dictation.ts";
import type { DictationAnswer, DictationEvent } from "../src/native.ts";
import { answersWithoutResult, dictationEvents } from "./wire.ts";

/** A webview that listens, how to send it an event, and what goes back to Rust. */
async function webview(
  processDictation: Core["processDictation"],
  observeCorrection: Core["observeCorrection"] = () =>
    Promise.reject(new Error("not expected")),
) {
  const answers: [number, DictationAnswer][] = [];
  let send: (event: DictationEvent) => void = () => undefined;
  const deleted: number[] = [];
  let reloads = 0;
  let termReloads = 0;
  await answerDictations({
    processDictation,
    observeCorrection,
    termList: {
      reload: () => {
        termReloads++;
        return Promise.resolve();
      },
    },
    onDictation: (onEvent) => {
      send = onEvent;
      return Promise.resolve(() => undefined);
    },
    finishDictation: (id, answer) => {
      answers.push([id, answer]);
      return Promise.resolve();
    },
    history: {
      reload: () => {
        reloads++;
        return Promise.resolve();
      },
      deleteItem: (id) => {
        deleted.push(id);
        return Promise.resolve();
      },
    },
  });
  return {
    answers,
    deleted,
    reloads: () => reloads,
    termReloads: () => termReloads,
    send: async (event: DictationEvent) => {
      send(event);
      await new Promise((resolve) => setTimeout(resolve));
    },
  };
}

/** Sends the event to the webview, and gives what goes back to Rust. */
async function answersTo(
  event: DictationEvent,
  processDictation: Core["processDictation"],
) {
  const { answers, send } = await webview(processDictation);
  await send(event);
  return answers;
}

test("the core gets a finished recording, and its result goes back", async () => {
  const recordings: Recording[] = [];
  const text = dictationResults.text as DictationResult;

  const answers = await answersTo(dictationEvents.stopped, (recording) => {
    recordings.push(recording);
    return Promise.resolve(text);
  });

  expect(recordings).toEqual([{ audioRef: "recording-7", durationMs: 4200 }]);
  expect(answers).toEqual([[7, text]]);
});

test("a recording that only started asks nothing of the core", async () => {
  const answers = await answersTo(dictationEvents.started, () =>
    Promise.reject(new Error("not expected")),
  );
  expect(answers).toEqual([]);
});

test("the core knows of a cancellation, and its result does not go back", async () => {
  let finish: (result: DictationResult) => void = () => undefined;
  let isCancelled: () => boolean | undefined = () => undefined;
  const { answers, deleted, send } = await webview((_, cancellation) => {
    isCancelled = () => cancellation?.cancelled;
    return new Promise((resolve) => {
      finish = resolve;
    });
  });

  await send(dictationEvents.stopped);
  expect(isCancelled()).toBe(false);
  await send(dictationEvents.cancelled);
  expect(isCancelled()).toBe(true);
  // The core did not see it in time.
  finish(dictationResults.text as DictationResult);
  await new Promise((resolve) => setTimeout(resolve));

  expect(answers).toEqual([]);
  expect(deleted).toEqual([dictationResults.text.historyId]);
});

test("a Ditado cancelled after its answer leaves the Histórico, and no other does", async () => {
  const text = dictationResults.text as DictationResult;
  let historyId = 100;
  const { answers, deleted, send } = await webview(() =>
    Promise.resolve({ ...text, historyId: historyId++ } as DictationResult),
  );
  await send(dictationEvents.stopped);
  await send({ ...dictationEvents.stopped, id: 8 });
  expect(answers).toHaveLength(2);
  // This one was cancelled before it had a text.
  await send({ ...dictationEvents.cancelled, id: 9 });
  expect(deleted).toEqual([]);
  await send({ ...dictationEvents.cancelled, id: 8 });
  expect(deleted).toEqual([101]);
});

test("the Histórico on the screen follows each Ditado", async () => {
  const { reloads, send } = await webview(() =>
    Promise.resolve(dictationResults.text as DictationResult),
  );
  await send(dictationEvents.started);
  expect(reloads()).toBe(0);
  await send(dictationEvents.stopped);
  expect(reloads()).toBe(1);
});

const kaelith: Term = {
  spelling: "Kaelith",
  heardForms: [],
  origin: "learned",
  lastUsedAt: 0,
};

test("the core gets a correction, and the Dicionário on the screen follows it", async () => {
  const corrections: Correction[] = [];
  const { answers, termReloads, send } = await webview(
    () => Promise.reject(new Error("not expected")),
    (correction) => {
      corrections.push(correction);
      return Promise.resolve([kaelith]);
    },
  );
  await send(dictationEvents.corrected);
  expect(corrections).toEqual([
    {
      insertedText: "Fala com a Caelite.",
      fieldTextBefore: "Oi! Fala com a Caelite.",
      fieldText: "Oi! Fala com a Kaelith.",
    },
  ]);
  expect(termReloads()).toBe(1);
  expect(answers).toEqual([]);
});

test.each<[string, Core["observeCorrection"]]>([
  ["teaches nothing", () => Promise.resolve([])],
  ["fails", () => Promise.reject(new Error("bad field: what the user wrote"))],
])("a correction that %s changes nothing", async (_, observeCorrection) => {
  const text = dictationResults.text as DictationResult;
  const { answers, termReloads, send } = await webview(
    () => Promise.resolve(text),
    observeCorrection,
  );
  await send(dictationEvents.corrected);
  await send(dictationEvents.stopped);
  expect(termReloads()).toBe(0);
  expect(answers).toEqual([[7, text]]);
});

test("a recording that comes after its cancellation does not reach the core", async () => {
  const asked: number[] = [];
  const { answers, send } = await webview(({ durationMs }) => {
    asked.push(durationMs);
    return Promise.reject(new Error("for the next one"));
  });

  await send(dictationEvents.cancelled);
  await send(dictationEvents.stopped);
  expect(asked).toEqual([]);

  await send({ ...dictationEvents.stopped, id: 8 });
  expect(asked).toEqual([4200]);
  expect(answers).toEqual([[8, answersWithoutResult.failed]]);
});

test("a core that fails is still an answer, without what it says", async () => {
  const answers = await answersTo(dictationEvents.stopped, () =>
    Promise.reject(new Error("bad text: what the user said")),
  );
  expect(answers).toEqual([[7, answersWithoutResult.failed]]);
});

test("the main webview reads the options and the Histórico and asks for the models once it can answer, and does not wait for them", async () => {
  const steps: string[] = [];
  await startMainWebview({
    core: {
      processDictation: () => Promise.reject(new Error("not expected")),
      observeCorrection: () => Promise.reject(new Error("not expected")),
      refreshModels: () => {
        steps.push("models");
        return new Promise(() => undefined);
      },
    },
    onDictation: () => {
      steps.push("listening");
      return Promise.resolve(() => undefined);
    },
    finishDictation: () => Promise.resolve(),
    options: {
      start: () => {
        steps.push("options");
        return new Promise(() => undefined);
      },
    },
    history: {
      reload: () => {
        steps.push("history");
        return new Promise(() => undefined);
      },
      deleteItem: () => Promise.reject(new Error("not expected")),
    },
    termList: { reload: () => Promise.reject(new Error("not expected")) },
  });
  expect(steps).toEqual(["listening", "options", "history", "models"]);
});
