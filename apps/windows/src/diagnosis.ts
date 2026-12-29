import type { Diagnosis } from "@openmic/core";

/**
 * Gives each diagnosis to Rust only after the one before it arrived, so that an
 * older one never replaces a newer one there. One that fails is lost.
 */
export function inOrder(
  record: (diagnosis: Diagnosis) => Promise<void>,
): (diagnosis: Diagnosis) => void {
  let last = Promise.resolve();
  return (diagnosis) => {
    last = last.then(() => record(diagnosis)).catch(() => undefined);
  };
}
