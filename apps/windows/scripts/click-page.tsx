// What the file of the clicks imports: see `click.ts`. It runs in Edge.
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { type Language, LanguageContext } from "../src/language";

const page = document.createElement("div");
let root: Root | undefined;
let lines: string[] = [];
const printed: string[] = [];

export function print(text: string) {
  printed.push(text);
}

/** Shows a section, in the place of the one before, and prints it. */
export async function show(section: ReactNode, language: Language = "pt-BR") {
  document.body.append(page);
  root?.unmount();
  const next = createRoot(page);
  root = next;
  lines = [];
  flushSync(() => {
    next.render(<LanguageContext value={language}>{section}</LanguageContext>);
  });
  await look("Start");
}

/** Clicks the button with this text or label, and prints what changed. */
export async function press(name: string, index = 0) {
  const buttons = [...page.querySelectorAll("button")].filter(
    (button) => (button.ariaLabel ?? button.textContent) === name,
  );
  const button = buttons[index];
  if (!button) throw new Error(`There is no button "${name}"`);
  if (button.disabled) throw new Error(`The button "${name}" is disabled`);
  button.click();
  await look(`Pressed "${name}"`);
}

/** Changes the field whose label starts with this. A checkbox takes a boolean. */
export async function fill(label: string, value: string | boolean) {
  const field = [
    ...page.querySelectorAll<
      HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
    >("input, textarea, select"),
  ].find((one) =>
    [one.ariaLabel, ...[...(one.labels ?? [])].map((l) => l.textContent)].some(
      (name) => name?.trim().startsWith(label),
    ),
  );
  if (!field) throw new Error(`There is no field "${label}"`);
  if (typeof value === "boolean") {
    if ((field as HTMLInputElement).checked !== value) field.click();
  } else {
    // React keeps the value that it knows in a setter of the element itself.
    const prototype = Object.getPrototypeOf(field) as object;
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(
      field,
      value,
    );
    const type = field instanceof HTMLSelectElement ? "change" : "input";
    field.dispatchEvent(new Event(type, { bubbles: true }));
  }
  await look(`Filled "${label}"`);
}

async function look(step: string) {
  // For the promises of the section, and what React draws after them.
  await new Promise((resolve) => setTimeout(resolve, 50));
  const before = lines;
  lines = page.innerText.split("\n").filter((line) => line.trim());
  const focused = document.activeElement?.id;
  print(`\n## ${step}${focused ? ` (the focus is in #${focused})` : ""}`);
  for (const line of without(before, lines)) print(`- ${line}`);
  for (const line of without(lines, before)) print(`+ ${line}`);
}

/** The lines of one that the other does not have, or has fewer times. */
function without(all: string[], others: string[]): string[] {
  const left = [...others];
  return all.filter((line) => {
    const at = left.indexOf(line);
    if (at !== -1) left.splice(at, 1);
    return at === -1;
  });
}

/** Of `click.ts`: runs the clicks and leaves what they printed for it. */
export async function runClicks(clicks: () => Promise<void>) {
  const errors: string[] = [];
  const onError = (error: unknown) => {
    errors.push(error instanceof Error ? String(error.stack) : String(error));
  };
  addEventListener("error", (event) => {
    onError(event.error);
  });
  addEventListener("unhandledrejection", (event) => {
    onError(event.reason);
  });
  await clicks().catch(onError);
  const result = JSON.stringify({ printed: printed.join("\n"), errors });
  // As an attribute, it needs no decoding of entities.
  document.documentElement.dataset.result = encodeURIComponent(result);
}
