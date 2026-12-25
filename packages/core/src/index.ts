import { runExample, type ExampleInput, type ExampleResult } from "./example";
import type { Ports } from "./ports";

export type { ExampleInput, ExampleResult } from "./example";
export type { JsonValue } from "./json";
export type * from "./ports";

export interface Core {
  /** Placeholder that proves the seam. Remove it with the first real operation. */
  runExample(input: ExampleInput): Promise<ExampleResult>;
}

export function createCore(ports: Ports): Core {
  return {
    runExample: (input) => runExample(ports, input),
  };
}
