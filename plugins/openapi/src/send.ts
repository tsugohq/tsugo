import { isJson, type Request } from '@tsugo/plugins/openapi/requests'
import type { BodyInput, Input, Key, Sandbox } from '@tsugo/plugins/openapi/sandbox'

/** What a person wrote in the form. */
export type Filled = {
  /** By idOf() of each input. */
  values: Record<string, string>
  files: Record<string, File[]>
  content?: BodyInput

  /** The body, when it is not a form. */
  text: string

  /** By the name of each key. */
  keys: Record<string, string>
}

export type Answer = {
  status: number
  ms: number
  headers: Array<[name: string, value: string]>
  text?: string

  /** An answer that is not text, for example a PDF. */
  file?: { blob: Blob; name: string }
}

const LIMIT = 60_000

/** The name of the input for a body that is a file. */
export const BODY = 'body'

export const idOf = ({ place, name }: Pick<Input, 'place' | 'name'>) => `${place} ${name}`

const listOf = (text: string) => text.split(',').map(item => item.trim()).filter(Boolean)

/** The values of one input. An empty one is not in the request. */
function valuesOf(input: Input, { values }: Filled): string[] {
  const text = values[idOf(input)] ?? ''

  if (!text) return []

  // A list of objects stays JSON.
  return input.isList && !text.trim().startsWith('[') ? listOf(text) : [text]
}

/** A header has only bytes, so "ç" in a password needs UTF-8 first. */
const base64 = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text)))

function keyValue({ kind }: Key, value: string): string {
  if (kind === 'basic') return `Basic ${base64(value)}`

  // Many people copy the token with its first word.
  return kind === 'bearer' ? `Bearer ${value.replace(/^bearer\s+/i, '')}` : value
}

const SAMPLES = { bearer: 'Bearer YOUR_TOKEN', basic: 'Basic YOUR_USER_AND_PASSWORD', header: 'YOUR_KEY', query: 'YOUR_KEY' }

function addressOf({ server, path, inputs, keys }: Sandbox, filled: Filled, secretOf: (key: Key) => string | undefined): string {
  const written = path.replace(/\{([^}]+)\}/g, (text, name: string) => encodeURIComponent(filled.values[idOf({ place: 'path', name })] ?? '') || text)
  const query = new URLSearchParams()

  for (const input of inputs.filter(({ place }) => place === 'query')) for (const value of valuesOf(input, filled)) query.append(input.name, value)

  for (const key of keys.filter(({ kind }) => kind === 'query')) {
    const secret = secretOf(key)

    if (secret) query.append(key.field, secret)
  }

  return server + written + (query.size ? `?${query}` : '')
}

function headersOf({ inputs, keys }: Sandbox, filled: Filled, secretOf: (key: Key) => string | undefined): Array<[string, string]> {
  const secrets = keys.filter(({ kind }) => kind !== 'query').flatMap((key): Array<[string, string]> => {
    const secret = secretOf(key)

    return secret ? [[key.field, secret]] : []
  })

  const others = inputs.filter(({ place }) => place === 'header').flatMap((input): Array<[string, string]> => {
    const values = valuesOf(input, filled)

    return values.length ? [[input.name, values.join(', ')]] : []
  })

  return [...secrets, ...others]
}

/** The same request as code. It never has the token, because people share their code. */
export function codeOf(sandbox: Sandbox, filled: Filled): Request {
  const sample = ({ kind }: Key) => SAMPLES[kind]
  const body = sampleBody(filled)

  return {
    method: sandbox.method,
    url: addressOf(sandbox, filled, sample),
    headers: [...headersOf(sandbox, filled, sample), ...(body ? [['Content-Type', body.type] as [string, string]] : [])],
    ...(body && { body }),
    answer: sandbox.answer,
  }
}

