// What `uiautomator dump` says of the screen: the same tree that every
// accessibility service gets.

export interface Node {
  text: string;
  description: string;
  app: string;
  isPassword: boolean;
  isFocused: boolean;
}

/** In English and in Portuguese, as in the `strings.xml` files. */
const SAVED_KEY = /(ending in|com final) [^\s.]{4}/g;

/** Nothing if the screen could not be read, which is not an empty screen. */
export function nodesOf(answer: string): Node[] | undefined {
  const tree = /<hierarchy.*<\/hierarchy>/s.exec(answer)?.[0];
  const nodes = [...(tree ?? "").matchAll(/<node [^>]*>/g)].map(([node]) => {
    const attribute = (name: string) =>
      unescape(new RegExp(` ${name}="([^"]*)"`).exec(node)?.[1] ?? "");
    return {
      text: attribute("text"),
      description: attribute("content-desc"),
      app: attribute("package"),
      isPassword: attribute("password") === "true",
      isFocused: attribute("focused") === "true",
    };
  });
  return nodes.length > 0 ? nodes : undefined;
}

/** What to print, without the end of a saved key. */
export const textsOf = (nodes: Node[]) =>
  nodes
    .flatMap(({ text, description }) => [text, description])
    .filter((text) => text !== "")
    .map((text) => text.replace(SAVED_KEY, "$1 ****"));

/**
 * Whether the tree gives away what was typed in the field of the key.
 *
 * `not typed`: the field does not have as many characters as were typed, so
 * nothing can be said. `adb shell input text` loses some when the app is slow.
 *
 * `typed` has only digits, because no text of the app has four of them in a row.
 */
export function judgeKey(
  nodes: Node[],
  typed: string,
): "readable" | "hidden" | "not typed" {
  const field = nodes.find((node) => node.isPassword)?.text ?? "";
  const isReadable =
    new RegExp(`[${typed}]`).test(field) ||
    nodes.some(({ text, description }) =>
      hasPartOf(typed, `${text}\n${description}`),
    );
  if (isReadable) return "readable";
  return field.length === typed.length ? "hidden" : "not typed";
}

/** Four characters in a row are enough: some may be lost, or be hidden. */
function hasPartOf(typed: string, text: string) {
  for (let at = 0; at + 4 <= typed.length; at++)
    if (text.includes(typed.slice(at, at + 4))) return true;
  return false;
}

const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

const unescape = (text: string) =>
  text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, ...codes) => {
    const [decimal, hexadecimal, name] = codes as (string | undefined)[];
    if (name) return NAMED[name] ?? all;
    return String.fromCodePoint(
      decimal ? Number(decimal) : parseInt(hexadecimal ?? "", 16),
    );
  });
