import { type Language, LANGUAGES } from '@tsugo/plugins/openapi/languages'

/** A request with example values, to write it in many languages. */
export type Request = {
  method: string
  url: string
  headers: Array<[name: string, value: string]>
  body?: { type: string; value: unknown }

  /** What the example reads from a good answer. A file, or an answer with nothing, has only its status. */
  answer: 'json' | 'text' | 'status'
}

export type Code = { label: string; lang: string; code: string }

/** curl can send all the bodies. The other languages send only JSON. */
export function codesOf(request: Request, languages: Language[]): Code[] {
  const { body } = request
  const others = body && !isJson(body.type) ? [] : [...new Set(languages)].filter(language => language !== 'curl')

  return [
    { label: 'cURL', lang: 'bash', code: curl(request) },
    ...others.map(language => {
      const { label, lang, write } = LANGUAGES[language]

      return { label, lang, code: write(request) }
    }),
  ]
}

/** The examples of the author come after ours. One with the same name as ours replaces it. */
export function withOwn(codes: Code[], own: Code[]): Code[] {
  const nameOf = ({ label }: Code) => label.toLowerCase()
  const replaced = codes.map(code => own.find(one => nameOf(one) === nameOf(code)) ?? code)

  return [...replaced, ...own.filter(one => !codes.some(code => nameOf(code) === nameOf(one)))]
}

export const isJson = (type: string) => /[/+]json\b/.test(type)

export const json = (value: unknown) => JSON.stringify(value, null, 2)

/** In a shell, a text between two ' has no special characters. */
const quoted = (text: string) => `'${text.replaceAll("'", "'\\''")}'`

function curl({ method, url, headers, body }: Request): string {
  const option = { GET: '', HEAD: '--head ' }[method] ?? `-X ${method} `
  const start = `curl ${option}${quoted(url)}`
  const isForm = body?.type === 'multipart/form-data'

  // curl writes the type of a form itself, because it has a limit between the parts.
  const lines = headers.filter(([name]) => !(isForm && name === 'Content-Type')).map(([name, value]) => `-H ${quoted(`${name}: ${value}`)}`)

  return [start, ...lines, ...(body ? bodyLines(body) : [])].join(' \\\n  ')
}

function bodyLines({ type, value }: NonNullable<Request['body']>): string[] {
  const fields = value !== null && typeof value === 'object' ? Object.entries(value) : []

  // A list of texts is the same field again, for example for two files.
  const pairs = fields.flatMap(([name, value]) => (Array.isArray(value) && value.every(item => typeof item === 'string') ? value.map(item => [name, item]) : [[name, value]]))

  const text = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value))

  if (isJson(type)) return [`-d ${quoted(json(value))}`]

  if (type === 'multipart/form-data') return pairs.map(([name, value]) => `-F ${quoted(`${name}=${text(value)}`)}`)

  if (type === 'application/x-www-form-urlencoded') return pairs.map(([name, value]) => `--data-urlencode ${quoted(`${name}=${text(value)}`)}`)

  return [value === undefined || value === '@file' ? '--data-binary @file' : `--data-binary ${quoted(text(value))}`]
}
