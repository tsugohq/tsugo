import { type GoRoute, type GoShape, isNone, typeText } from '@tsugo/core/bridge/types'
import type { LoadedConfig } from '@tsugo/core/config/load'
import { hooksOf, type Manifest } from '@tsugo/core/manifest/scan'
import type { ActionRoute } from '@tsugo/core/runtime/types'

/** The types of the deps, settings, areas and actions of the app, for the editor. */
export function typesFile(config: LoadedConfig, manifest: Manifest, actions: ActionRoute[], go: GoRoute[] = []): string {
  const deps = manifest.deps.map(({ name, file }) => `${name}: Started<${typeOf(file)}['default']>`)
  const settings = Object.keys(config.settings).map(name => `${JSON.stringify(name)}: string`)
  const areas = manifest.hooks.map(({ area }) => `${JSON.stringify(area)}: Provided<${listOf(hooksOf(area, manifest.hooks))}>`)

  const calls = manifest.actions.flatMap(({ path, file }) =>
    actions
      .filter(action => action.path === path)
      .map(({ method }) => {
        const route = go.find(({ name }) => name === `${method} ${path}`)
        const type = route ? goCall(route) : `Call<${typeOf(file)}, '${method}'>`

        return `${JSON.stringify(method === 'POST' ? path : `${method} ${path}`)}: ${type}`
      }),
  )

  return `// tsugo writes this file. Do not change it.
import '@tsugo/core/types'
import type { Call, Provided, Started } from '@tsugo/core'

declare global {
  namespace Tsugo {
${block('Deps', deps)}

${block('Settings', settings)}

${block('Areas', areas)}

${block('Actions', calls)}
  }
}

export {}
`
}

/** Code that compiles only if the hooks of each page and action give what its functions ask for. */
export function checkFile(manifest: Manifest, actions: ActionRoute[], go: GoRoute[] = []): string {
  const lines: string[] = []
  const add = (file: string, type: string) => lines.push(`// ${file}\nexport const check${lines.length}: ${type}\n`)

  for (const { file, hooks, content } of manifest.views) {
    if (!content) add(file, `LoadCheck<${listOf([...hooks, file])}> = null! as LoadOf<${typeOf(file)}>`)
  }

  for (const file of new Set([...manifest.views.flatMap(({ layouts }) => layouts), ...(manifest.notFound?.layouts ?? []), ...(manifest.offline?.layouts ?? [])])) {
    // The 404 page and the offline page use the first layout, and they run no hooks.
    const folder = file.replace(/^app\/views|\/_layout\.tsx$/g, '')
    const hooks = folder ? hooksOf(folder.replaceAll(/\[(\w+)\]/g, ':$1'), manifest.hooks) : []

    add(file, `LoadCheck<${listOf(hooks)}> = null! as LoadOf<${typeOf(file)}>`)
  }

  for (const { path, file, hooks, params } of manifest.actions) {
    for (const { method } of actions.filter(action => action.path === path)) {
      const route = go.find(({ name }) => name === `${method} ${path}`)

      if (route) {
        const names = params.map(name => `${name}: string`).join('; ')

        add(file, `GoCheck<${listOf(hooks)}, { ${names} }> = null! as (ctx: ${typeText(route.context)}) => unknown`)

        continue
      }

      add(file, `ActionCheck<${listOf([...hooks, file])}, ${typeOf(file)}, '${method}'> = null! as RunOf<${typeOf(file)}, '${method}'>`)
    }
  }

  for (const { file, area } of manifest.hooks) add(file, `HooksCheck<${listOf(hooksOf(area, manifest.hooks))}> = null! as HooksOf<${typeOf(file)}>`)

  return `// tsugo writes this file. Do not change it.
import type { ActionCheck, GoCheck, HooksCheck, HooksOf, LoadCheck, LoadOf, RunOf } from '@tsugo/core/runtime/check'

${lines.join('\n')}`
}

/** The browser sends the input of a Go action as JSON, and receives its output. */
function goCall({ input, output }: GoRoute): string {
  const text = (shape: GoShape) => (isNone(shape) ? 'undefined' : typeText(shape))

  return `{ input: ${text(input)}; output: ${text(output)} }`
}

function block(name: string, lines: string[]) {
  return lines.length ? `    interface ${name} {\n${lines.map(line => `      ${line}`).join('\n')}\n    }` : `    interface ${name} {}`
}

/** Paths from .tsugo/, because an app can give "@/" another meaning. */
const typeOf = (file: string) => `typeof import(${JSON.stringify(`../${file.replace(/\.tsx?$/, '')}`)})`

const listOf = (files: string[]) => `[${files.map(typeOf).join(', ')}]`
