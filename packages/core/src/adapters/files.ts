import { resolve, sep } from 'node:path'

/** Finds a file for an address, and never leaves the folder. */
export async function findFile(folder: string, pathname: string, endings = ['']) {
  const name = safeDecode(pathname)

  if (name === null) return null

  for (const ending of endings) {
    const path = resolve(folder, `.${name}${ending}`)
    const file = Bun.file(path)

    if (path.startsWith(folder + sep) && (await file.exists())) return file
  }

  return null
}

/** The content type of a file. Bun gives no charset for Markdown, and then a browser shows "ã" as two letters. */
export function typeOf({ type }: Bun.BunFile): string {
  return type === 'text/markdown' ? 'text/markdown;charset=utf-8' : type
}

/** Gives null for an address that is not valid. */
export function safeDecode(pathname: string): string | null {
  try {
    const name = decodeURIComponent(pathname)

    return name.includes('\0') ? null : name
  } catch {
    return null
  }
}
