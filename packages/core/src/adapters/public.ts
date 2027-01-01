import { join, posix } from 'node:path'

import { findFile, safeDecode } from '@tsugo/core/adapters/files'
import type { Inside } from '@tsugo/core/runtime/embedded'

/** A file of public/ for an answer. */
export type PublicFile = {
  file: Bun.BunFile

  /** Another content has another ETag. */
  etag: string

  /** The compressed copy with this ending: ".br". */
  copy: (ending: string) => Promise<Bun.BunFile | null>

  /** Bun answers a request for one part of a file only if the file is on the disk. */
  isInside: boolean
}

export type FindPublic = (pathname: string) => Promise<PublicFile | null>

/** The files of a folder on the disk. */
export function publicOnDisk(folder: string): FindPublic {
  return async pathname => {
    const file = await findFile(folder, pathname)

    if (!file) return null

    const copy = async (ending: string) => {
      const found = Bun.file(file.name + ending)

      return (await found.exists()) ? found : null
    }

    return { file, etag: `W/"${file.size.toString(36)}-${file.lastModified.toString(36)}"`, copy, isInside: false }
  }
}

/** The files in the executable, by address. All of them have the same date, so the ETag comes from the content. */
export function publicInside(files: Record<string, Inside>): FindPublic {
  const found = new Map(Object.entries(files))

  return async pathname => {
    const name = posix.normalize(safeDecode(pathname) ?? '')
    const inside = found.get(name)

    if (!inside) return null

    const copy = async (ending: string) => {
      const other = found.get(name + ending)

      return other ? Bun.file(other.path) : null
    }

    return { file: Bun.file(inside.path), etag: `W/"${inside.hash}"`, copy, isInside: true }
  }
}

export const publicOf = (folder: string, inside?: Record<string, Inside>) => (inside ? publicInside(inside) : publicOnDisk(join(folder, 'public')))
