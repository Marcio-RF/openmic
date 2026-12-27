import type { KeyState } from "@openmic/core";
import { describe, expect, test } from "vitest";
import type { SavedKey } from "../src/native.ts";
import {
  createGroqKey,
  type GroqKey,
  type Vault,
} from "../src/settings/groq-key/key.ts";
import { keyErrors } from "./wire.ts";

const FAKE_KEY = "not-a-real-key-made-up-for-tests-WXYZ";

/** Credential Manager, in memory. */
class FakeVault implements Vault {
  saved: SavedKey | null = null;
  unreadable = false;
  /** What the next saves are rejected with. */
  refusesWith: unknown = undefined;
  keys: string[] = [];

  read(): Promise<SavedKey | null> {
    return this.unreadable
      ? // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- `groq_key.rs` rejects with a string.
        Promise.reject(keyErrors.vault)
      : Promise.resolve(this.saved);
  }

  save(key: string): Promise<SavedKey> {
    this.keys.push(key);
    if (this.refusesWith !== undefined) {
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- `groq_key.rs` rejects with a string.
      return Promise.reject(this.refusesWith);
    }
    this.saved = { last4: key.slice(-4) };
    return Promise.resolve(this.saved);
  }
}

function answers(state: KeyState): () => Promise<KeyState> {
  return () => Promise.resolve(state);
}

async function idle(key: GroqKey): Promise<void> {
  while (key.state().busy) {
    await new Promise((resolve) => setTimeout(resolve));
  }
}

async function started(
  vault: Vault,
  validateKey = answers({ type: "valid" }),
): Promise<GroqKey> {
  const key = createGroqKey({ vault, validateKey });
  await idle(key);
  return key;
}

describe("when the app opens", () => {
  test("it is busy until the vault answers", () => {
    const key = createGroqKey({
      vault: new FakeVault(),
      validateKey: answers({ type: "valid" }),
    });

    expect(key.state()).toEqual({
      saved: { type: "loading" },
      saveError: null,
      busy: true,
    });
  });

  test("a saved key is shown without asking Groq about it", async () => {
    const vault = new FakeVault();
    vault.saved = { last4: "WXYZ" };
    let asked = 0;

    const key = await started(vault, () => {
      asked += 1;
      return Promise.resolve({ type: "valid" });
    });

    expect(key.state()).toEqual({
      saved: { type: "saved", last4: "WXYZ", check: "not-checked" },
      saveError: null,
      busy: false,
    });
    expect(asked).toBe(0);
  });

  test("an empty vault and an unreadable one are told apart", async () => {
    const unreadable = new FakeVault();
    unreadable.unreadable = true;

    expect((await started(new FakeVault())).state().saved).toEqual({
      type: "none",
    });
    expect((await started(unreadable)).state().saved).toEqual({
      type: "unreadable",
    });
  });
});

describe("saving the key", () => {
  test("the field is already empty while the key is being saved", async () => {
    const vault = new FakeVault();
    const key = await started(vault);
    const field = { value: FAKE_KEY };

    const saving = key.saveFrom(field);

    expect(field.value).toBe("");
    expect(key.state().busy).toBe(true);
    await saving;
    expect(vault.keys).toEqual([FAKE_KEY]);
  });

  test("a saved key is checked with Groq at once", async () => {
    const key = await started(new FakeVault(), answers({ type: "refused" }));
    const seen: unknown[] = [];
    key.subscribe(() => seen.push(key.state().saved));

    await key.saveFrom({ value: FAKE_KEY });

    expect(seen).toContainEqual({
      type: "saved",
      last4: "WXYZ",
      check: "checking",
    });
    expect(key.state()).toEqual({
      saved: { type: "saved", last4: "WXYZ", check: { type: "refused" } },
      saveError: null,
      busy: false,
    });
  });

  test("the key is never in the state", async () => {
    const key = await started(new FakeVault());
    const seen: string[] = [];
    key.subscribe(() => seen.push(JSON.stringify(key.state())));

    await key.saveFrom({ value: FAKE_KEY });

    expect(seen.length).toBeGreaterThan(0);
    expect(seen.join()).not.toContain(FAKE_KEY);
  });

  test("what cannot be a key is refused and leaves the field empty", async () => {
    const vault = new FakeVault();
    vault.saved = { last4: "OLDK" };
    vault.refusesWith = keyErrors.malformed;
    const key = await started(vault);
    const field = { value: "WXYZ" };

    await key.saveFrom(field);

    expect(field.value).toBe("");
    expect(key.state()).toEqual({
      saved: { type: "saved", last4: "OLDK", check: "not-checked" },
      saveError: "malformed",
      busy: false,
    });
  });

  test("a save that failed tells what the vault has now", async () => {
    const vault = new FakeVault();
    const key = await started(vault);
    vault.refusesWith = keyErrors.vault;
    vault.saved = { last4: "WXYZ" };

    await key.saveFrom({ value: FAKE_KEY });

    expect(key.state()).toEqual({
      saved: { type: "saved", last4: "WXYZ", check: "not-checked" },
      saveError: "vault",
      busy: false,
    });
  });

  test("an unknown failure does not repeat what it says", async () => {
    const vault = new FakeVault();
    vault.refusesWith = new Error(`bad argument ${FAKE_KEY}`);
    const key = await started(vault);

    await key.saveFrom({ value: FAKE_KEY });

    expect(key.state().saveError).toBe("vault");
    expect(JSON.stringify(key.state())).not.toContain(FAKE_KEY);
  });

  test("the error of a save is gone with the next save", async () => {
    const vault = new FakeVault();
    vault.refusesWith = keyErrors.malformed;
    const key = await started(vault);
    await key.saveFrom({ value: "WXYZ" });
    vault.refusesWith = undefined;

    await key.saveFrom({ value: FAKE_KEY });

    expect(key.state().saveError).toBeNull();
  });
});

