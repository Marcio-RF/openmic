// A fake Groq on this computer, for the `fake` variant of the Android app on an
// emulator:
//   node tools/fake-groq/src/main.ts [first answer, such as "type=429"]
// To change the answer while it runs:
//   curl "localhost:8123/answer?type=slow&seconds=20"
import { CHOICES, startFakeGroq } from "./server.ts";

/** `ToFakeGroq.kt`, of the Android app, has it too. */
const PORT = 8123;

const { port } = await startFakeGroq(
  PORT,
  (line) => {
    console.log(line);
  },
  process.argv[2],
);
console.log(
  `The fake Groq is ready. curl "localhost:${String(port)}/answer?type=<answer>" changes what it answers.\n${CHOICES}`,
);
