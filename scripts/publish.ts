/** Publishes all the packages on npm: pnpm publish:npm 0.3.0. GitHub Actions uses it too, for a tag vX.Y.Z. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { $ } from 'bun'

// Each package is after the package that it needs. "tsugo" is the last one: it is not in the @tsugo organization, so npm can refuse only it.
const NAMES = ['@tsugo/core', '@tsugo/cli', '@tsugo/docs', '@tsugo/tailwind', '@tsugo/postcss', '@tsugo/testing', '@tsugo/push-notifications', '@tsugo/turbo', '@tsugo/anway', 'tsugo']

const [version = ''] = process.argv.slice(2)
const folder = mkdtempSync(join(tmpdir(), 'tsugo-release-'))

try {
  if ((await $`npm whoami`.nothrow().quiet()).exitCode) throw new Error('npm does not know who you are. Run "npm login". In GitHub Actions, look at NPM_TOKEN.')

  const packed = await $`${process.execPath} ${join(import.meta.dir, 'pack.ts')} ${version} ${folder}`.nothrow()

  if (packed.exitCode) throw new Error('The packages were not made')

  for (const name of NAMES) await publish(name)

  console.log(`✓ tsugo ${version} is on npm`)
} catch (error) {
  console.error(`✗ ${error instanceof Error ? error.message : error}`)

  process.exitCode = 1
} finally {
  rmSync(folder, { recursive: true, force: true })
}

/** A version that is on npm is skipped, so a second run can finish a release. */
async function publish(name: string) {
  if (!(await $`npm view ${name}@${version} version`.nothrow().quiet()).exitCode) return console.log(`${name}@${version} is already on npm`)

  const file = join(folder, `${name.replace('@', '').replace('/', '-')}-${version}.tgz`)
  const tag = version.includes('-') ? 'next' : 'latest'

  // npm can prove where a package comes from only in GitHub Actions.
  const proof = process.env.GITHUB_ACTIONS ? ['--provenance'] : []

  // The terminal goes to npm, because npm can ask for the code of the second factor.
  const child = Bun.spawn(['npm', 'publish', file, '--access', 'public', '--tag', tag, ...proof], { stdio: ['inherit', 'inherit', 'inherit'] })

  if (await child.exited) throw new Error(`npm did not accept ${name}`)
}
