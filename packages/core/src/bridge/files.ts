import type { GoBody } from '@tsugo/core/bridge/types'

/** The names of the parts. The other half is go/files.go. */
const CALL = 'call'
const FILE = 'file'

/** A browser sends an empty file for a field where the person chose nothing. */
const isEmpty = (file: File) => !file.name && !file.size

/** JSON cannot have a file, so the input gets its place in the list. No number or text of a person looks like this object. */
export function splitFiles(value: unknown): { input: unknown; files: File[] } {
  const files: File[] = []

  if (typeof value !== 'object' || value === null) return { input: value, files }

  const placeOf = (item: unknown) => {
    if (!(item instanceof File)) return item

    return isEmpty(item) ? null : { file: files.push(item) - 1 }
  }

  const entries = Object.entries(value).map(([name, item]) => [name, Array.isArray(item) ? item.map(placeOf).filter(place => place !== null) : placeOf(item)])

  return { input: Object.fromEntries(entries), files }
}

export async function withFiles(call: string, files: File[]): Promise<GoBody> {
  const form = new FormData()

  form.set(CALL, call)

  for (const file of files) form.append(FILE, file)

  const packed = new Response(form)

  return { type: packed.headers.get('content-type')!, bytes: new Uint8Array(await packed.arrayBuffer()) }
}
