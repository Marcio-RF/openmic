// Starts the dev app, prints the text of each window, checks which commands each
// window can call, and stops what it started:
//   pnpm --filter @openmic/windows dev-check [absolute folder]
//   pnpm --filter @openmic/windows dev-check --starts <n>
//
// With `--starts`, it only opens and stops the app that many times, and fails if
// the app ends by itself: a crash as it opens may not come every time.
//
// It also fails if the app says that a thread panicked, which may leave the app
// open, or that it could not start.
//
// With a folder, it also saves there the text and a screenshot of each window.
// The texts hide the last characters of the Groq key and any text of the user,
// such as what was dictated and the Termos: the elements of the class `dictated`.
// The screenshots show all of it.
//
// It reads the windows through the debugging port of WebView2. Any program on
// this PC can control them through it, so it is only open during this check.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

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
    // The core tells of the models file as the app opens, even without network.
    isExpected: (answer: unknown) => {
      const { gestures, modelsFile } = (answer ?? {}) as Record<
        string,
        unknown
      >;
      return Array.isArray(gestures) && Boolean(modelsFile);
    },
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
const rust = (name: string) =>
  readFileSync(
    join(import.meta.dirname, "..", "src-tauri", "src", `${name}.rs`),
    "utf8",
  );
const widgetSource = rust("widget");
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
/** The lines `Panicked` and `NotStarted` of `log_file.rs`. */
const CRASH = /OpenMic (panicked at|could not start:) /;
// As in `src/settings/groq-key/strings.ts`.
const SAVED_KEY = /(final|ending in) \S{4}\./g;
const appFolder = join(import.meta.dirname, "..");
const {
  values: { starts },
  positionals: [folder],
} = parseArgs({
  // pnpm gives the `--` that may come before the options.
  args: process.argv.slice(2).filter((arg) => arg !== "--"),
  options: { starts: { type: "string" } },
  allowPositionals: true,
});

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
    text: [...document.querySelectorAll("main .dictated")]
      .map((element) => element.innerText)
      .filter((dictated) => dictated !== "")
      // One may be a part of another.
      .sort((one, other) => other.length - one.length)
      .reduce(
        (text, dictated) => text.replaceAll(dictated, "****"),
        document.querySelector("main")?.innerText,
      ),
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
 * Asks the window of the Widget, which may be hidden, what it would do with a
 * click, without any click: it must leave the focus in the app in use.
 */
