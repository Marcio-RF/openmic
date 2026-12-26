import { invoke } from "@tauri-apps/api/core";
import type { SavedKey, Vault } from "./key";

/** The commands of `groq_key.rs`. No command gives the key back. */
export const vault: Vault = {
  read: () => invoke<SavedKey | null>("saved_groq_key"),
  save: (key) => invoke<SavedKey>("save_groq_key", { key }),
};
