// Makes the signed apps of a version and the draft of its Release. `usage` and the
// section "Making a release" of the README say how.
import { join } from "node:path";
import { parseCommandLine, usage, type Request } from "./args.ts";
import { thisMachine } from "./machine.ts";
import { release } from "./release.ts";

// Ctrl+C stops the program that is running. This goes on, to undo what it made and
// say so, and then stops too.
process.on("SIGINT", () => undefined);

const root = join(import.meta.dirname, "..", "..", "..");
try {
  release(root, requestOf(process.argv.slice(2)), thisMachine(root));
} catch (error) {
  console.error(`\n${error instanceof Error ? error.message : String(error)}`);
  console.error("\nSTOPPED. Nothing was published.");
  process.exitCode = 1;
}

function requestOf(args: string[]): Request {
  try {
    return parseCommandLine(args);
  } catch (error) {
    throw new Error(`${(error as Error).message}\n\n${usage}`, {
      cause: error,
    });
  }
}
