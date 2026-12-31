import { expect, test } from "vitest";
import { chooseEmulator, connect } from "../scripts/adb.ts";

const PHONE = "RX8N30ABCDE";
const devices = (...lines: string[]) =>
  ["List of devices attached", ...lines, "", ""].join("\r\n");

/** An `adb` that only takes note of its commands. */
function noted() {
  const commands: string[][] = [];
  const run = (args: string[]) => {
    commands.push(args);
    return "answer";
  };
  return { commands, run };
}

test("every command goes to the emulator by its name", () => {
  const { commands, run } = noted();
  const adb = connect("emulator-5554", run);
  expect(adb(["shell", "date"])).toBe("answer");
  expect(commands).toEqual([["-s", "emulator-5554", "shell", "date"]]);
});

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
