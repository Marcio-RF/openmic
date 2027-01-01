import { expect, test } from "vitest";
import {
  closedSectionOf,
  joined,
  judgeKey,
  nextOf,
  nodesOf,
  ownerOf,
  pageOf,
  textsOf,
  wholeOf,
} from "../scripts/screen.ts";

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

test("a dialog of Android says what it is, and another app only its name", () => {
  const dialog = [
    node({ package: "android", text: "System UI isn't responding" }),
    node({ package: "android", text: "Wait" }),
  ];
  expect(ownerOf(screen(...dialog))).toBe(
    "android, with: System UI isn't responding | Wait",
  );
  const other = node({ package: "com.example.notes", text: "private" });
  expect(ownerOf(screen(other))).toBe("com.example.notes");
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

test("the page and the first closed section are found by their tags, in any language", () => {
  const nodes = screen(
    node({ "resource-id": "settings-page", bounds: "[0,63][1080,2337]" }),
    node({ "resource-id": "section-open", bounds: "[42,200][1038,400]" }),
    node({ "resource-id": "section-closed", bounds: "[42,500][1038,700]" }),
    node({ "resource-id": "section-closed", bounds: "[42,800][1038,900]" }),
  );
  expect(pageOf(nodes)?.bounds).toEqual({
    left: 0,
    top: 63,
    right: 1080,
    bottom: 2337,
  });
  expect(closedSectionOf(nodes)?.bounds.top).toBe(500);
});

test("a closed section that the edge of the page cuts waits for the next screen", () => {
  const nodes = screen(
    node({ "resource-id": "settings-page", bounds: "[0,100][1080,1100]" }),
    node({ "resource-id": "section-closed", bounds: "[42,1090][1038,1100]" }),
  );
  expect(closedSectionOf(wholeOf(nodes))).toBeUndefined();
});

test("without a closed section, there is none to open", () => {
  const nodes = screen(node({ "resource-id": "section-open" }));
  expect(closedSectionOf(nodes)).toBeUndefined();
  expect(pageOf(nodes)).toBeUndefined();
});

test.each([
  ["the first screen", [], ["a", "b"], ["a", "b"]],
  ["part of it again", ["a", "b", "c"], ["b", "c", "d"], ["a", "b", "c", "d"]],
  ["all of it again", ["a", "b"], ["a", "b"], ["a", "b"]],
  ["nothing of it again", ["a", "b"], ["c"], ["a", "b", "c"]],
  [
    "a text that repeats",
    ["On", "x", "On"],
    ["On", "y"],
    ["On", "x", "On", "y"],
  ],
  [
    "a text that comes twice in a row",
    ["a", "Remove", "Remove"],
    ["Remove", "Remove", "b"],
    ["a", "Remove", "Remove", "b"],
  ],
])("the texts of a page go on with %s", (_, page, next, all) => {
  expect(joined(page, next)).toEqual(all);
});

test("what the edge of the page cuts waits for the next screen, unless no screen has all of it", () => {
  const nodes = screen(
    node({ "resource-id": "settings-page", bounds: "[0,100][1080,1100]" }),
    node({ text: "cut above", bounds: "[42,100][500,130]" }),
    node({ text: "whole", bounds: "[42,200][500,260]" }),
    node({ text: "cut below", bounds: "[42,1080][500,1100]" }),
  );
  expect(textsOf(wholeOf(nodes))).toEqual(["whole"]);
  const long = screen(
    node({ "resource-id": "settings-page", bounds: "[0,100][1080,1100]" }),
    node({ text: "very long", bounds: "[42,300][500,1100]" }),
  );
  expect(textsOf(wholeOf(long))).toEqual(["very long"]);
  const other = screen(node({ text: "another screen", bounds: "[0,0][9,9]" }));
  expect(textsOf(wholeOf(other))).toEqual(["another screen"]);
});

test("the button of the first use, and whether it goes on", () => {
  const page = node({ "resource-id": "first-use-page" });
  const button = (enabled: string) =>
    node({ "resource-id": "first-use-next", enabled, bounds: "[1,2][3,4]" });

  expect(nextOf(screen(page, node({}), button("true")))).toMatchObject({
    isEnabled: true,
    bounds: { left: 1, top: 2, right: 3, bottom: 4 },
  });
  expect(nextOf(screen(page, button("false")))?.isEnabled).toBe(false);
  // Another screen of the app.
  expect(
    nextOf(screen(node({ "resource-id": "settings-page" }))),
  ).toBeUndefined();
  expect(nextOf(screen(button("true")))).toBeUndefined();
});
