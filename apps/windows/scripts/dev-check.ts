// Starts the dev app, prints the text of each window, checks which commands each
// window can call, and stops what it started:
//   pnpm --filter @openmic/windows dev-check [absolute folder]
//
// With a folder, it also saves there the text and a screenshot of each window.
// The texts hide the last characters of the Groq key. The screenshots show them.
//
// It reads the windows through the debugging port of WebView2. Any program on
// this PC can control them through it, so it is only open during this check.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const WINDOWS = ["diagnostics", "settings", "widget"];
/** Calls that change nothing. The other windows must be refused. */
const CALLS = [
  {
    command: "interface_language",
    windows: ["diagnostics", "settings", "widget"],
    isExpected: (answer: unknown) => answer === "pt-BR" || answer === "en",
  },
  {
    command: "read_document",
    args: { name: "never-written-by-dev-check" },
    windows: ["settings"],
    isExpected: (answer: unknown) => answer === null,
  },
  {
    command: "widget_state",
    windows: ["widget"],
    isExpected: (answer: unknown) =>
      ["idle", "fab"].includes(
        String((answer as { kind?: unknown } | null)?.kind),
      ),
  },
  {
    command: "diagnostics",
    windows: ["diagnostics"],
    isExpected: (answer: unknown) =>
      Array.isArray((answer as { gestures?: unknown } | null)?.gestures),
  },
];
const wire = (name: string) =>
  JSON.parse(
    readFileSync(
      join(import.meta.dirname, "..", "wire", `${name}.json`),
      "utf8",
    ),
  ) as Record<string, unknown>;
/** Every state of the Widget, by name, as Rust sends it. */
const WIDGET_STATES = {
  ...wire("widget-state"),
  ...Object.fromEntries(
    Object.entries(wire("notice")).map(([name, notice]) => [
      `notice-${name}`,
      { kind: "notice", notice },
    ]),
  ),
  ...Object.fromEntries(
    Object.entries(wire("problem")).map(([name, problem]) => [
      `error-${name}`,
      { kind: "error", problem },
    ]),
  ),
} as Record<string, unknown>;
const widgetSource = readFileSync(
  join(import.meta.dirname, "..", "src-tauri", "src", "widget.rs"),
  "utf8",
);
/** A number of `widget.rs`, by the name of its constant. */
const sizeOf = (name: string) => {
  const size = new RegExp(`const ${name}: f64 = ([\\d.]+);`).exec(widgetSource);
  if (!size) throw new Error(`There is no ${name} in widget.rs.`);
  return Number(size[1]);
};
/** The states with a window of another size, as `reach` in `widget.rs` has it. */
const LARGER = {
  notice: { width: sizeOf("NOTICE_WIDTH"), height: sizeOf("NOTICE_HEIGHT") },
  error: { width: sizeOf("NOTICE_WIDTH"), height: sizeOf("ERROR_HEIGHT") },
};
/** From the center of the circle to the bottom, as `ROOM` in `widget.rs` has it. */
const CIRCLE_FROM_BOTTOM = sizeOf("HEIGHT") / 2;
/** The room of the balloon ends here, from the bottom of the window. */
const BALLOON_FROM_BOTTOM = CIRCLE_FROM_BOTTOM + sizeOf("BALLOON_ABOVE_CENTER");
const DEBUGGING_PORT = 9333;
const LIMIT_MS = 15 * 60_000;
// As in `src/settings/groq-key/strings.ts`.
const SAVED_KEY = /(final|ending in) \S{4}\./g;
const appFolder = join(import.meta.dirname, "..");
const folder = process.argv[2];

function powershell(command: string): string {
  const args = ["-NoProfile", "-Command", `${command}; exit 0`];
  const { status, stdout } = spawnSync("powershell", args, {
    encoding: "utf8",
  });
  // No answer must mean "nothing found", never "it did not run".
  if (status !== 0) throw new Error("PowerShell failed.");
  return stdout.trim();
}

/** The OpenMic apps that are open, of any worktree, and who has the ports. */
const inUse = () =>
  powershell(`Get-Process openmic -ErrorAction Ignore | ForEach-Object { "OpenMic, process $($_.Id): $($_.Path)" }
    Get-NetTCPConnection -LocalPort 1420, ${String(DEBUGGING_PORT)} -State Listen -ErrorAction Ignore |
      ForEach-Object { "port $($_.LocalPort), process $($_.OwningProcess)" }`);

/** One command of the DevTools protocol. */
async function ask(url: string, method: string, params: object) {
  const socket = new WebSocket(url);
  const answer = new Promise<unknown>((resolve, reject) => {
    socket.onopen = () => {
      socket.send(JSON.stringify({ id: 1, method, params }));
    };
    socket.onmessage = ({ data }) => {
      resolve((JSON.parse(String(data)) as { result: unknown }).result);
    };
    socket.onerror = socket.onclose = () => {
      reject(new Error(`No answer to ${method}`));
    };
  });
  return answer.finally(() => {
    socket.close();
  });
}

