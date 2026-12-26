import { invoke } from "@tauri-apps/api/core";
import type { Saved } from "./KeyStatus";

/** All that the interface gets to know about the key. `groq_key.rs` sends it. */
export interface SavedKey {
  last4: string;
}

export type SaveFailure =
  | { error: "malformed" }
  /** The vault may still have changed, so this tells what it has now. */
  | { error: "vault"; saved: Saved };

/** Only reads the vault: it does not ask Groq whether the key works. */
export async function readSaved(): Promise<Saved> {
  try {
    const key = await invoke<SavedKey | null>("saved_groq_key");
    return key
      ? { type: "saved", last4: key.last4, check: "not-checked" }
      : { type: "none" };
  } catch {
    return { type: "unreadable" };
  }
}

/**
 * Takes the key from the field straight to Credential Manager. This is the only
 * code of the interface that touches the key: do not keep it, log it or put it
 * in React state.
 */
export async function saveKeyFrom(field: {
  value: string;
}): Promise<SavedKey | SaveFailure> {
  const saving = invoke<SavedKey>("save_groq_key", { key: field.value });
  field.value = "";
  try {
    return await saving;
  } catch (error) {
    if (error === "malformed") return { error };
    // Anything else is not passed on: its message could quote the key.
    return { error: "vault", saved: await readSaved() };
  }
}
