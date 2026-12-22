import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { TsugoError } from '@tsugo/core/errors'

/** Writes files, and refuses to write over a file of public/ or of another page. */
export class OutputFiles {
  constructor(private folder: string) {}

  page(path: string, html: string) {
    const name = path === '/' ? 'index' : decodeURIComponent(path.slice(1))

    return this.write(`${name}.html`, html)
  }

  async write(name: string, content: string | Blob) {
    if (existsSync(join(this.folder, name))) {
      throw new TsugoError(`Two things write out/${name}: look in public/ and in the list of pages`)
    }

    await Bun.write(join(this.folder, name), content)
  }

  /** public/ can replace this file. */
  async writeDefault(name: string, content: string) {
    if (!existsSync(join(this.folder, name))) await this.write(name, content)
  }
}
