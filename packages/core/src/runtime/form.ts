import { TsugoError } from '@tsugo/core/errors'

const isFile = (value: unknown): value is Blob => value instanceof Blob

/** JSON cannot have a file, so an object with one goes as a form. Undefined for all the others. */
export function formOf(body: unknown): FormData | undefined {
  if (typeof body !== 'object' || body === null || ![Object.prototype, null].includes(Object.getPrototypeOf(body))) return undefined

  if (!Object.values(body).flat().some(isFile)) return undefined

  const form = new FormData()

  for (const [name, value] of Object.entries(body)) {
    for (const item of [value].flat()) {
      // As in JSON, an undefined value is not there. A form has no null.
      if (item === undefined || item === null) continue

      if (isFile(item)) form.append(name, item)
      else form.append(name, textOf(name, item))
    }
  }

  return form
}

function textOf(name: string, value: unknown): string {
  if (value instanceof Date) return value.toISOString()

  if (typeof value === 'object') throw new TsugoError(`"${name}" is an object, and a request with a file goes as a form, which has only text and files. Send its values one by one, or send JSON.stringify(${name}).`)

  return String(value)
}
