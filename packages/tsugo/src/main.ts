#!/usr/bin/env bun
import { main } from '@tsugo/core/cli/main'
import { TsugoError } from '@tsugo/core/errors'

try {
  await main(process.argv.slice(2), process.cwd(), import.meta.path)
} catch (error) {
  console.error(error instanceof TsugoError ? `\n✗ ${error.message}\n` : error)

  process.exit(1)
}
