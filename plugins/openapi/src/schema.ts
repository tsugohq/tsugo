import type { Api } from '@tsugo/plugins/openapi/read'
import type { Media, Schema, SchemaObject } from '@tsugo/plugins/openapi/types'

/** One line in the list of fields, with the fields inside. */
export type Field = {
  name: string
  type: string
  isRequired?: boolean
  isDeprecated?: boolean

  /** Its description, in Markdown. */
  text?: string

  /** What a value must be: "Default: 10". */
  facts?: string[]

  /** All the values that it can have. */
  values?: string[]
  fields?: Field[]

  /** The value is one of these. */
  options?: Field[]
}

/** A field that only one direction has is not in the other: an "id" that is readOnly is not in a request. */
export type Direction = 'request' | 'response'

/** A schema can be very deep, or have itself inside. The list stops there. */
const DEPTH = 4
const MOST = 100

type Place = { direction: Direction; names: string[]; depth: number; count: { left: number }; isShort?: boolean }

export const start = (direction: Direction): Place => ({ direction, names: [], depth: 0, count: { left: MOST } })

export function fieldOf(api: Api, name: string, schema: Schema | undefined, place: Place): Field {
  const { value, names } = open(api, schema)
  const isAgain = names.some(name => place.names.includes(name))
  const inside = { ...place, names: [...place.names, ...names], depth: place.depth + 1 }
  const { description, deprecated, enum: values } = value

  place.count.left--

  return clean({
    name,
    type: typeOf(api, value),
    isDeprecated: deprecated,
    text: description?.trim(),
    facts: factsOf(value),
    values: values?.map(shown),
    ...(!isAgain && place.depth < DEPTH && place.count.left > 0 && partsOf(api, value, inside)),
  })
}

/** What is inside of an object, of a list, or of a value with alternatives. */
function partsOf(api: Api, schema: SchemaObject, place: Place): Pick<Field, 'fields' | 'options'> {
  const options = optionsOf(api, schema)

  if (options.length > 1) {
    const fields = options.map((option, i) => fieldOf(api, open(api, option).value.title ?? nameOf(option) ?? `Option ${i + 1}`, option, place))

    // The type of the field already says "string | integer".
    return fields.some(field => Object.keys(field).length > 2) ? { options: fields } : {}
  }

  if (options.length) {
    const { value, names } = open(api, options[0])

    return names.some(name => place.names.includes(name)) ? {} : partsOf(api, value, { ...place, names: [...place.names, ...names] })
  }

  if (schema.items !== undefined) {
    const { fields, options, values } = fieldOf(api, 'item', schema.items, { ...place, depth: place.depth - 1 })

    return values ? { fields: [{ name: '[ ]', type: typeOf(api, open(api, schema.items).value), values }] } : { fields, options }
  }

  const { properties = {}, required = [], additionalProperties } = schema
  const hidden = place.direction === 'request' ? 'readOnly' : 'writeOnly'

  const fields = Object.entries(properties)
    .filter(([, property]) => !open(api, property).value[hidden])
    .map(([name, property]): Field => clean<Field>({ ...fieldOf(api, name, property, place), isRequired: required.includes(name) }))

  if (typeof additionalProperties === 'object' && Object.keys(additionalProperties).length) fields.push(fieldOf(api, '[name]', additionalProperties, place))

  return { fields }
}

/** Follows the names, and makes one schema from the parts of "allOf". */
function open(api: Api, schema: Schema | undefined, seen: string[] = []): { value: SchemaObject; names: string[] } {
  if (typeof schema !== 'object') return { value: {}, names: [] }

  const { value, names } = api.find<SchemaObject>(schema)

  if (!value.allOf || names.some(name => seen.includes(name))) return { value, names }

  const { allOf, ...own } = value
  const parts = [...allOf.map(part => open(api, part, [...seen, ...names])), { value: own, names: [] }]

  const joined = parts.reduce<SchemaObject>((all, { value: part }) => ({
    ...all,
    ...part,
    ...(all.properties && part.properties && { properties: { ...all.properties, ...part.properties } }),
    ...(all.required && part.required && { required: [...all.required, ...part.required] }),
  }), {})

  return { value: joined, names: [...names, ...parts.flatMap(({ names }) => names)] }
}

/** The alternatives of a value. "null" is a part of its type, and not one of them. */
function optionsOf(api: Api, { oneOf, anyOf }: SchemaObject): Schema[] {
  return (oneOf ?? anyOf ?? []).filter(option => open(api, option).value.type !== 'null')
}

/** A schema can have itself in its items, so this stops. */
function typeOf(api: Api, schema: SchemaObject, depth = 0): string {
  const { type, nullable, format, items, properties, additionalProperties, oneOf, anyOf } = schema
  const all = oneOf ?? anyOf

  if (depth > 3) return 'any'

  if (all) {
    const types = all.map(option => typeOf(api, open(api, option).value, depth + 1))

    return [...new Set(types)].join(' | ')
  }

  const names = type === undefined ? [guess(schema)] : [type].flat()

  const types = names.map(name => {
    if (name !== 'array') return name

    const item = items === undefined ? 'any' : typeOf(api, open(api, items).value, depth + 1)

    return item.includes(' ') ? `(${item})[]` : `${item}[]`
  })

  if (nullable) types.push('null')

  const text = types.join(' | ')

  return format && !properties && !additionalProperties ? `${text} (${format})` : text
}