describe("checking the key", () => {
  function saved(): FakeVault {
    const vault = new FakeVault();
    vault.saved = { last4: "WXYZ" };
    return vault;
  }

  test("tells what Groq answered about the saved key", async () => {
    const key = await started(
      saved(),
      answers({ type: "unverified", status: 429 }),
    );

    await key.check();

    expect(key.state()).toEqual({
      saved: {
        type: "saved",
        last4: "WXYZ",
        check: { type: "unverified", status: 429 },
      },
      saveError: null,
      busy: false,
    });
  });

  test("a key that is gone from the vault is shown as none", async () => {
    const key = await started(saved(), answers({ type: "missing" }));

    await key.check();

    expect(key.state().saved).toEqual({ type: "none" });
  });

  test("a check that did not work says nothing about the key", async () => {
    const key = await started(saved(), () =>
      Promise.reject(new Error("no window")),
    );

    await key.check();

    expect(key.state()).toEqual({
      saved: { type: "saved", last4: "WXYZ", check: "failed" },
      saveError: null,
      busy: false,
    });
  });

  test("without a saved key, Groq is not asked", async () => {
    let asked = 0;
    const key = await started(new FakeVault(), () => {
      asked += 1;
      return Promise.resolve({ type: "valid" });
    });

    await key.check();

    expect(asked).toBe(0);
    expect(key.state().saved).toEqual({ type: "none" });
  });
});

describe("one at a time", () => {
  /** Groq answers only when the test says so. */
  function slowGroq() {
    let answer: (state: KeyState) => void = () => undefined;
    let asked = 0;
    return {
      validateKey: () => {
        asked += 1;
        return new Promise<KeyState>((resolve) => {
          answer = resolve;
        });
      },
      answer: (state: KeyState) => {
        answer(state);
      },
      asked: () => asked,
    };
  }

  test("a save during a check is ignored and keeps the field", async () => {
    const vault = new FakeVault();
    vault.saved = { last4: "OLDK" };
    const groq = slowGroq();
    const key = await started(vault, groq.validateKey);
    const field = { value: FAKE_KEY };

    const checking = key.check();
    await key.saveFrom(field);

    expect(field.value).toBe(FAKE_KEY);
    expect(vault.keys).toEqual([]);
    groq.answer({ type: "valid" });
    await checking;
    expect(key.state().saved).toEqual({
      type: "saved",
      last4: "OLDK",
      check: { type: "valid" },
    });
  });

  test("a check during a save is ignored", async () => {
    const groq = slowGroq();
    const key = await started(new FakeVault(), groq.validateKey);

    const saving = key.saveFrom({ value: FAKE_KEY });
    await key.check();
    // The save has reached Groq by now.
    await new Promise((resolve) => setTimeout(resolve));
    groq.answer({ type: "valid" });
    await saving;

    expect(groq.asked()).toBe(1);
  });

  test("nothing is saved before the vault has answered", async () => {
    const vault = new FakeVault();
    const key = createGroqKey({
      vault,
      validateKey: answers({ type: "valid" }),
    });
    const field = { value: FAKE_KEY };

    await key.saveFrom(field);

    expect(field.value).toBe(FAKE_KEY);
    expect(vault.keys).toEqual([]);
    await idle(key);
    expect(key.state().saved).toEqual({ type: "none" });
  });
});
