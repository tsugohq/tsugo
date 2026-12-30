import { existsSync, rmSync } from 'node:fs'
import { basename, join, relative, resolve } from 'node:path'

import type { BuildArtifact, BuildConfig, BuildOutput, BunPlugin } from 'bun'

import { refuseBrowserCode } from '@tsugo/core/build/boundary'
import { fontPlugin } from '@tsugo/core/build/fonts'
import { HOT_HYDRATE, modulesOf, repairRefresh } from '@tsugo/core/build/hot'
import { explainName, explainStart } from '@tsugo/core/build/missing'
import type { MadePages } from '@tsugo/core/build/pages'
import type { LoadedConfig } from '@tsugo/core/config/load'
import { TsugoError } from '@tsugo/core/errors'
import type { Manifest } from '@tsugo/core/manifest/scan'
import { hasUseClient, ISLAND, SERVER_ONLY } from '@tsugo/core/manifest/suffix'
import type { Plugin } from '@tsugo/core/plugin'
import type { Assets } from '@tsugo/core/runtime/assets'
import { NO_CALL } from '@tsugo/core/runtime/http'

export type Bundle = {
  /** The modules of the app, by file. */
  modules: Record<string, object>

  /** The server bundle on the disk. */
  entry: string
  assets: Assets

  /** Files for the browser: name and content. */
  files: Array<{ name: string; content: Blob }>
}

export const PUBLIC_PATH = '/_tsugo/'

/** The real code of an island. Its normal name gives only the element that the server renders. */
const ORIGINAL = '?original'

/** These stay outside the server bundle, so that there is only one copy of each. */
const EXTERNAL = ['react', 'react/*', 'react-dom', 'react-dom/*', '@tsugo/core', '@tsugo/core/*']

type Island = { name: string; file: string }

/** Makes one bundle for the server, then one script for each island that the server bundle found. */
export async function bundle(root: string, manifest: Manifest, { plugins, output }: Pick<LoadedConfig, 'plugins' | 'output'>, isDev = false, folder = isDev ? 'dev' : 'bundle', made: MadePages = new Map()): Promise<Bundle> {
  // A build and the tests can run while dev works. Each one has its folder, because the first step deletes it.
  const work = join(root, '.tsugo', folder)

  rmSync(work, { recursive: true, force: true })

  const islands = new Map<string, Island>()
  const fonts = new Map<string, Blob>()
  const { outputs: server, metafile } = await buildServer(root, work, manifest, plugins, islands, fonts, made, [...configsOf(root, plugins, output === 'static'), ...manifest.initializers, ...(manifest.errors ? [manifest.errors] : [])])

  await refuseBrowserCode({ root, entry: entryIn(work), original: ORIGINAL, metafile: metafile!, islands: [...islands.keys()], isStatic: output === 'static' })

  // The bundler finds the islands in any order, and the names of the shared files depend on it.
  const sorted = [...islands.values()].sort((a, b) => a.name.localeCompare(b.name))
  const [client, ofPlugins] = await Promise.all([buildClient(root, work, plugins, sorted, isDev), buildPluginClients(root, work, plugins, isDev)])

  const scripts = client.outputs.filter(isScript)

  const files = await Promise.all([
    ...server.filter(isPublic).map(fileOf),
    ...[...fonts].map(([name, content]) => ({ name, content })),
    ...scripts.map(async output => ({ ...fileOf(output), content: isDev ? await repairRefresh(output) : output })),
    ...ofPlugins.outputs.map(fileOf),
  ])

  const css = server.filter(output => output.path.endsWith('.css')).map(addressOf)
  const entry = server.find(output => output.kind === 'entry-point')!

  // React and the core stay outside the bundle, so a wrong name in them appears only now.
  const { modules } = await import(entry.path).catch(async error => {
    const text = await explainStart(root, String(error?.message), metafile!)

    throw text ? new TsugoError(`The app does not compile:\n  ${text}`) : error
  })

  const assets: Assets = { css, islands: client.scripts, scripts: ofPlugins.scripts }

  // Dev changes the open page itself.
  if (!isDev) assets.scripts = assets.scripts.map(({ src, attributes }) => ({ src, attributes: { ...attributes, 'data-version': versionOf(assets) } }))

  return { modules, entry: entry.path, assets, files }
}