function guess({ properties, additionalProperties, items, enum: values, const: value }: SchemaObject): string {
  if (properties || additionalProperties) return 'object'

  if (items !== undefined) return 'array'

  const [first = value] = values ?? []

  return first === undefined ? 'any' : typeof first
}

function factsOf({ const: value, default: other, minimum, maximum, minLength, maxLength, minItems, maxItems, pattern, example }: SchemaObject): string[] {
  const facts: Array<[string, unknown]> = [
    ['Always', value],
    ['Default', other],
    ['Minimum', minimum],
    ['Maximum', maximum],
    ['Shortest', minLength],
    ['Longest', maxLength],
    ['Fewest', minItems],
    ['Most', maxItems],
    ['Pattern', pattern],
    ['Example', example !== null && typeof example === 'object' ? undefined : example],
  ]

  return facts.filter(([, value]) => value !== undefined).map(([name, value]) => `${name}: ${shown(value)}`)
}

/**
 * The example of the author, or one that has a value for each field. With `isShort`, a field that is not required is there only
 * if the author gave its value, so that a server can accept the result.
 */
export function exampleOf(api: Api, { example, examples, schema }: Media, direction: Direction, isShort = false): unknown {
  if (example !== undefined) return example

  const [first] = Object.values(examples ?? {})

  if (first) return api.find(first).value.value

  return schema === undefined ? undefined : sample(api, schema, { direction, names: [], depth: 0, count: { left: MOST }, isShort })
}

function sample(api: Api, schema: Schema, place: Place): unknown {
  const { value, names } = open(api, schema)
  const { example, examples, default: other, const: fixed, enum: values, items, properties = {}, required = [], additionalProperties } = value
  const known = [example, examples?.[0], fixed, other, values?.[0]].find(value => value !== undefined)

  if (known !== undefined) return known

  const isEnd = names.some(name => place.names.includes(name)) || place.depth > DEPTH || place.count.left-- < 1
  const inside = { ...place, names: [...place.names, ...names], depth: place.depth + 1 }
  const [option] = optionsOf(api, value)

  if (option !== undefined) return isEnd ? null : sample(api, option, inside)

  const type = [value.type ?? guess(value)].flat().find(type => type !== 'null')

  if (type === 'array') {
    // An item that is the same schema again would be empty.
    const isAgain = items === undefined || open(api, items).names.some(name => inside.names.includes(name))
    const item = isEnd || isAgain ? null : sample(api, items, inside)

    return item === null ? [] : [item]
  }

  if (type !== 'object') return simplest(type, value.format)

  if (isEnd) return {}

  const hidden = place.direction === 'request' ? 'readOnly' : 'writeOnly'
  const fields = Object.entries(properties).filter(([, property]) => !open(api, property).value[hidden])

  // A map has no names, so the example invents one.
  if (!fields.length && typeof additionalProperties === 'object') return { name: sample(api, additionalProperties, inside) }

  const kept = place.isShort ? fields.filter(([name, property]) => required.includes(name) || isGiven(api, property, inside)) : fields

  return Object.fromEntries(kept.map(([name, property]) => [name, sample(api, property, inside)]))
}

/** The author gave a value for this field, or for one inside. */
function isGiven(api: Api, schema: Schema, place: Place): boolean {
  const { value, names } = open(api, schema)
  const { example, examples, default: other, const: fixed, items, properties = {} } = value

  if ([example, examples?.[0], other, fixed].some(value => value !== undefined)) return true

  if (place.depth > DEPTH || names.some(name => place.names.includes(name))) return false

  const inside = { ...place, names: [...place.names, ...names], depth: place.depth + 1 }

  return [...Object.values(properties), ...(items === undefined ? [] : [items])].some(part => isGiven(api, part, inside))
}

const FORMATS: Record<string, string> = {
  'date': '2026-01-31',
  'date-time': '2026-01-31T12:00:00Z',
  'time': '12:00:00Z',
  'email': 'ana@example.com',
  'uuid': '3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b',
  'uri': 'https://example.com',
  'url': 'https://example.com',
  'hostname': 'example.com',
  'ipv4': '192.0.2.1',
  'ipv6': '2001:db8::1',
  'binary': '@file',
}

function simplest(type: string | undefined, format = ''): unknown {
  if (type === 'integer' || type === 'number') return 1

  if (type === 'boolean') return true

  return type === 'string' ? (FORMATS[format] ?? 'string') : null
}

/** The last part of a name: "#/components/schemas/User" is "User". */
const nameOf = (schema: Schema) => (typeof schema === 'object' && '$ref' in schema ? schema.$ref.split('/').at(-1) : undefined)

const shown = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value))

/** Without the values that say nothing, because all this goes to the text of the page. */
export function clean<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, part]) => part !== undefined && part !== false && !(Array.isArray(part) && !part.length))) as T
}
