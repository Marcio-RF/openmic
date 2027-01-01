// Makes the sample of a version in `released/`, or checks that it is the one that
// this code makes, without changing anything:
//   pnpm --filter @openmic/core released create <version>
//   pnpm --filter @openmic/core released check <version>
// The section "The released formats" of the README says when.
import { checkSample, createSample, RELEASED } from "./released-sample.ts";

const commands = { create: createSample, check: checkSample };
const [name = "", version = "", ...others] = process.argv.slice(2);

try {
  if ((name !== "create" && name !== "check") || others.length > 0) {
    throw new Error("Use: released <create|check> <version>");
  }
  await commands[name](RELEASED, version);
  console.log(
    name === "create"
      ? `The sample of ${version} is in packages/core/released/${version}. Commit it.`
      : `The sample of ${version} is the one that this code makes.`,
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
