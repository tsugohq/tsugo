import { dirname, join, resolve } from 'node:path'

import { EVENTS } from '@tsugo/core/client/hot/address'

const CLIENT = resolve(import.meta.dir, '../client/hot')

/** The "hydrate" for the scripts of the islands, in dev. */
export const HOT_HYDRATE = join(CLIENT, 'hydrate.ts')

/** The script of each page in dev. It is one bundle, and it does not change while dev runs. */
export async function buildHotClient(): Promise<string> {
  const main = join(CLIENT, 'main.ts')
  const START = 'tsugo-hot'

  const { outputs } = await Bun.build({
    entrypoints: [START],
    target: 'browser',
    format: 'iife',
    define: { 'process.env.NODE_ENV': '"development"' },

    plugins: [
      {
        name: START,

        setup(builder) {
          builder.onResolve({ filter: /^tsugo-hot$/ }, () => ({ path: START, namespace: START }))
          builder.onLoad({ filter: /./, namespace: START }, () => ({ loader: 'ts', contents: `import { startHot } from ${JSON.stringify(main)}\n\nstartHot(${JSON.stringify(EVENTS)})\n` }))
        },
      },
    ],
  })

  return outputs[0]!.text()
}

/** Bun 1.4.5 declares "export default function A()" two times: const A = ..., and then var A = A. A browser refuses that. */
export async function repairRefresh(script: Blob): Promise<Blob> {
  const text = await script.text()

  return new Blob([text.replace(/^var ([\w$]+) = \1;\n(?=\$RefreshReg\$\(\1,)/gm, '')], { type: script.type })
}

const SOURCE = /\.[cm]?[jt]sx?$/

/** React is always in its own file, because a page cannot have two copies of it. */
const REACT = ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime']

/**
 * The modules of the app and the packages that the islands use.
 * Each one gets its own file in dev, so a change runs again only the modules that use the changed one.
 */
export async function modulesOf(root: string, islands: string[]): Promise<string[]> {
  const transpiler = new Bun.Transpiler({ loader: 'tsx' })
  const found = new Set([HOT_HYDRATE, ...REACT, ...islands])
  const queue = islands.filter(file => isOfApp(root, file))

  for (const file of queue) {
    for (const { path } of transpiler.scanImports(await Bun.file(file).text())) {
      const target = resolveFrom(path, dirname(file))

      // The bundler shows the error of an import that does not exist.
      if (!target || !SOURCE.test(target)) continue

      const name = isOfApp(root, target) ? target : path

      if (found.has(name)) continue

      found.add(name)

      if (name === target) queue.push(target)
    }
  }

  return [...found].sort()
}

function isOfApp(root: string, file: string) {
  return file.startsWith(`${root}/`) && !file.includes('/node_modules/')
}

function resolveFrom(name: string, folder: string): string | undefined {
  try {
    return Bun.resolveSync(name, folder)
  } catch {
    return undefined
  }
}