/**
 * Lays the page out as in a window of that size, until it is stopped. The real
 * window stays hidden, in the size of a recording.
 */
async function resize(url: string, size: { width: number; height: number }) {
  const socket = new WebSocket(url);
  await new Promise<void>((resolve, reject) => {
    socket.onopen = () => {
      const params = { ...size, deviceScaleFactor: 0, mobile: false };
      const method = "Emulation.setDeviceMetricsOverride";
      socket.send(JSON.stringify({ id: 1, method, params }));
    };
    socket.onmessage = () => {
      resolve();
    };
    socket.onerror = socket.onclose = () => {
      reject(new Error("The page did not take another size."));
    };
  });
  // The size goes away with the connection.
  return () => {
    socket.close();
  };
}

/** The value of an expression in the page. Waits for a promise. */
async function evaluate(url: string, expression: string): Promise<unknown> {
  const answer = await ask(url, "Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  return (answer as { result: { value?: unknown } }).result.value;
}

async function checkCalls(label: string, url: string) {
  for (const { command, args = {}, windows, isExpected } of CALLS) {
    const { answer, error } = (await evaluate(
      url,
      `window.__TAURI_INTERNALS__.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)})
        .then((answer) => ({ answer }), (error) => ({ error: String(error) }))`,
    )) as { answer?: unknown; error?: string };
    const isAllowed = windows.includes(label);
    const isRight = isAllowed
      ? error === undefined && isExpected(answer)
      : error?.includes("not allowed");
    if (!isRight) {
      // Without the answer, which could be of the user.
      throw new Error(
        `${command} in ${label} should be ${isAllowed ? "answered" : "refused"}: ${error ?? "unexpected answer"}`,
      );
    }
    console.log(
      `[dev-check] ${command} in ${label}: ${isAllowed ? "answered" : "refused"}, as expected`,
    );
  }
}

async function readWindows() {
  const list = `http://127.0.0.1:${String(DEBUGGING_PORT)}/json/list`;
  const targets = (await (await fetch(list)).json()) as {
    webSocketDebuggerUrl: string;
  }[];
  // While a page loads, it is about:blank or has no label yet.
  const expression = `({
    label: window.__TAURI_INTERNALS__?.metadata?.currentWindow?.label,
    text: document.querySelector("main")?.innerText,
  })`;
  const pages = targets.map(async ({ webSocketDebuggerUrl: url }) => {
    const value = (await evaluate(url, expression)) as {
      label?: string;
      text?: string;
    };
    return { ...value, text: value.text?.replace(SAVED_KEY, "$1 ****."), url };
  });
  // The Widget at rest has no text.
  return (await Promise.all(pages)).filter(({ text }) => text !== undefined);
}

async function save(name: string, text: string, url: string) {
  if (!folder) return;
  const image = await ask(url, "Page.captureScreenshot", { format: "png" });
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, `${name}.txt`), `${text}\n`);
  writeFileSync(
    join(folder, `${name}.png`),
    (image as { data: string }).data,
    "base64",
  );
}

/** Presses each button and the circle as `widget.rs` does. With no Ditado, they do nothing. */
async function checkPresses(
  url: string,
  send: (event: string, payload: unknown) => Promise<unknown>,
) {
  const places = (await evaluate(
    url,
    `window.pressed = [];
    [...document.querySelectorAll("main button, main .circle")].map((button) => {
      const label = button.ariaLabel || button.className || button.innerText;
      // Once, because a button may stay from one state to the next.
      button.addEventListener("click", () => pressed.push(label), { once: true });
      const { x, y, width, height } = button.getBoundingClientRect();
      return {
        label,
        x: (x + width / 2) * devicePixelRatio,
        y: (y + height / 2) * devicePixelRatio,
      };
    })`,
  )) as { label: string; x: number; y: number }[];
  for (const { x, y } of places) {
    for (const down of [true, false])
      await send("widget-press", { down, x, y });
  }
  await sleep(100);
  const pressed = (await evaluate(url, "window.pressed")) as string[];
  const expected = places.map(({ label }) => label);
  if (pressed.join() !== expected.join())
    throw new Error(`Pressed ${expected.join()}, and got ${pressed.join()}.`);
}

/**
 * Shows each state in the page of the Widget, whose window stays hidden. The
 * settings window sends them, as Rust would.
 */
