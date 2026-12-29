import type { Diagnosis } from "@openmic/core";
import { expect, test } from "vitest";
import { inOrder } from "../src/diagnosis.ts";
import { diagnoses } from "./wire.ts";

const nextTask = () => new Promise((resolve) => setTimeout(resolve));

test("a diagnosis waits for the one before it, even if that one fails", async () => {
  const sent: Diagnosis[] = [];
  let fail: (error: Error) => void = () => undefined;
  const tell = inOrder((diagnosis) => {
    sent.push(diagnosis);
    return new Promise((_, reject) => {
      fail = reject;
    });
  });

  tell(diagnoses["models-file"]);
  tell(diagnoses.dictation);
  await nextTask();
  expect(sent).toEqual([diagnoses["models-file"]]);

  fail(new Error("refused"));
  await nextTask();
  expect(sent).toEqual([diagnoses["models-file"], diagnoses.dictation]);
});
