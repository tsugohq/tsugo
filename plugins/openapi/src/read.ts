import { join } from 'node:path'

import { TsugoError } from '@tsugo/core/errors'

import type { Ref, Spec } from '@tsugo/plugins/openapi/types'

/** An OpenAPI file, and the function that finds what a { $ref } names. */
export type Api = { file: string; spec: Spec; find: <T extends object>(value: Ref<T>) => { value: T; names: string[] } }

export async function readApi(root: string, name: string): Promise<Api> {
  const spec = await readFile(root, name)

  if (!spec) throw new TsugoError(`openapi(): there is no ${name} in the folder of the app`)

  if (!/^3\.\d/.test(String(spec.openapi))) throw new TsugoError(`${name} must start with the version of OpenAPI, for example "openapi: 3.1.0"`)

  if (!(spec.info as Spec['info'] | undefined)?.title) throw new TsugoError(`${name} needs a title: "info: { title: ... }"`)

  return apiOf(name, spec as Spec)
}

export const apiOf = (file: string, spec: Spec): Api => ({ file, spec, find: value => find(file, spec, value) })

/** Undefined if there is no file. */
export async function readFile(root: string, name: string): Promise<Record<string, unknown> | undefined> {
  const file = Bun.file(join(root, name))

  if (!(await file.exists())) return undefined

  const spec = parse(name, await file.text())

  if ('swagger' in spec) throw new TsugoError(`${name} is a Swagger ${spec.swagger} file. Change it to OpenAPI 3, for example with "npx swagger2openapi".`)

  return spec
}

function parse(name: string, text: string): Record<string, unknown> {
  let value: unknown

  try {
    // JSON is also YAML.
    value = Bun.YAML.parse(text)
  } catch (error) {
    throw new TsugoError(`${name} is not valid: ${error instanceof Error ? error.message : error}`)
  }

  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TsugoError(`${name} is not an OpenAPI file`)

  return value as Record<string, unknown>
}

/** Goes from name to name. The values next to a $ref replace those of the target, as in OpenAPI 3.1. */
function find<T extends object>(file: string, spec: object, start: Ref<T>): { value: T; names: string[] } {
  const names: string[] = []
  let value: Ref<T> = start

  while ('$ref' in value && typeof value.$ref === 'string') {
    const { $ref: name, ...others } = value

    if (names.includes(name)) throw new TsugoError(`${file}: "${name}" names itself`)

    if (!name.startsWith('#/')) throw new TsugoError(`${file}: "${name}" is in another file. Join the files first, for example with "npx @redocly/cli bundle".`)

    names.push(name)

    const target = name.slice(2).split('/').reduce<unknown>((part, key) => (part as Record<string, unknown> | undefined)?.[decode(key)], spec)

    if (target === null || typeof target !== 'object') throw new TsugoError(`${file}: there is no "${name}"`)

    value = { ...target, ...others } as Ref<T>
  }

  return { value: value as T, names }
}

const decode = (key: string) => decodeURIComponent(key).replaceAll('~1', '/').replaceAll('~0', '~')
