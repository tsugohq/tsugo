import { build } from '@tsugo/core/build/build'

export async function runBuild(root: string) {
  const start = performance.now()
  const { out, pages, redirects } = await build(root)
  const time = Math.round(performance.now() - start)

  for (const page of pages) console.log(`  ${page}`)

  for (const line of redirects) console.log(`  ${line.replace(' ', ' → ')}`)

  console.log(`\n✓ ${pages.length} pages in ${out}/ (${time} ms)`)
}
