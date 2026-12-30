/**
 * Makes the release of a tag on GitHub, with the text of CHANGELOG.md: bun scripts/github_release.ts 0.28.0
 * With --dry-run, it only shows the text. release.yml uses it after npm.
 */
import { join } from 'node:path'

import { $ } from 'bun'

const args = process.argv.slice(2)
const [version] = args.filter(arg => !arg.startsWith('--'))

if (!version) {
  console.error('Use: bun scripts/github_release.ts <version> [--dry-run]')

  process.exit(1)
}

const tag = `v${version}`
const changes = await Bun.file(join(import.meta.dir, '../CHANGELOG.md')).text()

// The part below "## 0.28.0 (2026-12-30)".
const part = changes.split(/^## /m).find(part => part.split(/\s/, 1)[0] === version)
const text = part?.slice(part.indexOf('\n')).trim()

if (args.includes('--dry-run')) {
  console.log(text || `CHANGELOG.md has no ${version}, so GitHub writes the text`)

  process.exit(0)
}

// A second run of the workflow finds the release of the first one.
if ((await $`gh release view ${tag}`.nothrow().quiet()).exitCode === 0) {
  console.log(`${tag} already has a release`)

  process.exit(0)
}

await $`gh release create ${tag} --verify-tag --title ${tag} ${text ? ['--notes', text] : ['--generate-notes']} --prerelease=${version.includes('-')}`

console.log(`✓ ${tag} is on GitHub`)
