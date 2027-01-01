import type { Language } from '@tsugo/plugins/openapi/languages'
import type { Api } from '@tsugo/plugins/openapi/read'
import { type Code, codesOf, isJson, type Request, withOwn } from '@tsugo/plugins/openapi/requests'
import { type Sandbox, sandboxOf } from '@tsugo/plugins/openapi/sandbox'
import { clean, type Direction, exampleOf, type Field, fieldOf, start } from '@tsugo/plugins/openapi/schema'
import type { Media, Method, OperationObject, Parameter, PathItem, Ref, ResponseObject, Security, Server } from '@tsugo/plugins/openapi/types'

/** All that a page shows. It is plain data, because the page has it in its text. */
export type Operation = {
  method: string
  path: string

  /** The address of the server. */
  server: string
  isDeprecated?: boolean
  text?: string

  /** A person needs one of these. */
  auth?: Auth[]
  groups?: Group[]
  body?: Body
  responses?: Response[]

  /** Only with the option `sandbox`, and if a browser can send the request. */
  sandbox?: Sandbox
}

/** One way to sign in, with all that it needs. */
export type Auth = Array<{ name: string; how: string; text?: string }>
export type Group = { id: string; title: string; fields: Field[] }
export type Body = { isRequired?: boolean; text?: string; contents?: Content[] }
export type Content = { type: string; schema?: Field }
export type Response = { status: string; text?: string; headers?: Field[]; contents?: Content[] }

/** Examples go through the compiler of the page, which gives them colors. */
export type Examples = { requests: Code[]; responses: Array<{ status: string; example?: string; lang: string }> }

const GROUPS = [
  { place: 'path', id: 'path-parameters', title: 'Path parameters' },
  { place: 'query', id: 'query-parameters', title: 'Query parameters' },
  { place: 'header', id: 'headers', title: 'Headers' },
  { place: 'cookie', id: 'cookies', title: 'Cookies' },
] as const

export function describe(api: Api, method: Method, path: string, item: PathItem, operation: OperationObject, languages: Language[] = [], sandbox?: string): { operation: Operation; examples: Examples } {
  const { spec } = api
  const server = serverOf(operation.servers ?? item.servers ?? spec.servers)
  const parameters = parametersOf(api, item, operation)
  const body = operation.requestBody && api.find(operation.requestBody).value
  const responses = Object.entries(operation.responses ?? {}).map(([status, response]) => ({ status, response: api.find<ResponseObject>(response).value }))
  const { auth, headers, query, ways } = authOf(api, operation.security ?? spec.security ?? [])

  const good = responses.find(({ status }) => status.startsWith('2')) ?? responses.find(({ status }) => status === 'default')
  const answer = method === 'head' ? 'status' : answerOf(good?.response)

  const about: Operation = clean({
    method: method.toUpperCase(),
    path,
    server,
    isDeprecated: operation.deprecated,
    text: operation.description?.trim(),
    auth,
    groups: GROUPS.map(({ place, ...group }) => ({ ...group, fields: parameters.filter(({ in: where }) => where === place).map(parameter => parameterField(api, parameter)) })).filter(({ fields }) => fields.length),
    body: body && clean({ isRequired: body.required, text: body.description, contents: contentsOf(api, body.content, 'request') }),

    responses: responses.map(({ status, response: { description, headers = {}, content } }) => clean({
      status,
      text: description?.trim(),
      headers: Object.entries(headers).map(([name, header]) => parameterField(api, { ...api.find(header).value, name })),
      contents: contentsOf(api, content, 'response'),
    })),

    sandbox: sandbox === undefined ? undefined : sandboxOf(api, sandbox, { method: method.toUpperCase(), path, parameters, ways, body, answer }),
  })

  const [type, media] = mediaOf(body?.content)

  const request: Request = {
    method: about.method,
    url: server + addressOf(api, path, parameters, query),
    headers: [...headers, ...parameters.filter(({ in: place, required }) => place === 'header' && required).map(parameter => [parameter.name, textOf(api, parameter)] as [string, string]), ...(type ? [['Content-Type', type] as [string, string]] : [])],
    ...(type && { body: { type, value: exampleOf(api, media!, 'request') } }),
    answer,
  }

  const own = (operation['x-codeSamples'] ?? []).map(({ lang, label = lang, source }) => ({ label, lang: lang.toLowerCase(), code: source.trimEnd() }))

  return { operation: about, examples: { requests: withOwn(codesOf(request, languages), own), responses: responses.map(({ status, response }) => ({ status, ...responseExample(api, response) })) } }
}

function answerOf({ content = {} }: ResponseObject = {}): Request['answer'] {
  const types = Object.keys(content)

  if (types.some(isJson)) return 'json'

  return types.some(type => type.startsWith('text/')) ? 'text' : 'status'
}

/** The parameters of the address are for all its methods, and a method can change one. */
function parametersOf(api: Api, item: PathItem, operation: OperationObject): Parameter[] {
  const all = [...(item.parameters ?? []), ...(operation.parameters ?? [])].map((parameter: Ref<Parameter>) => api.find(parameter).value)

  return [...new Map(all.map(parameter => [`${parameter.in} ${parameter.name}`, parameter])).values()]
}

