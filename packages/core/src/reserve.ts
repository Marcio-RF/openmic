import { isModelGone } from "./groq";
import type { ModelStatus } from "./model-status";
import type { Choices, ModelChoice, Step } from "./models";
import type { HttpResult } from "./ports";
import type { StepTrace } from "./trace";

/** The models of a step, and what the Ditado knows and learns of them. */
export interface StepModels<Choice extends ModelChoice> {
  step: Step;
  choices: Choices<Choice>;
  status: ModelStatus;
  trace: StepTrace;
  /** Throws if the user no longer wants the Ditado. */
  stopIfCancelled: () => void;
}

/**
 * Asks the default model of a step and, when Groq cannot serve it, the reserve,
 * once. Gives the results in the order of the requests: the last one counts.
 */
export async function askWithReserve<Choice extends ModelChoice>(
  { step, choices, status, trace, stopIfCancelled }: StepModels<Choice>,
  send: (choice: Choice) => Promise<HttpResult>,
): Promise<[HttpResult] | [HttpResult, HttpResult]> {
  const preferred = choices.default;
  const ask = async (role: keyof Choices<Choice>) => {
    // Neither the audio nor the text goes to Groq after that.
    stopIfCancelled();
    const choice = choices[role];
    const asked = { model: choice.model, role };
    const result = await send(choice).catch((error: unknown) => {
      trace.tried(asked, null);
      throw error;
    });
    trace.tried(asked, result);
    if (isModelGone(result)) status.markOffline(choice.model);
    return result;
  };
  const askReserve = async () => {
    const result = await ask("reserve");
    if (isModelGone(result)) {
      status.noteReserveGone(step, preferred.model);
    }
    return result;
  };
  const because = status.whyUnavailable(preferred.model);
  if (because !== null) {
    trace.skippedDefault({ model: preferred.model, because });
    // It is asked even if it is marked: there is nothing else to ask.
    return [await askReserve()];
  }
  const result = await ask("default");
  return isForTheReserve(result) ? [result, await askReserve()] : [result];
}

/** After a timeout or a refusal of the request, the reserve would not help. */
function isForTheReserve(result: HttpResult): boolean {
  return (
    isModelGone(result) ||
    (result.type === "response" &&
      (result.status === 429 || result.status >= 500))
  );
}