async function checkWidget(widgetUrl: string, settingsUrl: string) {
  const send = (event: string, payload: unknown) =>
    evaluate(
      settingsUrl,
      `window.__TAURI_INTERNALS__.invoke("plugin:event|emit_to", ${JSON.stringify(
        {
          target: { kind: "AnyLabel", label: "widget" },
          event,
          payload,
        },
      )})`,
    );
  // At rest at the end, as it was.
  const { idle, ...others } = WIDGET_STATES;
  for (const [name, state] of Object.entries({ ...others, idle })) {
    const { kind } = state as { kind: string };
    const restore =
      kind in LARGER
        ? await resize(widgetUrl, LARGER[kind as keyof typeof LARGER])
        : undefined;
    await send("widget-state", state);
    if (name === "recording") {
      for (const level of [0.3, 0.8, 0.6]) await send("audio-level", level);
    }
    await sleep(300);
    const text = (await evaluate(
      widgetUrl,
      `[...document.querySelectorAll("main button, main p")]
        .map((element) => element.ariaLabel || element.textContent).join(" | ")`,
    )) as string;
    console.log(`\n=== widget, ${name} ===\n${text}`);
    if ((text === "") !== (name === "idle"))
      throw new Error(`The Widget did not show the state ${name}.`);
    // Anywhere else, the FAB would jump at each Ditado.
    const fromBottom = await evaluate(
      widgetUrl,
      `(() => {
        const circle = document.querySelector("main .circle")?.getBoundingClientRect();
        return circle ? innerHeight - (circle.top + circle.bottom) / 2 : ${String(CIRCLE_FROM_BOTTOM)};
      })()`,
    );
    if (Math.abs(Number(fromBottom) - CIRCLE_FROM_BOTTOM) > 0.5)
      throw new Error(
        `In the state ${name}, the circle is ${String(fromBottom)} pixels from the bottom, and not ${String(CIRCLE_FROM_BOTTOM)}.`,
      );
    const isWhole = await evaluate(
      widgetUrl,
      `[...document.querySelectorAll("main .balloon")].every((balloon) => {
        const { top, left, right, bottom } = balloon.getBoundingClientRect();
        return top >= 0 && left >= 0 && right <= innerWidth
          && innerHeight - bottom >= ${String(BALLOON_FROM_BOTTOM)};
      })`,
    );
    if (!isWhole)
      throw new Error(`The text of ${name} does not fit in its window.`);
    await save(`widget-${name}`, text, widgetUrl);
    await checkPresses(widgetUrl, send);
    restore?.();
  }
}

async function check() {
  let before = "";
  for (let seconds = 1; seconds * 1_000 < LIMIT_MS; seconds++) {
    await sleep(1_000);
    // Nothing answers until the build is over and the app is open.
    const pages = await readWindows().catch(() => []);
    const now = JSON.stringify(pages);
    // The same text twice: it is no longer loading.
    if (
      WINDOWS.every((name) => pages.some((page) => page.label === name)) &&
      now === before
    ) {
      for (const { label = "", text = "", url } of pages) {
        console.log(`\n=== ${label} ===\n${text}`);
        await checkCalls(label, url);
        await save(label, text, url);
      }
      const urlOf = (name: string) =>
        pages.find((page) => page.label === name)?.url ?? "";
      await checkWidget(urlOf("widget"), urlOf("settings"));
      return;
    }
    before = now;
    if (seconds % 15 === 0)
      console.log(
        `[dev-check] Waiting for the windows. A first build takes minutes.`,
      );
  }
  throw new Error(
    `The windows did not show up in ${String(LIMIT_MS / 60_000)} minutes.`,
  );
}

if (process.platform !== "win32") throw new Error("This only runs on Windows.");
if (folder && !isAbsolute(folder))
  throw new Error("The folder must be an absolute path.");
const users = inUse();
if (users) throw new Error(`Not started. Already in use:\n${users}`);

const app = spawn("pnpm dev", {
  cwd: appFolder,
  shell: true,
  stdio: ["ignore", "inherit", "inherit"],
  env: {
    ...process.env,
    // Its progress bars fill a saved output.
    CARGO_TERM_PROGRESS_WHEN: "never",
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${String(DEBUGGING_PORT)}`,
  },
});
const stopped = new Promise<never>((_, reject) => {
  for (const event of ["SIGINT", "SIGBREAK", "SIGHUP", "SIGTERM"]) {
    process.on(event, () => {
      reject(new Error(`Interrupted (${event}).`));
    });
  }
  app.on("exit", () => {
    reject(new Error("The dev app ended before the check."));
  });
});
try {
  await Promise.race([check(), stopped]);
} catch (error) {
  console.error("[dev-check]", error);
  process.exitCode = 1;
}

spawnSync("taskkill", ["/PID", String(app.pid), "/T", "/F"]);
// After a Ctrl+C the parents may be gone, and with them the way to the app.
const target = join(appFolder, "src-tauri", "target", "*").replaceAll(
  "'",
  "''",
);
powershell(
  `Get-Process openmic -ErrorAction Ignore | Where-Object Path -Like '${target}' | Stop-Process -Force`,
);
for (let tries = 0; tries < 10 && inUse(); tries++) await sleep(500);
const left = inUse();
if (left) {
  console.error(`[dev-check] Still in use:\n${left}`);
  process.exitCode = 1;
} else {
  console.log(
    "[dev-check] Stopped: no OpenMic is open and the ports are free.",
  );
}
process.exit();