async function buildServer(root: string, work: string, manifest: Manifest, plugins: Plugin[], islands: Map<string, Island>, fonts: Map<string, Blob>, made: MadePages, lazy: string[]) {
  const files = [
    ...new Set([
      ...manifest.views.flatMap(filesOf),
      ...[manifest.notFound, manifest.failed, manifest.refused, manifest.offline].flatMap(page => (page ? filesOf(page) : [])),
      ...manifest.outages.map(({ file }) => file),
      ...[...manifest.actions, ...manifest.ofPlugins, ...manifest.tasks, ...manifest.hooks, ...manifest.deps].map(({ file }) => file).filter(file => !file.endsWith('.go')),
      ...plugins.flatMap(filesOfPlugin),
    ]),
  ]
  const imports = files.map((file, i) => `import * as m${i} from ${JSON.stringify(resolve(root, file))}`)

  const names = [
    ...files.map((file, i) => `  ${JSON.stringify(file)}: m${i},`),

    // They run only when the server starts, and not when the build reads the modules.
    ...lazy.map(file => `  ${JSON.stringify(file)}: { load: async () => (await import(${JSON.stringify(resolve(root, file))})).default },`),
  ]

  const entry = entryIn(work)

  await Bun.write(entry, `${imports.join('\n')}\n\nexport const modules = {\n${names.join('\n')}\n}\n`)

  return run(root, {
    entrypoints: [entry],
    outdir: join(work, 'server'),
    target: 'bun',
    external: EXTERNAL,
    sourcemap: 'inline',
    metafile: true,
    plugins: [islandPlugin(root, islands, manifest.views.filter(({ isLive }) => isLive).map(({ file }) => file)), contentPlugin(root, made), fontPlugin(root, PUBLIC_PATH, fonts), ...plugins.flatMap(bundlerOf)],
  })
}

/** The files of the app for its plugins. */
function configsOf(root: string, plugins: Plugin[], isStatic: boolean): string[] {
  const files = plugins.flatMap(({ server, tasks }) => [server?.config, tasks?.config].filter(file => file !== undefined)).filter(file => existsSync(join(root, file)))

  if (isStatic && files.length) throw new TsugoError(`${files[0]} needs a server, but the output is "static"`)

  return files
}

async function buildClient(root: string, work: string, plugins: Plugin[], islands: Island[], isDev: boolean) {
  if (!islands.length) return { outputs: [], scripts: {} }

  const hydrate = isDev ? HOT_HYDRATE : '@tsugo/core/client/hydrate'
  const modules = isDev ? await modulesOf(root, islands.map(({ file }) => file)) : []

  const entries = await Promise.all([
    ...islands.map(async ({ name, file }) => {
      const entry = join(work, `${name}.ts`)

      await Bun.write(entry, `import { hydrate } from ${JSON.stringify(hydrate)}\n\nimport Component from ${JSON.stringify(file)}\n\nhydrate(${JSON.stringify(name)}, Component)\n`)

      return entry
    }),

    ...modules.map(async name => {
      const entry = join(work, `module_${Bun.hash(name).toString(36)}.ts`)

      await Bun.write(entry, `export * from ${JSON.stringify(name)}\n`)

      return entry
    }),
  ])

  const { outputs } = await run(root, {
    entrypoints: entries,
    outdir: join(work, 'client'),
    target: 'browser',
    splitting: true,
    plugins: [serverOnlyPlugin(root), ...plugins.flatMap(bundlerOf)],
    minify: !isDev && process.env.NODE_ENV === 'production',
    reactFastRefresh: isDev,
    define: {
      'process.env.NODE_ENV': JSON.stringify(isDev ? 'development' : (process.env.NODE_ENV ?? 'development')),
      'process.env': '{}',
    },
  })

  const scripts: Record<string, string> = {}

  for (const { name } of islands) {
    const output = outputs.find(({ kind, path }) => kind === 'entry-point' && basename(path).startsWith(`${name}-`))

    if (!output) throw new Error(`The bundler made no script for ${name}`)

    scripts[name] = addressOf(output)
  }

  return { outputs, scripts }
}

