import { join } from 'node:path'

import type { Plugin } from '@tsugo/core'
import { keysOf, readLocales, typesOf } from '@tsugo/plugins/i18n/read'
import type { Source } from '@tsugo/plugins/i18n/types'
import type { BunPlugin } from 'bun'

export type I18nOptions = {
  /** The first one is the main one: its pages have no prefix, and its texts replace the ones that another language does not have. */
  languages: string[]

  /**
   * Where the language of a person comes from. The first one that has an answer wins. Without 'url', all the languages have the
   * same address. The default is ['url', 'cookie', 'session', 'browser'].
   */
  detect?: Source[]
}

const SOURCES: Source[] = ['url', 'cookie', 'session', 'browser']

/** The build puts the texts of config/locales in these files. */
const OF_SERVER = /[\\/]i18n[\\/]src[\\/]locales\.ts$/
const OF_BROWSER = /[\\/]i18n[\\/]src[\\/]browser_locales\.ts$/

const TEXTS = 'tsugo-i18n'

/** Many languages, with i18next. The texts are in config/locales/en.yml, and in one file for each other language. */
export function i18n({ languages, detect = SOURCES }: I18nOptions): Plugin {
  const wrong = languages.find((name, i) => !/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(name) || languages.indexOf(name) !== i)

  if (wrong !== undefined) throw new Error(`i18n(): "${wrong}" is not a language, or it is there two times. Write them as in these examples: 'en', 'pt-BR'`)

  if (!languages.length) throw new Error("i18n(): \"languages\" needs one or more, for example ['en', 'pt']")

  const unknown = detect.find(source => !SOURCES.includes(source))

  if (unknown !== undefined) throw new Error(`i18n(): "detect" has "${unknown}". It can have: ${SOURCES.join(', ')}`)

  const [first, ...others] = languages.map(name => `/${name}`)
  const isUrl = detect.includes('url')

  return {
    name: 'i18n',
    layer: { file: join(import.meta.dir, 'layer.ts'), options: { languages, detect }, prefixes: isUrl ? others : [], redirects: isUrl ? [first!] : [] },
    types: root => typesOf(readLocales(root, languages)[languages[0]!]!),
    bundler: [localesPlugin(languages, detect)],
  }
}

function localesPlugin(languages: string[], detect: Source[]): BunPlugin {
  const values = `export const languages = ${JSON.stringify(languages)}\nexport const detect = ${JSON.stringify(detect)}\n`

  return {
    name: 'tsugo-i18n',

    setup(builder) {
      const read = () => readLocales(builder.config.root!, languages)

      builder.onLoad({ filter: OF_SERVER }, () => ({ loader: 'js', contents: `${values}export const texts = ${JSON.stringify(read())}\n` }))

      builder.onLoad({ filter: OF_BROWSER }, () => {
        const texts = read()
        const wanted = keysOf(texts[languages[0]!]!)

        // A language without all the texts also needs the ones of the first language.
        const isComplete = (name: string) => wanted.isSubsetOf(keysOf(texts[name]!))
        const partsOf = (name: string) => (isComplete(name) ? [name] : [languages[0]!, name])

        const loaders = languages.map(name => {
          const parts = partsOf(name).map(part => `import(${JSON.stringify(`${TEXTS}:${part}`)}).then(({ default: texts }) => [${JSON.stringify(part)}, texts])`)

          return `  ${JSON.stringify(name)}: async () => Object.fromEntries(await Promise.all([${parts.join(', ')}])),`
        })

        return { loader: 'js', contents: `${values}export const loaders = {\n${loaders.join('\n')}\n}\n` }
      })

      builder.onResolve({ filter: new RegExp(`^${TEXTS}:`) }, ({ path }) => ({ path: path.slice(TEXTS.length + 1), namespace: TEXTS }))

      builder.onLoad({ filter: /.*/, namespace: TEXTS }, ({ path }) => ({ loader: 'js', contents: `export default ${JSON.stringify(read()[path])}\n` }))
    },
  }
}