function sampleBody(filled: Filled): Request['body'] {
  const { content, files, text } = filled

  if (!content) return undefined

  const { type, inputs, isFile } = content

  if (inputs) {
    const entries = inputs.flatMap((input): Array<[string, unknown]> => {
      if (input.isFile) {
        const names = (files[idOf(input)] ?? []).map(({ name }) => `@${name}`)

        return names.length ? [[input.name, names]] : []
      }

      const values = valuesOf(input, filled)

      return values.length ? [[input.name, values]] : []
    })

    return { type, value: Object.fromEntries(entries) }
  }

  if (isFile) return { type, value: '@file' }

  if (!text.trim()) return undefined

  return { type, value: isJson(type) ? parsed(text) : text }
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return {}
  }
}

/** What is wrong with the body, or undefined. */
export function problemOf({ content, text }: Filled): string | undefined {
  if (!content || content.inputs || !isJson(content.type) || !text.trim()) return undefined

  try {
    JSON.parse(text)
  } catch (error) {
    return `This is not valid JSON. ${error instanceof Error ? error.message : ''}`.trim()
  }
}

function bodyOf(filled: Filled): BodyInit | undefined {
  const { content, files, text } = filled

  if (!content) return undefined

  const { type, inputs = [], isFile } = content

  if (isFile) return files[BODY]?.[0]

  if (!content.inputs) return text.trim() ? text : undefined

  if (type !== 'multipart/form-data') return new URLSearchParams(inputs.flatMap(input => valuesOf(input, filled).map(value => [input.name, value])))

  const form = new FormData()

  for (const input of inputs) {
    if (input.isFile) for (const file of files[idOf(input)] ?? []) form.append(input.name, file)
    else for (const value of valuesOf(input, filled)) form.append(input.name, value)
  }

  return form
}

/** Sends the request from the browser. It never has the cookies of the person. */
export async function send(sandbox: Sandbox, filled: Filled): Promise<Answer> {
  const secretOf = (key: Key) => {
    const value = filled.keys[key.name]?.trim()

    return value ? keyValue(key, value) : undefined
  }

  const body = bodyOf(filled)
  const headers = new Headers(headersOf(sandbox, filled, secretOf))

  // The browser writes the type of a form itself, because it has the limit between the parts.
  if (body !== undefined && !filled.content?.inputs) headers.set('Content-Type', filled.content!.type)

  const started = performance.now()

  const response = await fetch(addressOf(sandbox, filled, secretOf), {
    method: sandbox.method,
    headers,
    body,
    credentials: 'omit',
    cache: 'no-store',
    signal: AbortSignal.timeout(LIMIT),
  })

  const blob = await response.blob()
  const ms = Math.round(performance.now() - started)
  const type = response.headers.get('content-type') ?? ''

  return {
    status: response.status,
    ms,
    headers: [...response.headers],
    ...(isText(type) || !blob.size ? { text: pretty(type, await blob.text()) } : { file: { blob, name: fileName(sandbox.path, type) } }),
  }
}

const isText = (type: string) => !type || isJson(type) || /^text\/|[/+](xml|yaml|javascript|x-ndjson)\b/.test(type)

function pretty(type: string, text: string): string {
  if (!isJson(type)) return text

  try {
    return JSON.stringify(JSON.parse(text), null, 2)
  } catch {
    return text
  }
}

/** /orders/{id}/receipt with application/pdf is "receipt.pdf". */
function fileName(path: string, type: string): string {
  const name = path.split('/').filter(part => part && !part.startsWith('{')).at(-1) ?? 'answer'
  const ending = /^[\w-]+\/(?:x-)?([a-z\d]+)\s*(?:;|$)/i.exec(type)?.[1]

  return !ending || ending === 'octet' || name.endsWith(`.${ending}`) ? name : `${name}.${ending}`
}

/** A browser does not say why a request failed, so this has the usual reasons. */
export function reasonOf(error: unknown, server: string): string {
  if (error instanceof DOMException && error.name === 'TimeoutError') return `${server} gave no answer in ${LIMIT / 1000} seconds.`

  return `The browser got no answer from ${server}. The server is off, or its CORS does not accept ${location.origin}.`
}