function parameterField(api: Api, { name, description, required, deprecated, schema, content }: Pick<Parameter, 'name' | 'description' | 'required' | 'deprecated' | 'schema' | 'content'>): Field {
  const field = fieldOf(api, name, schema ?? Object.values(content ?? {})[0]?.schema, start('request'))

  return clean({ ...field, isRequired: required, isDeprecated: deprecated ?? field.isDeprecated, text: description?.trim() ?? field.text })
}

function contentsOf(api: Api, content: Record<string, Media> = {}, direction: Direction): Content[] {
  return Object.entries(content).map(([type, { schema }]) => clean({ type, schema: schema === undefined ? undefined : fieldOf(api, '', schema, start(direction)) }))
}

/** JSON is the first choice, because all the languages have an example of it. */
function mediaOf(content: Record<string, Media> = {}): [type?: string, media?: Media] {
  const all = Object.entries(content)

  return all.find(([type]) => isJson(type)) ?? all[0] ?? []
}

function responseExample(api: Api, { content }: ResponseObject) {
  const [type = '', media] = mediaOf(content)
  const example = media && exampleOf(api, media, 'response')

  // A file has no text to show.
  if (example === undefined || example === '@file') return { lang: 'text' }

  return typeof example === 'string' && !isJson(type) ? { lang: type.split(/[/+]/).at(-1)!, example } : { lang: 'json', example: JSON.stringify(example, null, 2) }
}

/** The address with the default of each variable. */
export const withVariables = ({ url, variables = {} }: Server) => url.replace(/\{([^}]+)\}/g, (text, name: string) => variables[name]?.default ?? text)

function serverOf([server]: Server[] = []): string {
  const address = server ? withVariables(server).replace(/\/$/, '') : ''

  return /^https?:/.test(address) ? address : `https://example.com${address}`
}

/** The address with the examples of the author. Another parameter keeps its name: /users/{id}. */
function addressOf(api: Api, path: string, parameters: Parameter[], keys: string[]): string {
  const written = path.replace(/\{([^}]+)\}/g, (text, name: string) => {
    const parameter = parameters.find(parameter => parameter.in === 'path' && parameter.name === name)

    return parameter && isKnown(api, parameter) ? encodeURIComponent(textOf(api, parameter)) : text
  })

  const query = parameters.filter(parameter => parameter.in === 'query' && parameter.required).map(parameter => `${encodeURIComponent(parameter.name)}=${encodeURIComponent(textOf(api, parameter))}`)
  const all = [...query, ...keys]

  return all.length ? `${written}?${all.join('&')}` : written
}

function isKnown(api: Api, { example, examples, schema }: Parameter): boolean {
  const value = typeof schema === 'object' ? api.find(schema).value : {}

  return example !== undefined || Object.keys(examples ?? {}).length > 0 || value.example !== undefined || value.examples !== undefined
}

function textOf(api: Api, parameter: Parameter): string {
  const value = exampleOf(api, parameter.schema || !parameter.content ? parameter : Object.values(parameter.content)[0]!, 'request')

  return typeof value === 'string' ? value : JSON.stringify(value) ?? ''
}

/** What the page says about the ways to sign in, and what the first one puts in the example. */
export function authOf(api: Api, security: Security) {
  const schemes = api.spec.components?.securitySchemes ?? {}

  const ways = security.map(way => Object.entries(way).map(([name, scopes]) => {
    const found = Object.hasOwn(schemes, name) ? api.find(schemes[name]!).value : { type: name }

    return { ...found, key: found.name ?? name, name, scopes }
  }))

  const headers: Array<[string, string]> = []
  const query: string[] = []

  // The example is the first way of the author, which can be the one without a person.
  for (const { type, scheme = '', in: place, key } of ways[0] ?? []) {
    if (type === 'apiKey' && place === 'query') query.push(`${encodeURIComponent(key)}=YOUR_KEY`)
    else if (type === 'apiKey') headers.push(place === 'cookie' ? ['Cookie', `${key}=YOUR_KEY`] : [key, 'YOUR_KEY'])
    else if (scheme.toLowerCase() === 'basic') headers.push(['Authorization', 'Basic YOUR_USER_AND_PASSWORD'])
    else headers.push(['Authorization', 'Bearer YOUR_TOKEN'])
  }

  const auth = ways.map(way => way.map(({ name, type, scheme = '', in: place, key, scopes, description }) => {
    const need = scopes.length ? `, with ${scopes.map(scope => `\`${scope}\``).join(', ')}` : ''

    return clean({ name, how: howOf(type, scheme, place, key) + need, text: description?.trim() })
  }))

  // An empty way says that the request is also good without a person.
  return { auth, headers, query, ways: ways.map(way => way.map(({ name, key, type, scheme, in: place }) => ({ id: name, name: key, type, scheme, in: place }))) }
}

function howOf(type: string, scheme: string, place: string | undefined, key: string): string {
  if (type === 'apiKey') return `A key in the ${place === 'query' ? 'query' : place === 'cookie' ? 'cookie' : 'header'} \`${key}\``

  if (type === 'http' && scheme.toLowerCase() === 'basic') return 'A user and a password in the header `Authorization: Basic`'

  if (type === 'mutualTLS') return 'A certificate of the client'

  return `A token in the header \`Authorization: Bearer\`${type === 'oauth2' ? ', from OAuth 2' : type === 'openIdConnect' ? ', from OpenID Connect' : ''}`
}
