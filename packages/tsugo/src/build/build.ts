import { type StaticResult, writeStatic } from '#tsugo/adapters/static'
import { prepare } from '#tsugo/build/prepare'

export async function build(root: string): Promise<StaticResult> {
  return writeStatic(await prepare(root))
}
