import { cpSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { compressFiles } from '@tsugo/core/adapters/compress'
import { OutputFiles } from '@tsugo/core/adapters/output'
import { PUBLIC_PATH } from '@tsugo/core/build/bundle'
import { checkTypes } from '@tsugo/core/build/check'
import { embedCode, readEmbed } from '@tsugo/core/build/embed'
import { compileGo } from '@tsugo/core/build/go'
import { plainConfig, type Project } from '@tsugo/core/build/prepare'
import { robots, sitemap } from '@tsugo/core/build/sitemap'
import { AT_START } from '@tsugo/core/config/address'
import { TsugoError } from '@tsugo/core/errors'
import { areaOf } from '@tsugo/core/manifest/path'
import { isGuarded } from '@tsugo/core/runtime/hooks'
import { withPrefixes } from '@tsugo/core/runtime/layer'
import { outagePage } from '@tsugo/core/runtime/outage'

/** All the CSS in the page, because the server does not answer when a person sees it. */
async function stylesOf({ assets, files }: Project) {
  const css = files.filter(({ name }) => assets.css.includes(PUBLIC_PATH + name))
  const texts = await Promise.all(css.map(({ content }) => new Response(content).text()))

  return `<style>${texts.join('\n').replaceAll('</', '<\\/')}</style>`
}

/** Makes out/server, one executable, and out/public with the files for the browser. With "embed", they are in the executable. */
export async function writeServer(project: Project, target?: string) {
  const { root, config, manifest, routes, assets, files, entry, extras, guarded, go } = project

  const added = readEmbed(root, config.embed)

  await checkTypes(root)

  const temporary = join(root, '.tsugo/out')
  const inside = join(root, '.tsugo/embed')
  const place = config.embed ? inside : temporary
  const folder = join(place, 'public')

  for (const old of [temporary, inside]) rmSync(old, { recursive: true, force: true })

  mkdirSync(folder, { recursive: true })

  if (existsSync(join(root, 'public'))) cpSync(join(root, 'public'), folder, { recursive: true })

  const output = new OutputFiles(folder)

  // A page with a hook that can stop it is not for a search engine, and a sitemap has only one host.
  const open = routes.views.filter(({ path, hooks, view }) => !(typeof view.seo === 'object' && view.seo.index === false) && !path.includes(':') && !areaOf(path, manifest.subdomains) && !isGuarded(hooks)).flatMap(({ path, page }) => withPrefixes(path, Boolean(page), routes.views.map(view => view.path), routes.prefixes.pages))

  for (const { name, content } of files) await output.write(`${PUBLIC_PATH.slice(1)}${name}`, content)

  const url = typeof config.url === 'string' ? config.url : AT_START

  /** The files with an address that the server gets when it starts. It keeps them in memory, because a container can refuse to write. */
  const texts: Record<string, string> = {}

  for (const [name, text] of Object.entries({ ...extras, 'robots.txt': robots(url), 'sitemap.xml': sitemap(url, open) })) {
    if (!text.includes(AT_START)) await output.writeDefault(name, text)
    else if (!existsSync(join(folder, name))) texts[name] = text
  }

  compressFiles(folder)

  // They are not in public/, because the server does not send them. A proxy takes them from here.
  for (const outage of routes.outages) await Bun.write(join(temporary, 'errors', `${outage.status}.html`), await outagePage(outage, await stylesOf(project)))

  const programs = config.embed ? join(inside, 'go') : temporary

  if (go) await compileGo(root, join(programs, 'actions'), target)

  if (config.embed) await Bun.write(join(root, '.tsugo/bundle/embedded.ts'), await embedCode({ public: folder, go: programs, files: added }))

  const main = join(root, '.tsugo/bundle/main.ts')
  const input = JSON.stringify({ manifest, assets, config: plainConfig(config), go: go?.routes, texts })

  await Bun.write(main, `${config.embed ? "import { embedded } from './embedded.ts'\n\n" : ''}import { runServer } from '@tsugo/core/adapters/server'\n\nimport { modules } from ${JSON.stringify(entry)}\n\nawait runServer({ modules, ${config.embed ? 'embedded, ' : ''}...${input} }, process.argv.slice(2))\n`)

  const result = await Bun.build({
    entrypoints: [main],
    root,
    minify: { whitespace: true, syntax: true },
    sourcemap: 'inline',
    define: { 'process.env.NODE_ENV': '"production"' },

    // The server starts in half of the time, because the engine does not read all the code again.
    bytecode: true,
    format: 'esm',
    compile: { outfile: join(temporary, 'server'), autoloadDotenv: false, ...(target ? { target: `bun-${target}` as Bun.Build.CompileTarget } : {}) },
    throw: false,
  })

  if (!result.success) throw new TsugoError(`The server does not compile:\n  ${result.logs.map(({ message }) => message).join('\n  ')}`)

  rmSync(inside, { recursive: true, force: true })
  rmSync(join(root, 'out'), { recursive: true, force: true })
  renameSync(temporary, join(root, 'out'))

  return { out: 'out', routes: routes.views.length + routes.actions.length, guarded }
}
