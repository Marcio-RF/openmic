import type { Core, DictationResult, Recording } from "@openmic/core";
import { expect, test } from "vitest";
import dictationResults from "../../../packages/core/wire/dictation-result.json";
import { answerDictations, startMainWebview } from "../src/dictation.ts";
import type { DictationAnswer, DictationEvent } from "../src/native.ts";
import { answersWithoutResult, dictationEvents } from "./wire.ts";

/** A webview that listens, how to send it an event, and what goes back to Rust. */
async function webview(processDictation: Core["processDictation"]) {
  const answers: [number, DictationAnswer][] = [];
  let send: (event: DictationEvent) => void = () => undefined;
  await answerDictations({
    processDictation,
    onDictation: (onEvent) => {
      send = onEvent;
      return Promise.resolve(() => undefined);
    },
    finishDictation: (id, answer) => {
      answers.push([id, answer]);
      return Promise.resolve();
    },
  });
  return {
    answers,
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
  const { answers, send } = await webview((_, cancellation) => {
    isCancelled = () => cancellation?.cancelled;
    return new Promise((resolve) => {
      finish = resolve;
    });
  });

  await send(dictationEvents.stopped);
  expect(isCancelled()).toBe(false);
  await send(dictationEvents.cancelled);
  expect(isCancelled()).toBe(true);
  finish(dictationResults.text as DictationResult);
  await new Promise((resolve) => setTimeout(resolve));

  expect(answers).toEqual([]);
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

test("the main webview reads the options and asks for the models once it can answer, and does not wait for them", async () => {
  const steps: string[] = [];
  await startMainWebview({
    core: {
      processDictation: () => Promise.reject(new Error("not expected")),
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
  });
  expect(steps).toEqual(["listening", "options", "models"]);
});
