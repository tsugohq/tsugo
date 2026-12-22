import { build } from '@tsugo/core/build/build'

export async function runBuild(root: string, target?: string) {
  const start = performance.now()
  const result = await build(root, target)
  const time = `(${Math.round(performance.now() - start)} ms)`

  if (result.output === 'server') return console.log(`✓ ${result.routes} routes in ${result.out}/server ${time}`)

  for (const page of result.pages) console.log(`  ${page}`)

  for (const line of result.redirects) console.log(`  ${line.replace(' ', ' → ')}`)

  console.log(`\n✓ ${result.pages.length} pages in ${result.out}/ ${time}`)
}
