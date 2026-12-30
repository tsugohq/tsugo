import { TsugoError } from '@tsugo/core/errors'
import { isFor } from '@tsugo/core/runtime/headers'
import { closest, didYouMean } from '@tsugo/core/suggest'

import { METHODS, type OperationObject, type Parameter, type PathItem, type Spec } from '@tsugo/plugins/openapi/types'

type Plain = Record<string, unknown>

/** Puts the file of the person over what the code says. The file wins in all that it has. */
export function joinSpecs(code: Spec, name: string, file: Plain, addresses: string[]): Spec {
  const { paths = {}, ...others } = file as Partial<Spec>
  const all: Plain = { ...code.paths }

  for (const [path, item] of Object.entries(paths)) {
    const known = code.paths?.[path] as PathItem | undefined

    refuseUnknown(name, path, item, known, code, addresses)

    all[path] = known ? joinItems(known, item as PathItem) : item
  }

  return { ...join(code as Plain, others as Plain), paths: all, tags: joinTags(code.tags, others.tags) } as Spec
}

/** An address that the option covers must be in the app, so that a page never says what is not there. */
function refuseUnknown(name: string, path: string, item: object, known: PathItem | undefined, code: Spec, addresses: string[]) {
  if (!addresses.some(address => isFor(address, path))) return

  if (!known) throw new TsugoError(`${name} has ${path}, and the app has no action there${didYouMean(closest(path, Object.keys(code.paths ?? {})))}`)

  const method = METHODS.find(method => method in item && !(method in known) && method !== 'head' && method !== 'options')

  if (method) throw new TsugoError(`${name} has ${method.toUpperCase()} ${path}, and the app has only ${METHODS.filter(method => method in known).map(method => method.toUpperCase()).join(', ')} there`)
}

function joinItems(code: PathItem, file: PathItem): PathItem {
  const operations = METHODS.filter(method => code[method] && file[method]).map(method => [method, joinOperations(code[method]!, file[method]!)])

  return { ...code, ...file, ...Object.fromEntries(operations) }
}

function joinOperations(code: OperationObject, file: OperationObject): OperationObject {
  const { parameters = [], responses = {}, ...others } = file

  return {
    ...join(code as Plain, others),
    parameters: joinParameters(code.parameters as Parameter[], parameters as Parameter[]),
    responses: join(withStatus(code.responses, Object.keys(responses)), responses),
  } as OperationObject
}

/** The code says 200, and the file can say 201 for the same answer. */
function withStatus(responses: Plain = {}, statuses: string[]): Plain {
  const good = Object.keys(responses).find(isGood)
  const own = statuses.filter(isGood)

  if (good === undefined || !own.length || own.includes(good)) return responses

  return Object.fromEntries(Object.entries(responses).map(([status, response]) => [status === good ? own[0]! : status, response]))
}

const isGood = (status: string) => /^2/.test(status)

function joinParameters(code: Parameter[] = [], file: Parameter[]): Parameter[] {
  const isSame = (a: Parameter, b: Parameter) => a.name === b.name && a.in === b.in
  const others = file.filter(parameter => !code.some(known => isSame(known, parameter)))

  return [...code.map(parameter => join(parameter as Plain, (file.find(own => isSame(own, parameter)) ?? {}) as Plain) as Parameter), ...others]
}

/** The order of the file comes first. */
function joinTags(code: Spec['tags'] = [], file: Spec['tags'] = []): Spec['tags'] {
  return [...file.map(tag => ({ ...code.find(({ name }) => name === tag.name), ...tag })), ...code.filter(({ name }) => !file.some(tag => tag.name === name))]
}

/** A "$ref" of the file replaces all, because the values next to it would change its target. */
function join(code: Plain, file: Plain): Plain {
  if ('$ref' in file) return file

  return { ...code, ...Object.fromEntries(Object.entries(file).map(([key, value]) => [key, isPlain(value) && isPlain(code[key]) ? join(code[key], value) : value])) }
}

const isPlain = (value: unknown): value is Plain => value !== null && typeof value === 'object' && !Array.isArray(value)
