import { METHODS } from '@tsugo/core/config/routes'

/** An export with one of these names is not an action. */
const OTHERS = new Set(['schema', 'schemas', 'before', 'after', 'around', 'rescue'])

/** An app of version 0.4 has these exports. The build tells what to change. */
const OLD = new Set([...METHODS, 'origin'])

/** The functions of a file with many actions: index, show, create. A file with a default export is one action, and gives nothing. */
export function partsOf(file: string, source: string): string[] {
  const names = exportsOf(file, source)

  if (names.includes('default') || names.some(name => OLD.has(name))) return []

  return names.filter(name => !OTHERS.has(name))
}

function exportsOf(file: string, source: string): string[] {
  try {
    return new Bun.Transpiler({ loader: file.endsWith('x') ? 'tsx' : 'ts' }).scan(source).exports
  } catch {
    // The code has a mistake. The build shows it with its line.
    return []
  }
}
