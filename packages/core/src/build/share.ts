import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { TsugoError } from '@tsugo/core/errors'
import type { SeoSite } from '@tsugo/core/runtime/seo'

const FILES = ['share.png', 'share.jpg']

/** The image of a link that a person shares, if public/ has it. */
export async function findShare(root: string): Promise<SeoSite['share']> {
  const name = FILES.find(name => existsSync(join(root, 'public', name)))

  if (!name) return undefined

  const info = await new Bun.Image(await Bun.file(join(root, 'public', name)).arrayBuffer()).metadata().catch(() => null)

  if (!info) throw new TsugoError(`public/${name} is not an image. The best size is 1200 × 630.`)

  return { src: `/${name}`, width: info.width, height: info.height }
}
