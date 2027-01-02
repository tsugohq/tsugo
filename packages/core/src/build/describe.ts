import { join } from 'node:path'

import { type GoShape, isNone } from '@tsugo/core/bridge/types'
import type { Asked, Found } from '@tsugo/core/build/describe_child'
import { buildGo } from '@tsugo/core/build/go'
import { actionOf, typesFile } from '@tsugo/core/build/types'
import { writeChanged } from '@tsugo/core/build/write'
import type { LoadedConfig } from '@tsugo/core/config/load'
import { TsugoError } from '@tsugo/core/errors'
import { areaOf } from '@tsugo/core/manifest/path'
import type { ActionEntry, Manifest } from '@tsugo/core/manifest/scan'
import type { ActionShape, JsonSchema } from '@tsugo/core/plugin'
import { isFor } from '@tsugo/core/runtime/headers'

const CHILD = join(import.meta.dir, 'describe_child.ts')

/** What the actions with these addresses receive and return, without those that only the app can call, and those of a plugin. TypeScript and the Go program know it, so nobody writes it two times. */
export async function describeActions(root: string, config: LoadedConfig, manifest: Manifest, addresses: string[], isDev = false): Promise<ActionShape[]> {
  const entries = manifest.actions.filter(({ path, isInternal, plugin }) => !isInternal && !plugin && addresses.some(address => isFor(address, path)))

  if (!entries.length) return []

  const go = await buildGo(root, manifest, isDev)

  await writeChanged(join(root, '.tsugo/types.d.ts'), typesFile(config, manifest, go?.routes))

  const shapes = await shapesOf(root, entries.filter(({ go }) => !go))

  return entries.map((entry): ActionShape => {
    const { method, path, params, formats } = entry
    const subdomain = areaOf(path, manifest.subdomains) || undefined
    const route = go?.routes.find(({ name }) => name === `${method} ${path}`)

    return {
      method,
      path: subdomain ? path.slice(subdomain.length + 1) || '/' : path,
      ...(subdomain && { subdomain }),
      params: Object.fromEntries(params.map(name => [name, formats[name]?.[0]])),
      ...(route ? { input: ofGo(route.input), output: ofGo(route.output), isEmpty: isNone(route.output) } : shapes.get(entry)!),
    }
  })
}

/** Another process reads the files, because this one would keep the first version of each file until "tsugo dev" stops. */
async function shapesOf(root: string, entries: ActionEntry[]): Promise<Map<ActionEntry, Found>> {
  if (!entries.length) return new Map()

  const folder = join(root, '.tsugo')
  const lines = entries.map((entry, i) => `export declare const action${i}: Described<${actionOf(entry)}>`)

  await writeChanged(join(folder, 'describe.ts'), `// tsugo writes this file. Do not change it.\nimport type { Part } from '@tsugo/core'\nimport type { Described } from '@tsugo/core/runtime/check'\n\n${lines.join('\n')}\n`)
  await writeChanged(join(folder, 'describe.json'), JSON.stringify({ extends: '../tsconfig.json', compilerOptions: { noEmit: true, strict: true, skipLibCheck: true }, files: ['describe.ts', 'types.d.ts'], include: [] }))

  const asked: Asked = { root, compiler: compilerOf(root), actions: entries.map(({ file, part }) => ({ file, part })) }
  const child = Bun.spawn([process.execPath, '--bun', CHILD, JSON.stringify(asked)], { cwd: root, stdout: 'ignore', stderr: 'pipe' })
  const [err, code] = await Promise.all([new Response(child.stderr).text(), child.exited])

  if (code) throw new TsugoError(`tsugo cannot describe the actions:\n  ${err.trim().replaceAll('\n', '\n  ')}`)

  const found = (await Bun.file(join(folder, 'described.json')).json()) as Found[]

  return new Map(entries.map((entry, i) => [entry, found[i]!]))
}

function compilerOf(root: string): string {
  try {
    return Bun.resolveSync('typescript/async', root)
  } catch {
    throw new TsugoError('To describe the actions, tsugo reads their types with TypeScript 7. Run: pnpm add -D typescript@7')
  }
}

/** The JSON Schema of a Go type. A type without fields is no schema, and nobody knows what is in a complete request. */
function ofGo(shape: GoShape): JsonSchema | undefined {
  return isNone(shape) || shape.kind === 'request' ? undefined : schemaOf(shape)
}

function schemaOf(shape: GoShape): JsonSchema {
  const { nullable, values } = shape
  const schema: JsonSchema = { ...plainSchema(shape), ...(values && { enum: values }) }

  return nullable && schema.type ? { ...schema, type: [schema.type, 'null'] } : schema
}

function plainSchema({ kind, items, fields = [] }: GoShape): JsonSchema {
  switch (kind) {
    case 'unknown':
    case 'never':
    case 'request':
      return {}

    case 'array':
      return { type: 'array', items: schemaOf(items!) }

    case 'record':
      return { type: 'object', additionalProperties: schemaOf(items!) }

    case 'object':
      return {
        type: 'object',
        properties: Object.fromEntries(fields.map(({ name, type }) => [name, schemaOf(type)])),
        required: fields.filter(({ optional }) => !optional).map(({ name }) => name),
      }

    case 'file':
      return { type: 'string', format: 'binary' }

    default:
      return { type: kind }
  }
}