function checkWidgetWindow() {
  // Its title is in the language of Windows.
  const titles = [...rust("language").matchAll(/\bwidget: "(.+)",/g)]
    .map(([, title]) => `'OpenMic Dev: ${String(title)}'`)
    .join(", ");
  const found =
    powershell(`Add-Type -Namespace OpenMic -Name User32 -MemberDefinition '
      [DllImport("user32.dll", CharSet = CharSet.Unicode)]
      public static extern IntPtr FindWindowExW(IntPtr parent, IntPtr after, string kind, string title);
      [DllImport("user32.dll")]
      public static extern int GetWindowLongW(IntPtr window, int index);
      [DllImport("user32.dll")]
      public static extern bool IsWindowEnabled(IntPtr window);
      [DllImport("user32.dll")]
      public static extern IntPtr SendMessageTimeoutW(IntPtr window, uint message, IntPtr wparam, IntPtr lparam, uint flags, uint ms, out IntPtr answer);'
    $none = [IntPtr]::Zero
    foreach ($title in ${titles}) {
      $window = [OpenMic.User32]::FindWindowExW($none, $none, [NullString]::Value, $title)
      if ($window -eq $none) { continue }
      $webview = [OpenMic.User32]::FindWindowExW($window, $none, 'WRY_WEBVIEW', [NullString]::Value)
      $answer = $none
      # WM_MOUSEACTIVATE, for a WM_LBUTTONDOWN in the client area.
      $null = [OpenMic.User32]::SendMessageTimeoutW($window, 0x21, $window, [IntPtr]0x2010001, 0, 5000, [ref]$answer)
      @{
        answer = [int]$answer
        style = [OpenMic.User32]::GetWindowLongW($window, -20)
        hasWebview = $webview -ne $none
        isWebviewEnabled = [OpenMic.User32]::IsWindowEnabled($webview)
      } | ConvertTo-Json -Compress
    }`);
  if (!found) throw new Error("The window of the Widget was not found.");
  const { answer, style, hasWebview, isWebviewEnabled } = JSON.parse(found) as {
    answer: number;
    style: number;
    hasWebview: boolean;
    isWebviewEnabled: boolean;
  };
  const wrong = Object.entries({
    "a click activates it (no MA_NOACTIVATE)": answer !== 3,
    "it has no WS_EX_NOACTIVATE": !(style & 0x08000000),
    "it has no WS_EX_TOOLWINDOW": !(style & 0x80),
    "it has WS_EX_APPWINDOW": style & 0x40000,
    "its webview was not found": !hasWebview,
    "its webview takes the mouse": isWebviewEnabled,
  }).flatMap(([problem, isThere]) => (isThere ? [problem] : []));
  if (wrong.length > 0)
    throw new Error(`The Widget could take the focus: ${wrong.join(", ")}.`);
  console.log("\n[dev-check] The window of the Widget refuses the focus.");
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
        // A button does not wrap, so it can stick out of a balloon that fits.
        const holdsAll = [...balloon.querySelectorAll("p, button")].every((part) => {
          const inner = part.getBoundingClientRect();
          return inner.top >= top && inner.left >= left
            && inner.right <= right && inner.bottom <= bottom;
        });
        return holdsAll && top >= 0 && left >= 0 && right <= innerWidth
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

/** The pages, once every window has its text. */
async function openedWindows() {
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
      return pages;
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

async function check() {
  const pages = await openedWindows();
  for (const { label = "", text = "", url } of pages) {
    console.log(`\n=== ${label} ===\n${text}`);
    await checkCalls(label, url);
    await save(label, text, url);
  }
  const urlOf = (name: string) =>
    pages.find((page) => page.label === name)?.url ?? "";
  checkWidgetWindow();
  await checkWidget(urlOf("widget"), urlOf("settings"));
}

/** The app has to be there a little after it opened, too. */
async function checkStart() {
  await openedWindows();
  await sleep(3_000);
  const left = await readWindows();
  if (!WINDOWS.every((name) => left.some(({ label }) => label === name)))
    throw new Error("A window is gone.");
}

const interrupted = new Promise<never>((_, reject) => {
  for (const event of ["SIGINT", "SIGBREAK", "SIGHUP", "SIGTERM"]) {
    process.on(event, () => {
      reject(new Error(`Interrupted (${event}).`));
    });
  }
});

/** Starts the app, checks it, and stops it. Gives whether all was well. */
async function run(check: () => Promise<void>): Promise<boolean> {
  const users = inUse();
  if (users) throw new Error(`Not started. Already in use:\n${users}`);

  const app = spawn("pnpm dev", {
    cwd: appFolder,
    shell: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      // Its progress bars fill a saved output.
      CARGO_TERM_PROGRESS_WHEN: "never",
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${String(DEBUGGING_PORT)}`,
    },
  });
  const ended = new Promise<never>((_, reject) => {
    app.on("exit", () => {
      reject(new Error("The dev app ended before the check."));
    });
  });
  const closed = new Promise((resolve) => app.on("close", resolve));
  const crash = { seen: false };
  const crashed = new Promise<never>((_, reject) => {
    for (const [from, to] of [
      [app.stdout, process.stdout],
      [app.stderr, process.stderr],
    ] as const) {
      createInterface({ input: from }).on("line", (line) => {
        to.write(`${line}\n`);
        if (!CRASH.test(line)) return;
        crash.seen = true;
        reject(new Error("The app panicked or could not start: see its line."));
      });
    }
  });
  let isRight = true;
  try {
    await Promise.race([check(), ended, crashed, interrupted]);
  } catch (error) {
    console.error("[dev-check]", error);
    isRight = false;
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
  // For the last lines of the app.
  await Promise.race([closed, sleep(5_000)]);
  for (let tries = 0; tries < 10 && inUse(); tries++) await sleep(500);
  const left = inUse();
  if (left) {
    console.error(`[dev-check] Still in use:\n${left}`);
    return false;
  }
  console.log(
    "[dev-check] Stopped: no OpenMic is open and the ports are free.",
  );
  if (isRight && crash.seen) {
    console.error("[dev-check] The app panicked: see its line above.");
  }
  return isRight && !crash.seen;
}

if (process.platform !== "win32") throw new Error("This only runs on Windows.");
if (folder && !isAbsolute(folder))
  throw new Error("The folder must be an absolute path.");
if (starts !== undefined && (folder || !/^[1-9]\d*$/.test(starts)))
  throw new Error("--starts takes a number from 1, and no folder.");

let isRight = true;
if (starts === undefined) {
  isRight = await run(check);
} else {
  for (let start = 1; isRight && start <= Number(starts); start++) {
    isRight = await run(checkStart);
    console.log(
      `[dev-check] Start ${String(start)} of ${starts}: ${isRight ? "good" : "FAILED"}`,
    );
  }
}
process.exit(isRight ? 0 : 1);
