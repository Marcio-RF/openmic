/** What a section shows, and how it knows of each change. */
export interface Watched<State> {
  /** The same object until something changes. */
  state: () => State;
  /** Returns how to stop. */
  subscribe: (onChange: () => void) => () => void;
}

/** Of who owns the state: the sections only get what is `Watched`. */
export interface Store<State> extends Watched<State> {
  /** Puts this state in the place of the one before. */
  show: (next: State) => void;
  /** Changes only these parts. */
  change: (next: Partial<State>) => void;
}

export function createStore<State extends object>(
  initial: State,
): Store<State> {
  let state = initial;
  const listeners = new Set<() => void>();

  function show(next: State) {
    state = next;
    for (const onChange of listeners) onChange();
  }

  return {
    state: () => state,
    subscribe(onChange) {
      listeners.add(onChange);
      return () => {
        listeners.delete(onChange);
      };
    },
    show,
    change(next) {
      show({ ...state, ...next });
    },
  };
}
