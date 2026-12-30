import type { Core, Recording } from "@openmic/core";
import type { DictationAnswer, finishDictation, onDictation } from "./native";
import type { Options } from "./settings/general/options";
import type { History } from "./settings/history/history";

/** The work of the main webview, even while its window is hidden. */
export async function startMainWebview({
  core,
  options,
  history,
  ...native
}: {
  core: Pick<Core, "processDictation" | "refreshModels">;
  onDictation: typeof onDictation;
  finishDictation: typeof finishDictation;
  options: Pick<Options, "start">;
  history: Pick<History, "reload" | "deleteItem">;
}): Promise<void> {
  await answerDictations({ ...core, ...native, history });
  void options.start();
  // It also deletes the Ditados that are too old.
  void history.reload();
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
  history,
}: Pick<Core, "processDictation"> & {
  onDictation: typeof onDictation;
  finishDictation: typeof finishDictation;
  history: Pick<History, "reload" | "deleteItem">;
}): Promise<void> {
  let lastCancelled = 0;
  /** The last Ditado that is in the Histórico. */
  let kept: { id: number; historyId: number } | undefined;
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
    const historyId = result.type === "text" ? result.historyId : undefined;
    if (isCancelled()) {
      if (historyId !== undefined) await history.deleteItem(historyId);
      return;
    }
    if (historyId !== undefined) kept = { id, historyId };
    const finishing = finish(id, result);
    void history.reload();
    await finishing;
  }
  await listen((event) => {
    if (event.kind === "cancelled") {
      lastCancelled = event.id;
      // It still can be after the answer, until the text goes to the field.
      if (kept?.id === event.id) void history.deleteItem(kept.historyId);
    }
    if (event.kind === "stopped") void answer(event.id, event.recording);
  });
}
