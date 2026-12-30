import { json, type Request } from '@tsugo/plugins/openapi/requests'

/** The languages of the examples. "curl" is always there. */
export type Language = 'curl' | Other

type Other = 'javascript' | 'python' | 'go' | 'ruby' | 'rust' | 'php'
type Writer = { label: string; lang: string; write: (request: Request) => string }

export const LANGUAGES: Record<Other, Writer> = {
  javascript: { label: 'JavaScript', lang: 'js', write: javascript },
  python: { label: 'Python', lang: 'python', write: python },
  go: { label: 'Go', lang: 'go', write: go },
  ruby: { label: 'Ruby', lang: 'ruby', write: ruby },
  rust: { label: 'Rust', lang: 'rust', write: rust },
  php: { label: 'PHP', lang: 'php', write: php },
}

/** How a language writes a value of JSON. */
type Style = {
  spaces: number
  words: { null: string; true: string; false: string }
  text: (text: string) => string
  arrow: string
  list: [open: string, close: string]
  object: [open: string, close: string]
  emptyObject?: string
}

/** In Ruby, #{ } inside a text is code. */
const rubyText = (text: string) => JSON.stringify(text).replace(/#(?=[{$@])/g, '\\#')

const PHP_CONTROLS: Record<string, string> = { '\n': '\\n', '\t': '\\t' }
const phpControl = (text: string) => PHP_CONTROLS[text] ?? `\\u{${text.codePointAt(0)!.toString(16)}}`

/** A text of PHP between two ' cannot have \n, and between two " a $ is a variable. */
function phpText(text: string): string {
  if (!/\p{Cc}/u.test(text)) return `'${text.replace(/['\\]/g, '\\$&')}'`

  return `"${text.replace(/["\\$]/g, '\\$&').replace(/\p{Cc}/gu, phpControl)}"`
}

const rustText = (text: string) => `"${text.replace(/["\\]/g, '\\$&').replaceAll('\n', '\\n')}"`

const PYTHON: Style = { spaces: 2, words: { null: 'None', true: 'True', false: 'False' }, text: JSON.stringify, arrow: ': ', list: ['[', ']'], object: ['{', '}'] }
const RUBY: Style = { spaces: 2, words: { null: 'nil', true: 'true', false: 'false' }, text: rubyText, arrow: ' => ', list: ['[', ']'], object: ['{', '}'] }

/** An empty list of PHP is [] in JSON, so an empty object needs its own value. */
const PHP: Style = { spaces: 4, words: { null: 'null', true: 'true', false: 'false' }, text: phpText, arrow: ' => ', list: ['[', ']'], object: ['[', ']'], emptyObject: 'new stdClass()' }

function literalOf(value: unknown, style: Style, depth = 0): string {
  if (value === null || value === undefined) return style.words.null

  if (typeof value === 'boolean') return style.words[`${value}`]

  if (typeof value === 'string') return style.text(value)

  if (typeof value !== 'object') return String(value)

  const inside = (item: unknown) => literalOf(item, style, depth + style.spaces)
  const isList = Array.isArray(value)
  const lines = isList ? value.map(inside) : Object.entries(value).map(([name, item]) => style.text(name) + style.arrow + inside(item))
  const [open, close] = isList ? style.list : style.object

  if (!lines.length) return isList ? open + close : style.emptyObject ?? open + close

  const space = ' '.repeat(depth + style.spaces)

  return `${open}\n${space}${lines.join(`,\n${space}`)}\n${' '.repeat(depth)}${close}`
}

const indented = (text: string, spaces: number) => text.replaceAll('\n', `\n${' '.repeat(spaces)}`)

const JAVASCRIPT_ANSWERS = { json: 'await response.json()', text: 'await response.text()', status: 'response.status' }

function javascript({ method, url, headers, body, answer }: Request): string {
  const options = [
    ...(method === 'GET' ? [] : [`method: '${method}',`]),
    ...(headers.length ? [`headers: ${indented(json(Object.fromEntries(headers)), 2)},`] : []),
    ...(body ? [`body: JSON.stringify(${indented(json(body.value), 2)}),`] : []),
  ]

  const call = options.length ? `fetch(${JSON.stringify(url)}, {\n  ${options.join('\n  ')}\n})` : `fetch(${JSON.stringify(url)})`

  return `const response = await ${call}\n\nconsole.log(${JAVASCRIPT_ANSWERS[answer]})`
}

const PYTHON_ANSWERS = { json: 'response.json()', text: 'response.text', status: 'response.status_code' }

function python({ method, url, headers, body, answer }: Request): string {
  const values = [
    JSON.stringify(method),
    JSON.stringify(url),
    ...(headers.length ? [`headers=${indented(json(Object.fromEntries(headers)), 4)}`] : []),
    ...(body ? [`json=${indented(literalOf(body.value, PYTHON), 4)}`] : []),
  ]

  return `import requests\n\nresponse = requests.request(\n    ${values.join(',\n    ')},\n)\n\nprint(${PYTHON_ANSWERS[answer]})`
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

function ruby({ method, url, headers, body }: Request): string {
  const name = method[0] + method.slice(1).toLowerCase()

  // QUERY is new, so Net::HTTP has no class for it.
  const start = method === 'QUERY' ? 'Net::HTTPGenericRequest.new("QUERY", true, true, uri)' : `Net::HTTP::${name}.new(uri)`
  const secure = url.startsWith('https:') ? ', use_ssl: true' : ''

  return [
    'require "net/http"',
    ...(body ? ['require "json"'] : []),
    '',
    `uri = URI(${rubyText(url)})`,
    '',
    `request = ${start}`,
    ...headers.map(([name, value]) => `request[${rubyText(name)}] = ${rubyText(value)}`),
    ...(body ? [`request.body = JSON.generate(${literalOf(body.value, RUBY)})`] : []),
    '',
    `response = Net::HTTP.start(uri.hostname, uri.port${secure}) { |http| http.request(request) }`,
    '',
    'puts response.body',
  ].join('\n')
}

const RUST_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']

function rust({ method, url, headers, body }: Request): string {
  const start = RUST_METHODS.includes(method) ? `.${method.toLowerCase()}(${rustText(url)})` : `.request(reqwest::Method::from_bytes(b"${method}")?, ${rustText(url)})`

  return [
    'let response = reqwest::Client::new()',
    `    ${start}`,
    ...headers.map(([name, value]) => `    .header(${rustText(name)}, ${rustText(value)})`),
    ...(body ? [`    .body(${rawText(json(body.value))})`] : []),
    '    .send()',
    '    .await?;',
    '',
    'println!("{}", response.text().await?);',
  ].join('\n')
}

/** A raw text of Rust ends at "#, so it needs more # than the text has after a ". */
function rawText(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/"(#+)/g)].map(([, signs = '']) => signs.length))
  const signs = '#'.repeat(longest + 1)

  return `r${signs}"${text}"${signs}`
}

function php({ method, url, headers, body }: Request): string {
  const options = [
    'CURLOPT_RETURNTRANSFER => true,',
    `CURLOPT_CUSTOMREQUEST => '${method}',`,

    // Without it, curl waits for a body that never comes.
    ...(method === 'HEAD' ? ['CURLOPT_NOBODY => true,'] : []),
    ...(headers.length ? ['CURLOPT_HTTPHEADER => [', ...headers.map(([name, value]) => `    ${phpText(`${name}: ${value}`)},`), '],'] : []),
    ...(body ? [`CURLOPT_POSTFIELDS => json_encode(${indented(literalOf(body.value, PHP), 4)}),`] : []),
  ]

  return `<?php\n\n$curl = curl_init(${phpText(url)});\n\ncurl_setopt_array($curl, [\n    ${options.join('\n    ')}\n]);\n\necho curl_exec($curl);`
}
