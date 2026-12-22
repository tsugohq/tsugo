/** Makes the npm packages with a version: bun scripts/pack.ts 0.3.0 /tmp/packages */
import { join, resolve } from 'node:path'

import { $, Glob } from 'bun'

const [version = '', folder = ''] = process.argv.slice(2)

if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version) || !folder) {
  console.error('Use: bun scripts/pack.ts <version> <folder>')

  process.exit(1)
}

const root = join(import.meta.dir, '..')
const files = [...new Glob('{packages,plugins}/*/package.json').scanSync(root)].sort().map(name => Bun.file(join(root, name)))
const before = await Promise.all(files.map(file => file.text()))

try {
  // All of them first, because each one writes the version of the others in its package.
  await Promise.all(files.map((file, i) => file.write(before[i]!.replace('"version": "0.0.0"', `"version": "${version}"`))))

  for (const { name } of files) await $`pnpm pack --pack-destination ${resolve(folder)}`.cwd(join(name!, '..'))
} finally {
  await Promise.all(files.map((file, i) => file.write(before[i]!)))
}
