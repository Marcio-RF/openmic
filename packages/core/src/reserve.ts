import { isModelNotFound } from "./groq";
import type { ModelStatus } from "./model-status";
import type { Choices, ModelChoice, Step } from "./models";
import type { HttpResult } from "./ports";

/**
 * Asks the default model of a step and, when Groq cannot serve it, the reserve,
 * once. Gives the results in the order of the requests: the last one counts.
 */
export async function askWithReserve<Choice extends ModelChoice>(
  step: Step,
  { default: preferred, reserve }: Choices<Choice>,
  status: ModelStatus,
  send: (choice: Choice) => Promise<HttpResult>,
): Promise<[HttpResult] | [HttpResult, HttpResult]> {
  const ask = async (choice: Choice) => {
    const result = await send(choice);
    if (isModelNotFound(result)) status.markOffline(choice.model);
    return result;
  };
  const askReserve = async () => {
    const result = await ask(reserve);
    if (isModelNotFound(result)) {
      status.noteReserveNotFound(step, preferred.model);
    }
    return result;
  };
  // The reserve is asked even if it is marked: there is nothing else to ask.
  if (!status.isAvailable(preferred.model)) return [await askReserve()];
  const result = await ask(preferred);
  return isForTheReserve(result) ? [result, await askReserve()] : [result];
}

/** After a timeout or a refusal of the request, the reserve would not help. */
function isForTheReserve(result: HttpResult): boolean {
  return (
    isModelNotFound(result) ||
    (result.type === "response" &&
      (result.status === 429 || result.status >= 500))
  );
}
