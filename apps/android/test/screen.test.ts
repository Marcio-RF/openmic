import { expect, test } from "vitest";
import { judgeKey, nodesOf, textsOf } from "../scripts/screen.ts";

const APP = "io.github.marciorf.openmic.dev";
const TYPED = "493817265049";

const node = (attributes: Record<string, string>) =>
  `<node ${Object.entries({
    text: "",
    package: APP,
    "content-desc": "",
    password: "false",
    focused: "false",
    ...attributes,
  })
    .map(([name, value]) => `${name}="${value}"`)
    .join(" ")} />`;
/** As `uiautomator dump /dev/tty` prints it. */
const dump = (...nodes: string[]) =>
  `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0">${nodes.join("")}</hierarchy>UI hierchary dumped to: /dev/tty\n`;
const screen = (...nodes: string[]) => nodesOf(dump(...nodes)) ?? [];
const field = (text: string) => node({ text, password: "true" });

test("the texts of the screen, in its order, with the descriptions", () => {
  const nodes = screen(
    node({ text: "Settings" }),
    node({}),
    node({ "content-desc": "More options" }),
    node({ text: "Save &amp; check &#128273; &quot;a&quot; &lt;b&gt;" }),
  );
  expect(textsOf(nodes)).toEqual([
    "Settings",
    "More options",
    'Save & check 🔑 "a" <b>',
  ]);
});

test.each([
  ["Valid, ending in 9Xk2", "Valid, ending in ****"],
  ["Key saved, ending in 9Xk2.", "Key saved, ending in ****."],
  ["Chave salva, com final 9Xk2.", "Chave salva, com final ****."],
])("the end of a saved key is hidden: %s", (text, hidden) => {
  expect(textsOf(screen(node({ text })))).toEqual([hidden]);
});

test.each([
  ["nothing", ""],
  ["an error", "ERROR: could not get idle state.\n"],
  ["a cut tree", dump(field("•")).split("</hierarchy>")[0] ?? ""],
  ["a tree with nothing in it", dump()],
])("%s is not a screen that was read", (_, answer) => {
  expect(nodesOf(answer)).toBeUndefined();
});

test("a key given as bullets is hidden", () => {
  const nodes = screen(node({ text: "Groq key" }), field("•".repeat(12)));
  expect(judgeKey(nodes, TYPED)).toBe("hidden");
});

test.each([
  ["in the field", [field(TYPED)]],
  ["in another node", [field("•".repeat(12)), node({ text: `Key ${TYPED}` })]],
  [
    "in a description",
    [field("•".repeat(12)), node({ "content-desc": TYPED })],
  ],
  ["with letters that were lost", [field("49817265049")]],
  ["only its end", [field("•".repeat(8) + "5049")]],
  ["only its last character", [field("•".repeat(11) + "9")]],
])("a key that can be read, %s, is readable", (_, nodes) => {
  expect(judgeKey(screen(...nodes), TYPED)).toBe("readable");
});

test.each([
  ["no text", ""],
  ["fewer bullets", "•".repeat(7)],
  ["more bullets", "•".repeat(13)],
])("with %s in the field, the key did not get there", (_, text) => {
  expect(judgeKey(screen(field(text)), TYPED)).toBe("not typed");
});

test("without the field, the key did not get there", () => {
  expect(judgeKey(screen(node({ text: "•".repeat(12) })), TYPED)).toBe(
    "not typed",
  );
});
