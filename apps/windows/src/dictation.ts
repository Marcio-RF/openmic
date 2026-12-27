import type { Core } from "@openmic/core";
import type {
  DictationAnswer,
  DictationEvent,
  finishDictation,
  onDictation,
} from "./native";

/**
 * Gives each finished recording to the core, and its result back to Rust. Never
 * logs a result or an error: both could have what the user said.
 */
export async function answerDictations({
  processDictation,
  onDictation: listen,
  finishDictation: finish,
}: Pick<Core, "processDictation"> & {
  onDictation: typeof onDictation;
  finishDictation: typeof finishDictation;
}): Promise<void> {
  async function answer(event: DictationEvent) {
    if (event.kind !== "stopped") return;
    let result: DictationAnswer;
    try {
      result = await processDictation(event.recording);
    } catch {
      result = { type: "failed" };
    }
    await finish(event.id, result);
  }
  await listen((event) => void answer(event));
}
