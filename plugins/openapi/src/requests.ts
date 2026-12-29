/** A request with example values, to write it in many languages. */
export type Request = {
  method: string
  url: string
  headers: Array<[name: string, value: string]>
  body?: { type: string; value: unknown }
}

export type Code = { label: string; lang: string; code: string }

/** The languages that can send this body. curl can send all of them. */
export function codesOf(request: Request): Code[] {
  const { body } = request
  const codes = [{ label: 'curl', lang: 'bash', code: curl(request) }]

  if (body && !isJson(body.type)) return codes

  return [
    ...codes,
    { label: 'JavaScript', lang: 'js', code: javascript(request) },
    { label: 'Python', lang: 'python', code: python(request) },
    { label: 'Go', lang: 'go', code: go(request) },
  ]
}

export const isJson = (type: string) => /[/+]json\b/.test(type)

const json = (value: unknown) => JSON.stringify(value, null, 2)

/** In a shell, a text between two ' has no special characters. */
const quoted = (text: string) => `'${text.replaceAll("'", "'\\''")}'`

const indented = (text: string, spaces: number) => text.replaceAll('\n', `\n${' '.repeat(spaces)}`)

function curl({ method, url, headers, body }: Request): string {
  const start = method === 'GET' ? `curl ${quoted(url)}` : `curl -X ${method} ${quoted(url)}`
  const isForm = body?.type === 'multipart/form-data'

  // curl writes the type of a form itself, because it has a limit between the parts.
  const lines = headers.filter(([name]) => !(isForm && name === 'Content-Type')).map(([name, value]) => `-H ${quoted(`${name}: ${value}`)}`)

  return [start, ...lines, ...(body ? bodyLines(body) : [])].join(' \\\n  ')
}

function bodyLines({ type, value }: NonNullable<Request['body']>): string[] {
  const fields = value !== null && typeof value === 'object' ? Object.entries(value) : []
  const text = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value))

  if (isJson(type)) return [`-d ${quoted(json(value))}`]

  if (type === 'multipart/form-data') return fields.map(([name, value]) => `-F ${quoted(`${name}=${text(value)}`)}`)

  if (type === 'application/x-www-form-urlencoded') return fields.map(([name, value]) => `--data-urlencode ${quoted(`${name}=${text(value)}`)}`)

  return [value === undefined || value === '@file' ? '--data-binary @file' : `--data-binary ${quoted(text(value))}`]
}

function javascript({ method, url, headers, body }: Request): string {
  const options = [
    ...(method === 'GET' ? [] : [`method: '${method}',`]),
    ...(headers.length ? [`headers: ${indented(json(Object.fromEntries(headers)), 2)},`] : []),
    ...(body ? [`body: JSON.stringify(${indented(json(body.value), 2)}),`] : []),
  ]

  const call = options.length ? `fetch(${JSON.stringify(url)}, {\n  ${options.join('\n  ')}\n})` : `fetch(${JSON.stringify(url)})`

  return `const response = await ${call}\n\nconsole.log(await response.json())`
}

function python({ method, url, headers, body }: Request): string {
  const values = [
    JSON.stringify(method),
    JSON.stringify(url),
    ...(headers.length ? [`headers=${indented(json(Object.fromEntries(headers)), 4)}`] : []),
    ...(body ? [`json=${indented(pythonOf(body.value), 4)}`] : []),
  ]

  return `import requests\n\nresponse = requests.request(\n    ${values.join(',\n    ')},\n)\n\nprint(response.json())`
}

/** JSON is a value of Python, but for three words. */
function pythonOf(value: unknown, spaces = 0): string {
  const space = ' '.repeat(spaces + 2)
  const end = `\n${' '.repeat(spaces)}`

  if (value === null || value === undefined) return 'None'

  if (typeof value === 'boolean') return value ? 'True' : 'False'

  if (typeof value !== 'object') return JSON.stringify(value)

  const isList = Array.isArray(value)
  const lines = isList ? value.map(item => pythonOf(item, spaces + 2)) : Object.entries(value).map(([name, item]) => `${JSON.stringify(name)}: ${pythonOf(item, spaces + 2)}`)
  const [first, last] = isList ? '[]' : '{}'

  return lines.length ? `${first}\n${space}${lines.join(`,\n${space}`)}${end}${last}` : `${first}${last}`
}

function go({ method, url, headers, body }: Request): string {
  const text = body && json(body.value)

  // A ` cannot be in a text between two of them.
  const start = text === undefined ? [] : [`body := strings.NewReader(${text.includes('`') ? JSON.stringify(text) : `\`${text}\``})`, '']

  return [
    ...start,
    `req, err := http.NewRequest(${JSON.stringify(method)}, ${JSON.stringify(url)}, ${body ? 'body' : 'nil'})`,
    '',
    'if err != nil {',
    '\treturn err',
    '}',
    '',
    ...headers.map(([name, value]) => `req.Header.Set(${JSON.stringify(name)}, ${JSON.stringify(value)})`),
    ...(headers.length ? [''] : []),
    'res, err := http.DefaultClient.Do(req)',
  ].join('\n')
}
