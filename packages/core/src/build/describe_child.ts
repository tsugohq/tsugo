import { join } from 'node:path'

import type { JsonSchema } from '@tsugo/core/plugin'

/** What the build asks this program. "compiler" is the file of the API of TypeScript in the app. */
export type Asked = { root: string; compiler: string; actions: Array<{ file: string; part?: string }> }

export type Found = { input?: JsonSchema; output?: JsonSchema; isEmpty: boolean }

/** The parts of the API of TypeScript 7 that this file uses. */
type Type = { id: number; value?: unknown; isUnionType: () => boolean; getTypes: () => Promise<Type[]>; getSymbol: () => Promise<{ name: string } | undefined> }
type Named = { name: string; flags: number }

type Checker = {
  getSymbolOfSourceFile: (file: string) => Promise<Named>
  getExportsOfModule: (module: Named) => Promise<Named[]>
  getTypeOfSymbol: (symbol: Named) => Promise<Type>
  getTypeOfPropertyOfType: (type: Type, name: string) => Promise<Type>
  getPropertiesOfType: (type: Type) => Promise<Named[]>
  getIndexInfosOfType: (type: Type) => Promise<Array<{ valueType: Type }>>
  getTypeArguments: (type: Type) => Promise<Type[]>
  isArrayType: (type: Type) => Promise<boolean>
  isTupleType: (type: Type) => Promise<boolean>
  typeToString: (type: Type) => Promise<string>
}

type Compiler = {
  API: new (options: { cwd: string }) => { createSnapshot: (options: { openProjects: string[] }) => Promise<{ getProjects: () => Array<{ checker: Checker }> }> }
  SymbolFlags: { Optional: number }
}

/** A type can have itself inside, or be the client of a database. */
const DEPTH = 6

/** The words of TypeScript for a value without parts. */
const PLAIN: Record<string, JsonSchema> = { string: { type: 'string' }, number: { type: 'number' }, boolean: { type: 'boolean' }, true: { type: 'boolean', const: true }, false: { type: 'boolean', const: false }, null: { type: 'null' }, any: {}, unknown: {} }

/** These have methods, and JSON or a form sends them as one value. */
const VALUES: Record<string, JsonSchema> = { Date: { type: 'string', format: 'date-time' }, File: { type: 'string', format: 'binary' }, Blob: { type: 'string', format: 'binary' } }

export async function describeAll({ root, compiler, actions }: Asked): Promise<Found[]> {
  const { API, SymbolFlags } = (await import(compiler)) as Compiler
  const folder = join(root, '.tsugo')
  const snapshot = await new API({ cwd: root }).createSnapshot({ openProjects: [join(folder, 'describe.json')] })
  const { checker } = snapshot.getProjects()[0]!
  const names = await checker.getExportsOfModule(await checker.getSymbolOfSourceFile(join(folder, 'describe.ts')))

  return Promise.all(actions.map(async ({ file, part }, i) => {
    const type = await checker.getTypeOfSymbol(names.find(({ name }) => name === `action${i}`)!)
    const [input, output, isEmpty] = await Promise.all(['input', 'output', 'isEmpty'].map(name => checker.getTypeOfPropertyOfType(type, name)))
    const read = (value: Type) => schemaOf(checker, SymbolFlags.Optional, value)

    return { input: (await ownSchema(root, file, part)) ?? (await read(input!)), output: await read(output!), isEmpty: (await checker.typeToString(isEmpty!)) === 'true' }
  }))
}

/** The schema of the action knows more than its type: the limits, the formats and the descriptions. https://standardschema.dev/json-schema */
async function ownSchema(root: string, file: string, part?: string): Promise<JsonSchema | undefined> {
  const module = (await import(join(root, file)).catch((cause: unknown) => {
    throw new Error(`${file} does not start: ${cause instanceof Error ? cause.message : cause}`, { cause })
  })) as Record<string, unknown> & { schemas?: Record<string, unknown> }

  const schema = (part ? module.schemas?.[part] : module.schema) as { '~standard'?: { jsonSchema?: { input: (options: { target: string }) => JsonSchema } } } | undefined

  try {
    return schema?.['~standard']?.jsonSchema?.input({ target: 'draft-2020-12' })
  } catch {
    // JSON Schema has no name for some values, for example z.date(). The type is good for them.
    return undefined
  }
}

