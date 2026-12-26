import type { KeyState } from "@openmic/core";

/** All that the interface gets to know about the key. `groq_key.rs` sends it. */
export interface SavedKey {
  last4: string;
}

/** Credential Manager, as `groq_key.rs` offers it. */
export interface Vault {
  /** Null when there is no key. */
  read(): Promise<SavedKey | null>;
  /** Rejects with `"malformed"` for what cannot be a key. */
  save(key: string): Promise<SavedKey>;
}

export interface GroqKeyPorts {
  vault: Vault;
  /** Asks Groq about the saved key. `missing` when there is none. */
  validateKey: () => Promise<KeyState>;
}

export type Saved =
  | { type: "loading" }
  | { type: "none" }
  | { type: "unreadable" }
  | { type: "saved"; last4: string; check: Check };

export type Check =
  | "not-checked"
  | "checking"
  /** The check itself did not work, so nothing is known about the key. */
  | "failed"
  | Exclude<KeyState, { type: "missing" }>;

export type SaveError = "malformed" | "vault";

export interface GroqKeyState {
  readonly saved: Saved;
  /** Of the last save. */
  readonly saveError: SaveError | null;
  /** While it is true, `saveFrom` and `check` do nothing. */
  readonly busy: boolean;
}

/** The Chave Groq of the user, as the settings show it. */
export interface GroqKey {
  /** The same object until something changes. */
  state: () => GroqKeyState;
  /** Returns how to stop. */
  subscribe: (onChange: () => void) => () => void;
  /**
   * Takes the key from the field straight to the vault, then checks it with
   * Groq. The field is empty as soon as this returns. Never rejects.
   */
  saveFrom: (field: { value: string }) => Promise<void>;
  /** Asks Groq about the saved key, if there is one. Never rejects. */
  check: () => Promise<void>;
}

/** Reads the vault at once. It does not ask Groq: only `check` and a save do. */
export function createGroqKey({ vault, validateKey }: GroqKeyPorts): GroqKey {
  let state: GroqKeyState = {
    saved: { type: "loading" },
    saveError: null,
    busy: true,
  };
  const listeners = new Set<() => void>();

  function change(next: Partial<GroqKeyState>) {
    state = { ...state, ...next };
    for (const onChange of listeners) onChange();
  }

  async function read(): Promise<Saved> {
    try {
      const key = await vault.read();
      return key
        ? { type: "saved", last4: key.last4, check: "not-checked" }
        : { type: "none" };
    } catch {
      return { type: "unreadable" };
    }
  }

  async function check(last4: string) {
    change({ saved: { type: "saved", last4, check: "checking" } });
    try {
      const answer = await validateKey();
      change({
        saved:
          answer.type === "missing"
            ? { type: "none" }
            : { type: "saved", last4, check: answer },
      });
    } catch {
      change({ saved: { type: "saved", last4, check: "failed" } });
    }
  }

  /**
   * The only code of the interface that touches the key: do not keep it, log
   * it or put it in the state.
   */
  async function save(field: { value: string }) {
    change({ saveError: null });
    const saving = vault.save(field.value);
    field.value = "";
    let key: SavedKey;
    try {
      key = await saving;
    } catch (error) {
      if (error === "malformed") {
        change({ saveError: "malformed" });
      } else {
        // Its message is not passed on: it could quote the key. The vault may
        // still have changed, so this tells what it has now.
        change({ saveError: "vault", saved: await read() });
      }
      return;
    }
    await check(key.last4);
  }

  /** One at a time, so that no answer is about an older key. */
  async function alone(action: () => Promise<void>) {
    if (state.busy) return;
    change({ busy: true });
    try {
      await action();
    } finally {
      change({ busy: false });
    }
  }

  void read().then((saved) => {
    change({ saved, busy: false });
  });

  return {
    state: () => state,
    saveFrom: (field) => alone(() => save(field)),
    check: () =>
      alone(async () => {
        if (state.saved.type === "saved") await check(state.saved.last4);
      }),
    subscribe(onChange) {
      listeners.add(onChange);
      return () => {
        listeners.delete(onChange);
      };
    },
  };
}
