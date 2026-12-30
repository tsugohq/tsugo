import { dirname, relative } from 'node:path'

import type { Plugin } from '@tsugo/core'

import { readLibrary } from '@tsugo/plugins/tailwind/library'

/** Only a file with one of these needs Tailwind. The bundler does the others alone, and faster. */
const USES_TAILWIND = /@(tailwind|theme|apply|utility|variant|custom-variant|source|reference|plugin|config)\b|@import\s+(url\()?['"]tailwindcss/

/** The results of a build are not source, and they would keep the classes of an old version. */
const RESULTS = ['.tsugo/**/*', 'out/**/*']

/** Tailwind CSS. Import it in a CSS file of the app: @import 'tailwindcss'. */
export function tailwind(): Plugin {
  return {
    name: 'tailwind',

    bundler: [
      {
        name: 'tsugo-tailwind',

        setup(builder) {
          const root = builder.config.root ?? process.cwd()

          builder.onLoad({ filter: /\.css$/ }, async ({ path }) => {
            const source = await Bun.file(path).text()

            if (!USES_TAILWIND.test(source)) return undefined

            try {
              return { loader: 'css', contents: await makeCss(source, path, root) }
            } catch (error) {
              throw new Error(`${relative(root, path)}: ${error instanceof Error ? error.message : error}`, { cause: error })
            }
          })
        },
      },
    ],
  }
}

async function makeCss(source: string, path: string, root: string): Promise<string> {
  const { compile, Scanner } = await readLibrary()
  const compiler = await compile(source, { from: path, base: dirname(path), shouldRewriteUrls: true, onDependency: () => {} })

  return compiler.build(new Scanner({ sources: [...sourcesOf(compiler.root, root), ...compiler.sources] }).scan())
}

type Source = { base: string; pattern: string }

/** All the files of the app, or what the CSS chooses with source(). */
function sourcesOf(chosen: 'none' | Source | null, root: string) {
  if (chosen === 'none') return []

  const { base, pattern } = chosen ?? { base: root, pattern: '**/*' }

  return [{ base, pattern, negated: false }, ...RESULTS.map(pattern => ({ base: root, pattern, negated: true }))]
}
