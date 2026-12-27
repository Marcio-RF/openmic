import type { DictationResult, Recording } from "@openmic/core";
import { expect, test } from "vitest";
import dictationResults from "../../../packages/core/wire/dictation-result.json";
import { answerDictations } from "../src/dictation.ts";
import type { DictationAnswer, DictationEvent } from "../src/native.ts";
import { answersWithoutResult, dictationEvents } from "./wire.ts";

/** Sends the event to the webview, and gives what goes back to Rust. */
async function answersTo(
  event: DictationEvent,
  processDictation: (recording: Recording) => Promise<DictationResult>,
) {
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
  send(event);
  await new Promise((resolve) => setTimeout(resolve));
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

test("a core that fails is still an answer, without what it says", async () => {
  const answers = await answersTo(dictationEvents.stopped, () =>
    Promise.reject(new Error("bad text: what the user said")),
  );
  expect(answers).toEqual([[7, answersWithoutResult.failed]]);
});
