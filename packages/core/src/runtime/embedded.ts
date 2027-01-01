import { TsugoError } from '@tsugo/core/errors'

/** A file in the executable. Bun gives its path, and the build gives the hash of its content. */
export type Inside = { path: string; hash: string }

/** All the files in the executable, by name. */
export type Embedded = {
  /** By address: "/icon.png". */
  public: Record<string, Inside>

  /** The Go program and its libraries: "actions" and "lib/libx.so". */
  go: Record<string, Inside>

  /** The ones of the list in tsugo.config.ts: "vendor/ndb". */
  files: Record<string, Inside>
}

let files: Embedded['files'] | undefined

/** The executable calls this before the code of the app runs. */
export function setEmbedded(embedded: Embedded['files']): void {
  files = embedded
}

/**
 * Reads a file that `embed` in tsugo.config.ts puts in the executable. In dev and in a test, it is the file of the project.
 * It works only on the server.
 *
 * @example
 * // tsugo.config.ts: embed: ['data/cities.json']
 * const cities = await embedded('data/cities.json').json()
 */
export function embedded(name: string): Bun.BunFile {
  if (!files) return Bun.file(name)

  if (!Object.hasOwn(files, name)) throw new TsugoError(`The executable does not have the file "${name}". Add it to tsugo.config.ts: embed: ['${name}']`)

  return Bun.file(files[name]!.path)
}
