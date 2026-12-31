import { expect, test } from "vitest";
import { chooseEmulator, connect } from "../scripts/adb.ts";

const PHONE = "RX8N30ABCDE";
const devices = (...lines: string[]) =>
  ["List of devices attached", ...lines, "", ""].join("\r\n");

const HARDWARE = ["-s", "emulator-5554", "shell", "getprop", "ro.hardware"];

/** An `adb` that only takes note of its commands, with a device of this hardware. */
function noted(hardware = "ranchu\r\n") {
  const commands: string[][] = [];
  const run = (args: string[]) => {
    commands.push(args);
    return args.includes("ro.hardware") ? hardware : "answer";
  };
  return { commands, run };
}

test("every command goes to the emulator by its name", () => {
  const { commands, run } = noted();
  const adb = connect("emulator-5554", run);
  expect(adb(["shell", "date"])).toBe("answer");
  expect(commands).toEqual([
    HARDWARE,
    ["-s", "emulator-5554", "shell", "date"],
  ]);
});

test.each(["ranchu\n", "ranchu\r\n", "goldfish\n"])(
  "the hardware %j is of an emulator",
  (hardware) => {
    const { run } = noted(hardware);
    expect(connect("emulator-5554", run)(["shell", "date"])).toBe("answer");
  },
);

// adb gives the name of an emulator to whatever answers on its local port.
test.each(["qcom\n", "exynos990\n", "ranchu2\n", "\n", ""])(
  "a device with the name of an emulator and the hardware %j only gets the question",
  (hardware) => {
    const { commands, run } = noted(hardware);
    expect(() => connect("emulator-5554", run)(["install", "x.apk"])).toThrow(
      `"emulator-5554" has the name of an emulator, but its hardware is "${hardware.trim()}"`,
    );
    expect(commands).toEqual([HARDWARE]);
  },
);

test.each([
  PHONE,
  "192.168.0.7:5555",
  "",
  "my-emulator-5554",
  "emulator-phone.lan:5555",
])("the device %j is refused before any command", (serial) => {
  const { commands, run } = noted();
  expect(() => connect(serial, run)(["shell", "date"])).toThrow(
    "not an emulator",
  );
  expect(commands).toEqual([]);
});

test("with a phone and an emulator connected, it is the emulator", () => {
  const both = devices(`${PHONE}\tdevice`, "emulator-5556\tdevice");
  expect(chooseEmulator(both)).toBe("emulator-5556");
});

test("with only a phone, there is no emulator", () => {
  expect(() => chooseEmulator(devices(`${PHONE}\tdevice`))).toThrow(
    "No emulator is open",
  );
});

test("an emulator that is still starting is not taken", () => {
  expect(() => chooseEmulator(devices("emulator-5554\toffline"))).toThrow(
    "still starting",
  );
});

test("with two emulators, the user says which one", () => {
  const two = devices("emulator-5554\tdevice", "emulator-5556\tdevice");
  expect(() => chooseEmulator(two)).toThrow("emulator-5554, emulator-5556");
});
