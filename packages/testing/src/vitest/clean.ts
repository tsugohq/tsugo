const KEY = Symbol.for('tsugo.testing.clean')

type Box = { [KEY]?: Set<() => void> }

const box = globalThis as Box

/** This function runs after each test. */
export function atEnd(clean: () => void) {
  box[KEY] = (box[KEY] ?? new Set()).add(clean)
}

export function cleanAll() {
  for (const clean of box[KEY] ?? []) clean()
}
