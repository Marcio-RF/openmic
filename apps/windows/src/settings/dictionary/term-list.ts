import type { Core, Term, TermRefusal } from "@openmic/core";

export type TermListPort = Pick<
  Core,
  "dictionary" | "addTerm" | "editTerm" | "removeTerm"
>;

/** What the form has. */
export interface Draft {
  spelling: string;
  /** One in each line, since a comma may be part of one. */
  heardForms: string;
}

export interface TermListState {
  /** While it is unreadable, nothing can be changed. */
  readonly terms: readonly Term[] | "loading" | "unreadable";
  readonly draft: Draft;
  /** The spelling that the Termo in the form has until now. Null for a new one. */
  readonly editing: string | null;
  /** Why the last change was not made. `failed` when it could not be stored. */
  readonly problem: TermRefusal | "failed" | null;
  /** While it is true, `save` and `remove` do nothing. */
  readonly busy: boolean;
}

/** The Dicionário, as the settings show it. */
export interface TermList {
  /** The same object until something changes. */
  state: () => TermListState;
  /** Returns how to stop. */
  subscribe: (onChange: () => void) => () => void;
  /**
   * For when something else changed the Dicionário. The form stays as it is.
   * Never rejects.
   */
  reload: () => Promise<void>;
  /** Changes what is in the form. */
  write: (change: Partial<Draft>) => void;
  /** Puts the Termo in the form, in the place of what was there. */
  edit: (spelling: string) => void;
  cancelEdit: () => void;
  /** Adds or changes the Termo of the form. Never rejects. */
  save: () => Promise<void>;
  /** Never rejects. */
  remove: (spelling: string) => Promise<void>;
}

const EMPTY_FORM = {
  draft: { spelling: "", heardForms: "" },
  editing: null,
  problem: null,
};

/** Reads the Dicionário at once. */
export function createTermList(core: TermListPort): TermList {
  let state: TermListState = { terms: "loading", ...EMPTY_FORM, busy: false };
  let lastRead = 0;
  const listeners = new Set<() => void>();

  function change(next: Partial<TermListState>) {
    state = { ...state, ...next };
    for (const onChange of listeners) onChange();
  }

  /** One at a time, so that a second click does not repeat the first. */
  async function alone(action: () => Promise<Partial<TermListState>>) {
    if (state.busy) return;
    change({ busy: true, problem: null });
    let next: Partial<TermListState>;
    try {
      next = await action();
    } catch {
      next = { problem: "failed" };
    }
    // A read that is still on its way may not have this change.
    if (next.terms) lastRead++;
    change({ ...next, busy: false });
  }

  async function reload() {
    const read = ++lastRead;
    const terms = await core.dictionary().catch(() => "unreadable" as const);
    if (read === lastRead) change({ terms });
  }

  void reload();

  return {
    state: () => state,
    subscribe(onChange) {
      listeners.add(onChange);
      return () => {
        listeners.delete(onChange);
      };
    },
    reload,
    write(written) {
      change({ draft: { ...state.draft, ...written } });
    },
    edit(spelling) {
      if (typeof state.terms === "string") return;
      const term = state.terms.find((each) => each.spelling === spelling);
      if (!term) return;
      const heardForms = term.heardForms.join("\n");
      change({
        draft: { spelling, heardForms },
        editing: spelling,
        problem: null,
      });
    },
    cancelEdit() {
      change(EMPTY_FORM);
    },
    save: () =>
      alone(async () => {
        const { draft, editing } = state;
        const term = {
          spelling: draft.spelling,
          heardForms: draft.heardForms.split("\n"),
        };
        const result = await (editing === null
          ? core.addTerm(term)
          : core.editTerm({ spelling: editing, term }));
        if (result.type === "stored") {
          return { terms: result.terms, ...EMPTY_FORM };
        }
        const { refusal } = result;
        if (refusal.type !== "not-found") return { problem: refusal };
        // What is in the form can still go in as a new Termo.
        const terms = await core.dictionary();
        return { terms, editing: null, problem: refusal };
      }),
    remove: (spelling) =>
      alone(async () => {
        const terms = await core.removeTerm(spelling);
        return state.editing === spelling
          ? { terms, ...EMPTY_FORM }
          : { terms };
      }),
  };
}
