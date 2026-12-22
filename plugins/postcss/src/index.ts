import { relative } from 'node:path'

import run, { type AcceptedPlugin } from 'postcss'
import type { Plugin } from '@tsugo/core'

/** Runs PostCSS plugins on each CSS file of the app: postcss([nesting(), mixins()]). */
export function postcss(plugins: AcceptedPlugin[]): Plugin {
  if (!plugins.length) throw new Error('postcss() needs a list of plugins, for example postcss([mixins()])')

  const processor = run(plugins)

  return {
    name: 'postcss',

    bundler: [
      {
        name: 'tsugo-postcss',

        setup(builder) {
          const root = builder.config.root ?? process.cwd()

          builder.onLoad({ filter: /\.css$/ }, async ({ path }) => {
            // The CSS of a package is ready for the browser.
            if (path.includes('/node_modules/')) return undefined

            // An error of PostCSS already has the file and the line.
            const result = await processor.process(await Bun.file(path).text(), { from: path, map: false })

            for (const warning of result.warnings()) console.warn(`${relative(root, path)}: ${warning.text}`)

            return { loader: 'css', contents: result.css }
          })
        },
      },
    ],
  }
}
