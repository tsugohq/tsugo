import { build } from '@tsugo/core/build/build'

export async function runBuild(root: string, target?: string) {
  const start = performance.now()
  const result = await build(root, target)
  const time = `(${Math.round(performance.now() - start)} ms)`

  if (result.output === 'server') {
    const { guarded, routes, out } = result

    if (guarded.length) console.log(`! A "before" or "around" hook can refuse a person on ${guarded.length === 1 ? 'this page' : 'these pages'}, so llms.txt and the search of the docs do not have ${guarded.length === 1 ? 'it' : 'them'}: ${guarded.join(', ')}`)

    return console.log(`✓ ${routes} routes in ${out}/server ${time}`)
  }

  for (const page of result.pages) console.log(`  ${page}`)

  for (const line of result.redirects) console.log(`  ${line.replace(' ', ' → ')}`)

  console.log(`\n✓ ${result.pages.length} pages in ${result.out}/ ${time}`)
}
