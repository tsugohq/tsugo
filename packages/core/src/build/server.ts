import { cpSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { compressFiles } from '@tsugo/core/adapters/compress'
import { OutputFiles } from '@tsugo/core/adapters/output'
import { PUBLIC_PATH } from '@tsugo/core/build/bundle'
import { checkTypes } from '@tsugo/core/build/check'
import { compileGo } from '@tsugo/core/build/go'
import { plainConfig, type Project } from '@tsugo/core/build/prepare'
import { robots, sitemap } from '@tsugo/core/build/sitemap'
import { TsugoError } from '@tsugo/core/errors'
import { areaOf } from '@tsugo/core/manifest/path'

/** Makes out/server, one executable, and out/public with the files for the browser. */
export async function writeServer(project: Project, target?: string) {
  const { root, config, manifest, routes, assets, files, entry, extras, go } = project

  await checkTypes(root)

  const temporary = join(root, '.tsugo/out')
  const folder = join(temporary, 'public')

  rmSync(temporary, { recursive: true, force: true })
  mkdirSync(folder, { recursive: true })

  if (existsSync(join(root, 'public'))) cpSync(join(root, 'public'), folder, { recursive: true })

  const output = new OutputFiles(folder)

  // A page with a "before" hook is not for a search engine, and a sitemap has only one host.
  const open = routes.views.filter(({ path, hooks, view }) => !(typeof view.seo === 'object' && view.seo.index === false) && !path.includes(':') && !areaOf(path, manifest.subdomains) && !hooks.before.length).map(({ path }) => path)

  for (const { name, content } of files) await output.write(`${PUBLIC_PATH.slice(1)}${name}`, content)

  for (const [name, text] of Object.entries(extras)) await output.writeDefault(name, text)

  await output.writeDefault('robots.txt', robots(config.url))
  await output.writeDefault('sitemap.xml', sitemap(config.url, open))

  compressFiles(folder)

  const main = join(root, '.tsugo/bundle/main.ts')
  const input = JSON.stringify({ manifest, assets, config: plainConfig(config), go: go?.routes })

  await Bun.write(main, `import { runServer } from '@tsugo/core/adapters/server'\n\nimport { modules } from ${JSON.stringify(entry)}\n\nawait runServer({ modules, ...${input} }, process.argv.slice(2))\n`)

  const result = await Bun.build({
    entrypoints: [main],
    root,
    minify: { whitespace: true, syntax: true },
    sourcemap: 'inline',
    define: { 'process.env.NODE_ENV': '"production"' },
    compile: { outfile: join(temporary, 'server'), autoloadDotenv: false, ...(target ? { target: `bun-${target}` as Bun.Build.CompileTarget } : {}) },
    throw: false,
  })

  if (!result.success) throw new TsugoError(`The server does not compile:\n  ${result.logs.map(({ message }) => message).join('\n  ')}`)

  if (go) await compileGo(root, join(temporary, 'actions'), target)

  rmSync(join(root, 'out'), { recursive: true, force: true })
  renameSync(temporary, join(root, 'out'))

  return { out: 'out', routes: routes.views.length + routes.actions.length }
}
