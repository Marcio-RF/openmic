import type { Core, Recording } from "@openmic/core";
import type { DictationAnswer, finishDictation, onDictation } from "./native";
import type { Options } from "./settings/general/options";

/** The work of the main webview, even while its window is hidden. */
export async function startMainWebview({
  core,
  options,
  ...native
}: {
  core: Pick<Core, "processDictation" | "refreshModels">;
  onDictation: typeof onDictation;
  finishDictation: typeof finishDictation;
  options: Pick<Options, "start">;
}): Promise<void> {
  await answerDictations({ ...core, ...native });
  void options.start();
  // A Ditado does not wait for it.
  void core.refreshModels();
}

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
  let lastCancelled = 0;
  async function answer(id: number, recording: Recording) {
    const isCancelled = () => id <= lastCancelled;
    if (isCancelled()) return;
    let result: DictationAnswer;
    try {
      result = await processDictation(recording, {
        get cancelled() {
          return isCancelled();
        },
      });
    } catch {
      result = { type: "failed" };
    }
    if (!isCancelled()) await finish(id, result);
  }
  await listen((event) => {
    if (event.kind === "cancelled") lastCancelled = event.id;
    if (event.kind === "stopped") void answer(event.id, event.recording);
  });
}
