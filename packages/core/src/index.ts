import { validateKey, type KeyState } from "./key";
import type { Ports } from "./ports";

export type { JsonValue } from "./json";
export type { KeyState } from "./key";
export { checkPorts, type PortCheck } from "./port-check";
export type * from "./ports";

export interface Core {
  /** Checks with Groq the key that the platform has saved. */
  validateKey(): Promise<KeyState>;
}

/** The ports that some operation uses. The others join with their first use. */
export type CorePorts = Pick<Ports, "http">;

export function createCore(ports: CorePorts): Core {
  return {
    validateKey: () => validateKey(ports),
  };
}