/** Each script is complete in itself. So a change in an island never gives it a new name, and it never runs two times. */
async function buildPluginClients(root: string, work: string, plugins: Plugin[], isDev: boolean) {
  const clients = plugins.flatMap(({ client }) => client ?? [])

  const built = await Promise.all(
    clients.map(async ({ file, attributes }) => {
      const { outputs } = await run(root, {
        entrypoints: [file],
        outdir: join(work, 'client'),
        target: 'browser',
        minify: !isDev && process.env.NODE_ENV === 'production',
      })

      return { output: outputs[0]!, script: { src: addressOf(outputs[0]!), attributes: isDev ? undefined : attributes } }
    }),
  )

  return { outputs: built.map(({ output }) => output), scripts: built.map(({ script }) => script) }
}

/** On the server, the default component of a .client.tsx or .web.tsx file, or of a file with 'use client', becomes an island. */
function islandPlugin(root: string, islands: Map<string, Island>, pages: string[]): BunPlugin {
  const transpiler = new Bun.Transpiler({ loader: 'tsx' })

  return {
    name: 'tsugo-islands',

    setup(builder) {
      builder.onResolve({ filter: /\?original$/ }, ({ path }) => ({ path }))

      builder.onLoad({ filter: /\?original$/ }, async ({ path }) => ({
        loader: 'tsx',
        contents: await Bun.file(path.slice(0, -ORIGINAL.length)).text(),
      }))

      builder.onLoad({ filter: /\.tsx$/ }, async ({ path }) => {
        const file = relative(root, path)
        const isNamed = ISLAND.test(path) || pages.includes(file)

        // In app/views, the list of pages decides: a layout is always on the server.
        if (!isNamed && (/^(\.\.|app\/views)\//.test(file) || path.includes('/node_modules/'))) return undefined

        const source = await Bun.file(path).text()

        if (!isNamed && !hasUseClient(source)) return undefined

        const { exports } = transpiler.scan(source)

        // An island can import this file with all its exports. On the server it is then a normal file.
        if (!isNamed && (exports.length !== 1 || exports[0] !== 'default')) return undefined

        const other = exports.find(name => name !== 'default')

        if (other && pages.includes(file)) {
          throw new TsugoError(`${file} is a live page, and its code goes to the browser. So it cannot export "${other}". Put the live part in a .client.tsx file, and import it in a page of the server that has "${other}".`)
        }

        if (exports.length !== 1 || exports[0] !== 'default') {
          throw new TsugoError(`${file} must export only a default component. Put the other exports in a different file.`)
        }

        // The transpiler removes the comments, so only real code can match.
        const code = transpiler.transformSync(source)
        const variable = /\bprocess\.env\b(?!\.NODE_ENV\b)(\.\w+)?/.exec(code)

        if (variable) {
          throw new TsugoError(`${file} uses ${variable[0]}, but a browser has no environment variables. Send the value as a prop.`)
        }

        if (usesEnvironment(code)) {
          throw new TsugoError(`${file} uses the environment, but a browser does not know it. Read it in "load", and send the value as a prop.`)
        }

        const name = `${basename(path).replace(ISLAND, '').replace(/\.tsx$/, '').replace(/[^\w]/g, '_')}_${Bun.hash(file).toString(36).slice(0, 6)}`

        islands.set(path, { name, file: path })

        return {
          loader: 'js',
          contents: `import { island } from '@tsugo/core/runtime/island'\nimport Component from ${JSON.stringify(path + ORIGINAL)}\n\nexport default island(${JSON.stringify(name)}, Component)\n`,
        }
      })
    },
  }
}

/** Finds env.production and tsugo.env.production, with the names of the imports of this file. */
function usesEnvironment(code: string): boolean {
  const [, all, names = ''] = /\bimport\s*(?:(\w+)\s*,?\s*)?(?:\{([^}]*)\}\s*)?from\s*["']@tsugo\/core["']/.exec(code) ?? []

  return /\benv\b/.test(names) || (all !== undefined && new RegExp(`\\b${all}\\.env\\b`).test(code))
}

/** A .server.ts or .server.tsx file stops the bundle for the browser, also when another file brings it. */
function serverOnlyPlugin(root: string): BunPlugin {
  const importers = new Map<string, string>()
  const nameOf = (path: string) => basename(path).replace(/\.[jt]sx?$/, '')

  return {
    name: 'tsugo-server-only',

    setup(builder) {
      builder.onResolve({ filter: /\.server(\.[jt]sx?)?$/ }, ({ path, importer }) => {
        importers.set(nameOf(path), relative(root, importer))

        return undefined
      })

      builder.onLoad({ filter: SERVER_ONLY }, ({ path }) => {
        if (path.includes('/node_modules/')) return undefined

        throw new TsugoError(`${importers.get(nameOf(path))} imports ${relative(root, path)}, and its code goes to the browser. A file with ".server" in its name is only for the server. Use it in a page, or remove ".server" from its name.`)
      })
    },
  }
}

function contentPlugin(root: string, made: MadePages): BunPlugin {
  return {
    name: 'tsugo-content',

    setup(builder) {
      builder.onLoad({ filter: /\.mdx?$/ }, async ({ path }) => {
        // The compiler is large, so an app without content does not load it.
        const { compileContent } = await import('@tsugo/core/content/compile')

        const file = relative(root, path)

        return { loader: 'js', contents: await compileContent(file, await Bun.file(path).text(), made.get(file)?.markdown) }
      })
    },
  }
}

async function run(root: string, config: BuildConfig): Promise<BuildOutput> {
  const result = await Bun.build({
    ...config,
    root,
    env: 'disable',
    publicPath: PUBLIC_PATH,
    naming: { entry: '[name]-[hash].[ext]', chunk: 'shared-[hash].[ext]', asset: '[name]-[hash].[ext]' },
    throw: false,
  })

  if (result.success) return result

  const lines = result.logs.map(({ message, position }) => {
    const file = position?.file.replace(ORIGINAL, '')
    // An error of a plugin has no position, and its message already names the file.
    const place = position?.line ? `${relative(root, file!)}:${position.line}:${position.column}: ` : ''

    return `  ${place}${explainName(root, message, file)}`
  })

  const help = result.logs.some(({ message }) => message.includes('@tsugo/core/call')) ? `\n\n${NO_CALL}` : ''

  throw new TsugoError(`The app does not compile:\n${lines.join('\n')}${help}`)
}

/** A page of another version of the app needs a normal load, because its scripts have other names. */
const versionOf = (assets: Assets) => Bun.hash(JSON.stringify(assets)).toString(36)

const entryIn = (work: string) => join(work, 'server.ts')

const filesOf = ({ file, layouts, isFolder }: { file: string; layouts: string[]; isFolder?: true }) => (isFolder ? layouts : [...layouts, file])

const filesOfPlugin = ({ layouts = [], components = [], server, tasks, layer }: Plugin) => [...layouts, ...[server, tasks, layer].filter(part => part !== undefined)].map(({ file }) => file).concat(components)

const bundlerOf = ({ bundler = [] }: Plugin) => bundler

const fileOf = (output: BuildArtifact) => ({ name: basename(output.path), content: output as Blob })

const addressOf = ({ path }: BuildArtifact) => PUBLIC_PATH + basename(path)

const isPublic = ({ kind }: BuildArtifact) => kind === 'asset'

/** The CSS of the islands is already in the CSS of the server bundle. */
const isScript = ({ path }: BuildArtifact) => !path.endsWith('.css')
