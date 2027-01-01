import type { Api } from '@tsugo/plugins/openapi/read'
import { isJson, type Request } from '@tsugo/plugins/openapi/requests'
import { clean, exampleOf, type Field, fieldOf, start } from '@tsugo/plugins/openapi/schema'
import type { Media, Parameter, SecurityScheme } from '@tsugo/plugins/openapi/types'

/** What the button "Try it" needs to make the form of an operation, and to send its request. It is plain data, for an island. */
export type Sandbox = {
  /** The address of the option `sandbox`, without a "/" at the end. */
  server: string
  method: string
  path: string
  keys: Key[]

  /** The request is also good without a key. */
  isOpen?: boolean
  inputs: Input[]
  contents: BodyInput[]
  needsBody?: boolean
  answer: Request['answer']
}

/** A token, a key, or a user with a password. */
export type Key = { name: string; kind: 'bearer' | 'basic' | 'header' | 'query'; field: string }

export type Place = 'path' | 'query' | 'header'

export type Input = {
  place: Place | 'body'
  name: string
  type: string
  isRequired?: boolean
  isList?: boolean
  isFile?: boolean
  values?: string[]

  /** What the field has at the start. */
  value?: string

  /** What it shows when it is empty. */
  hint?: string
}

/** One content type of the body: a form has inputs, and the others have a text or a file. */
export type BodyInput = { type: string; text?: string; isFile?: boolean; inputs?: Input[] }

type Scheme = SecurityScheme & { id: string }

type Parts = {
  method: string
  path: string
  parameters: Parameter[]
  ways: Scheme[][]
  body?: { required?: boolean; content?: Record<string, Media> }
  answer: Request['answer']
}

const PLACES: string[] = ['path', 'query', 'header']

/** Undefined for an operation that the script of a page cannot call: it cannot write a cookie, or show a certificate. */
export function sandboxOf(api: Api, server: string, { method, path, parameters, ways, body, answer }: Parts): Sandbox | undefined {
  const isOpen = !ways.length || ways.some(way => !way.length)
  const keys = ways.filter(way => way.length).map(way => way.map(keyOf)).find((way): way is Key[] => !way.includes(undefined))
  const needsCookie = parameters.some(({ in: place, required }) => place === 'cookie' && required)

  if (method === 'TRACE' || needsCookie || (!keys && !isOpen)) return undefined

  // clean() also takes out an empty list, and the form needs all three.
  return {
    server: server.replace(/\/+$/, ''),
    method,
    path,
    keys: keys ?? [],
    isOpen,
    inputs: parameters.filter(({ in: place }) => PLACES.includes(place)).map(parameter => inputOf(api, parameter)),
    contents: Object.entries(body?.content ?? {}).map(([type, media]) => bodyOf(api, type, media)),
    needsBody: body?.required,
    answer,
  }
}

function keyOf({ id, type, scheme = '', in: place, name = id }: Scheme): Key | undefined {
  if (type === 'apiKey') return place === 'cookie' ? undefined : { name: id, kind: place === 'query' ? 'query' : 'header', field: name }

  if (type === 'mutualTLS') return undefined

  return { name: id, kind: scheme.toLowerCase() === 'basic' ? 'basic' : 'bearer', field: 'Authorization' }
}

function inputOf(api: Api, { name, in: place, required, schema, content, ...parameter }: Parameter): Input {
  const own = schema ?? Object.values(content ?? {})[0]?.schema
  const field = fieldOf(api, name, own, start('request'))
  const example = textOf(exampleOf(api, { ...parameter, schema: own }, 'request'))

  // The id of an example is not in the sandbox, so a person writes their own.
  const isReady = required && place !== 'path'

  return clean({ ...partOf(field), place: place as Place, isRequired: required, ...(isReady ? { value: example } : { hint: example }) })
}

function bodyOf(api: Api, type: string, media: Media): BodyInput {
  const example = exampleOf(api, media, 'request', true)

  if (isForm(type)) {
    const values = (example !== null && typeof example === 'object' ? example : {}) as Record<string, unknown>
    const { fields = [] } = fieldOf(api, '', media.schema, start('request'))

    return { type, inputs: fields.map(field => inputOfForm(field, values[field.name])) }
  }

  if (isJson(type)) return { type, text: example === undefined ? '' : JSON.stringify(example, null, 2) }

  const isText = type.startsWith('text/') && example !== '@file'

  return isText ? { type, text: textOf(example) } : { type, isFile: true }
}

function inputOfForm(field: Field, value: unknown): Input {
  const part = partOf(field)

  return clean({ ...part, place: 'body' as const, isRequired: field.isRequired, value: part.isFile || value === undefined ? undefined : textOf(value) })
}

const partOf = ({ name, type, values }: Field) => ({ name, type, values, isList: type.endsWith('[]'), isFile: type.includes('(binary)') })

export const isForm = (type: string) => type === 'multipart/form-data' || type === 'application/x-www-form-urlencoded'

/** A list of simple values is "a, b" in a field. */
function textOf(value: unknown): string {
  if (Array.isArray(value) && value.every(item => item === null || typeof item !== 'object')) return value.join(', ')

  return typeof value === 'string' ? value : JSON.stringify(value) ?? ''
}
