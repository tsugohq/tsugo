import { TsugoError } from '@tsugo/core/errors'

/** The values at the top of a content file. */
export const TOP = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/

/** The text of a content file. */
export const withoutTop = (source: string) => source.replace(TOP, '').trim()

/** The values at the top, by name. */
export function readTop(file: string, source: string): Record<string, unknown> {
  const text = TOP.exec(source)?.[1]

  if (!text) return {}

  let data: unknown

  try {
    data = Bun.YAML.parse(text)
  } catch (error) {
    throw new TsugoError(`${file}: the values at the top are not valid YAML: ${error instanceof Error ? error.message : error}`)
  }

  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new TsugoError(`${file}: the values at the top must be names and values, for example "title: Install"`)
  }

  return data as Record<string, unknown>
}

/** A page that is not ready: "draft: true". A wrong word must not publish it. */
export function isDraft(file: string, source: string): boolean {
  const { draft = false } = readTop(file, source)

  if (typeof draft !== 'boolean') throw new TsugoError(`${file}: "draft" must be true or false`)

  return draft
}
