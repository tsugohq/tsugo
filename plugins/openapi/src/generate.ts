import type { ActionShape, AppShape, JsonSchema } from '@tsugo/core'

import type { Method, OperationObject, Parameter, PathItem, ResponseObject, Schema, SchemaObject, Spec } from '@tsugo/plugins/openapi/types'

/** The answer of tsugo for data that is not valid. */
const INVALID: SchemaObject = {
  type: 'object',
  properties: {
    ok: { type: 'boolean', const: false },
    errors: { type: 'object', description: 'The messages for each field.', additionalProperties: { type: 'array', items: { type: 'string' } } },
  },
  required: ['ok', 'errors'],
}

/** The limits that Zod gives to each integer say nothing. */
const LIMITS = [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]

/** The OpenAPI file that the code of the actions gives. `addresses` are those of the option of openapi(). */
export function specOf(app: Pick<AppShape, 'name' | 'url'>, actions: ActionShape[], addresses: string[]): Spec {
  const paths: Record<string, PathItem> = {}
  const schemas: Record<string, Schema> = {}
  const tags = new Map<string, string>()

  for (const action of actions) {
    const { subdomain } = action
    const path = pathOf(action.path)
    const method = action.method.toLowerCase() as Method
    const tag = tagOf(action.path, addresses)
    const item = (paths[path] ??= {})

    if (tag) tags.set(tag, titleOf(tag))

    item[method] = {
      ...(tag && { tags: [tag] }),
      ...operationOf(action, schemas),
      ...(subdomain && app.url && { servers: [{ url: app.url.replace(/^(https?:\/\/)(www\.)?/, `$1${subdomain}.`) }] }),
    }
  }

  return {
    openapi: '3.1.0',
    info: { title: app.name } as Spec['info'],
    ...(app.url && { servers: [{ url: app.url }] }),
    tags: [...tags].map(([name, title]) => ({ 'name': name, 'x-displayName': title })),
    paths,
    components: { schemas },
  }
}

/** /orders/:id and /files/*path are /orders/{id} and /files/{path}. */
export const pathOf = (path: string) => path.replace(/[:*](\w+)/g, '{$1}')

function operationOf(action: ActionShape, schemas: Record<string, Schema>): OperationObject {
  const { method, path, params, input, output, isEmpty } = action
  const name = `${method}${path}`.replace(/\W+/g, '_')
  const schema = input && schemaIn(input, `${name}_input`, schemas)
  const isQuery = method === 'GET'

  const inPath = Object.entries(params).map(([name, pattern]): Parameter => ({ name, in: 'path', required: true, schema: { type: 'string', ...(pattern && { pattern }) } }))

  const good: ResponseObject = isEmpty
    ? { description: 'It worked. The answer has no body.' }
    : { description: 'It worked.', ...(output && { content: { 'application/json': { schema: schemaIn(output, `${name}_output`, schemas) } } }) }

  return {
    parameters: [...inPath, ...(isQuery && schema ? queryOf(schema) : [])],
    ...(schema && !isQuery && { requestBody: { required: true, content: { [hasFile(input) ? 'multipart/form-data' : 'application/json']: { schema } } } }),
    responses: { [isEmpty ? 204 : 200]: good, ...(schema && { 422: { description: 'The data is not valid.', content: { 'application/json': { schema: INVALID } } } }) },
  }
}

function queryOf({ properties = {}, required = [] }: SchemaObject): Parameter[] {
  return Object.entries(properties).map(([name, schema]) => ({ name, in: 'query', required: required.includes(name), schema }))
}

const hasFile = (schema: unknown) => JSON.stringify(schema).includes('"format":"binary"')

/** The first part of the address after the option: with "/api/*", the group of /api/orders/:id is "orders". */
function tagOf(path: string, addresses: string[]): string | undefined {
  const bases = addresses.map(address => address.replace(/\/?\*$/, '')).filter(base => path === base || path.startsWith(`${base}/`))
  const longest = Math.max(0, ...bases.map(base => base.length))
  const [, first = ''] = path.slice(longest).split('/')

  return /^\w/.test(first) ? first : undefined
}

const titleOf = (name: string) => name[0]!.toUpperCase() + name.slice(1).replace(/[-_.]+/g, ' ')

/** Moves the names of a schema to the components of the file, because a "$ref" starts at the top of the file. */
function schemaIn(schema: JsonSchema, name: string, schemas: Record<string, Schema>): SchemaObject {
  const { $defs = {}, ...own } = schema
  const place = (ref: string) => `#/components/schemas/${ref === '#' ? name : `${name}_${ref.split('/').at(-1)}`}`

  const read = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(read)

    if (value === null || typeof value !== 'object') return value

    const entries = Object.entries(value).filter(([key, part]) => !(LIMITS.includes(part as number) && /^(min|max)imum$/.test(key)) && !(key === 'pattern' && 'format' in value) && key !== '$schema')

    return Object.fromEntries(entries.map(([key, part]) => [key, key === '$ref' && typeof part === 'string' ? place(part) : read(part)]))
  }

  for (const [key, part] of Object.entries($defs as object)) schemas[`${name}_${key}`] = read(part) as Schema

  const result = read(own) as SchemaObject

  if (JSON.stringify(own).includes('"$ref":"#"')) schemas[name] = result

  return result
}
