import { invoke } from "@tauri-apps/api/core";

/** All that the interface gets to know about the key. `groq_key.rs` sends it. */
export interface SavedKey {
  last4: string;
}

export type SaveError = "malformed" | "vault";

export function savedKey(): Promise<SavedKey | null> {
  return invoke<SavedKey | null>("saved_groq_key");
}

/**
 * Takes the key from the field straight to Credential Manager. This is the only
 * code of the interface that touches the key: do not keep it, log it or put it
 * in React state.
 */
export async function saveKeyFrom(field: {
  value: string;
}): Promise<SavedKey | { error: SaveError }> {
  const saving = invoke<SavedKey>("save_groq_key", { key: field.value });
  field.value = "";
  try {
    return await saving;
  } catch (error) {
    // Anything else is not passed on: its message could quote the key.
    return { error: error === "malformed" ? "malformed" : "vault" };
  }
}
