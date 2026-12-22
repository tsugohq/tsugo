import { type StaticResult, writeStatic } from '@tsugo/core/adapters/static'
import { prepare } from '@tsugo/core/build/prepare'

export async function build(root: string): Promise<StaticResult> {
  return writeStatic(await prepare(root))
}
