// What `uiautomator dump` says of the screen: the same tree that every
// accessibility service gets.

export interface Node {
  text: string;
  description: string;
  app: string;
  isPassword: boolean;
  isFocused: boolean;
  /** Whether a touch does something, for a button. */
  isEnabled: boolean;
  /** Without what is outside of the screen. */
  bounds: Bounds;
  /** As the app names it, only for what `dev-check` looks for. */
  tag: string;
}

export interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** As `SettingsPage.kt` has them. */
const PAGE = "settings-page";
const CLOSED = "section-closed";
/** As `FirstUsePage.kt` has them. */
const FIRST_USE = "first-use-page";
const NEXT = "first-use-next";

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
      isEnabled: attribute("enabled") === "true",
      bounds: boundsOf(attribute("bounds")),
      tag: attribute("resource-id"),
    };
  });
  return nodes.length > 0 ? nodes : undefined;
}

/** `[left,top][right,bottom]`. */
function boundsOf(text: string): Bounds {
  const [left = 0, top = 0, right = 0, bottom = 0] =
    text.match(/-?\d+/g)?.map(Number) ?? [];
  return { left, top, right, bottom };
}

/** The page of the settings, which scrolls. */
export const pageOf = (nodes: Node[]): Node | undefined =>
  nodes.find(({ tag }) => tag === PAGE);

/** The first section on the screen that is closed, by the state that the app gives it and not by a name. */
export const closedSectionOf = (nodes: Node[]): Node | undefined =>
  nodes.find(({ tag }) => tag === CLOSED);

/**
 * Without what the edge of the page cuts: of a line that is cut, the tree has only
 * some texts. Another screen has it whole, if they are half a page apart, except
 * for what is longer than that.
 */
export function wholeOf(nodes: Node[]): Node[] {
  const page = pageOf(nodes)?.bounds;
  if (!page) return nodes;
  return nodes.filter(
    ({ bounds: { top, bottom } }) =>
      (top > page.top && bottom < page.bottom) ||
      bottom - top > (page.bottom - page.top) / 2,
  );
}

/** The texts of a page read from the top, with those of the next screen, which begins with some that are already there. */
export function joined(page: string[], screen: string[]): string[] {
  let again = Math.min(page.length, screen.length);
  while (
    !screen.slice(0, again).every((text, at) => text === page.at(at - again))
  )
    again--;
  return [...page, ...screen.slice(again)];
}

/** The button that goes on in the first use. Nothing if the screen is another one. */
export const nextOf = (nodes: Node[]): Node | undefined =>
  nodes.some(({ tag }) => tag === FIRST_USE)
    ? nodes.find(({ tag }) => tag === NEXT)
    : undefined;

/** What to print, without the end of a saved key. */
export const textsOf = (nodes: Node[]) =>
  nodes
    .flatMap(({ text, description }) => [text, description])
    .filter((text) => text !== "")
    .map((text) => text.replace(SAVED_KEY, "$1 ****"));

/**
 * Who has the screen, for when it is not the app. A dialog of Android, such as the
 * one about another app that does not respond, covers the app: only its texts
 * tell which one it is.
 */
export function ownerOf(nodes: Node[]): string {
  const owner = nodes[0]?.app ?? "";
  if (owner !== "android") return owner;
  return `${owner}, with: ${textsOf(nodes).join(" | ")}`;
}

/**
 * Whether the tree gives away what was typed in the field of the key.
 *
 * `not typed`: the field does not have as many characters as were typed, so
 * nothing can be said. `adb shell input text` loses some when the app is slow.
 *
 * `typed` has only digits, because the only four in a row that the app shows are
 * the year of a Ditado in the Histórico, which `typed` does not have.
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