/** Undefined for a value that JSON does not have. */
async function schemaOf(checker: Checker, optional: number, type: Type, above: number[] = []): Promise<JsonSchema | undefined> {
  const read = (part: Type) => schemaOf(checker, optional, part, [...above, type.id])
  const text = await checker.typeToString(type)

  if (text === 'never' || text === 'undefined' || text === 'void') return undefined

  if (Object.hasOwn(PLAIN, text)) return PLAIN[text]

  if (typeof type.value === 'string' || typeof type.value === 'number') return { type: typeof type.value, const: type.value }

  if (type.isUnionType()) return joined((await Promise.all((await type.getTypes()).map(read))).filter(part => part !== undefined))

  // Only a text can have a pattern as its type: `order-${string}`.
  if (text.startsWith('`')) return { type: 'string' }

  const { name = '' } = (await type.getSymbol()) ?? {}

  if (Object.hasOwn(VALUES, name)) return VALUES[name]

  if (above.includes(type.id) || above.length > DEPTH) return { type: 'object' }

  if (await checker.isArrayType(type)) return { type: 'array', items: (await read((await checker.getTypeArguments(type))[0]!)) ?? {} }

  if (await checker.isTupleType(type)) return { type: 'array', items: joined((await Promise.all((await checker.getTypeArguments(type)).map(read))).filter(part => part !== undefined)) }

  const properties: Record<string, JsonSchema> = {}
  const required: string[] = []

  const found = await Promise.all((await checker.getPropertiesOfType(type)).map(async property => ({ ...property, name: property.name, flags: property.flags, schema: await read(await checker.getTypeOfSymbol(property)) })))

  for (const { name, flags, schema } of found) {
    if (!schema) continue

    properties[name] = schema

    if (!(flags & optional)) required.push(name)
  }

  const [index] = await checker.getIndexInfosOfType(type)

  return { type: 'object', ...(Object.keys(properties).length && { properties, required }), ...(index && { additionalProperties: (await read(index.valueType)) ?? {} }) }
}

/** The alternatives of a value: 'open' | 'paid' is one list of texts, and string | null is one type. */
function joined(parts: JsonSchema[]): JsonSchema {
  const isNullable = parts.some(({ type }) => type === 'null')
  const others = parts.filter(({ type }) => type !== 'null')
  const [first = { type: 'null' }] = others
  const values = others.map(part => part.const)

  if (others.length > 1 && values.every(value => value !== undefined) && others.every(({ type }) => type === first.type)) {
    // TypeScript changes boolean into true | false.
    const one: JsonSchema = first.type === 'boolean' ? { type: 'boolean' } : { type: first.type, enum: values }

    return isNullable ? withNull(one) : one
  }

  if (others.length < 2) return isNullable && others.length ? withNull(first) : first

  return { anyOf: isNullable ? [...others, { type: 'null' }] : others }
}

function withNull(schema: JsonSchema): JsonSchema {
  if (!Object.keys(schema).length) return schema

  if (typeof schema.type !== 'string' || schema.const !== undefined) return { anyOf: [schema, { type: 'null' }] }

  return { ...schema, type: [schema.type, 'null'], ...(Array.isArray(schema.enum) && { enum: [...schema.enum, null] }) }
}

if (import.meta.main) {
  const asked = JSON.parse(process.argv[2]!) as Asked

  try {
    await Bun.write(join(asked.root, '.tsugo/described.json'), JSON.stringify(await describeAll(asked)))

    // The program of TypeScript would keep this one open.
    process.exit(0)
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  }
}
