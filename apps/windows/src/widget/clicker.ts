import type { WidgetPress } from "../native";

interface Button {
  click: () => void;
}

/** Clicks the button on which a press both begins and ends. */
export function createClicker(
  buttonAt: (x: number, y: number) => Button | null,
): (press: WidgetPress) => void {
  let began: Button | null = null;
  return ({ down, x, y }) => {
    const button = buttonAt(x, y);
    if (!down && button !== null && button === began) button.click();
    began = down ? button : null;
  };
}
