import type { Auth, Content, Examples, Operation } from '@tsugo/plugins/openapi/operation'
import type { Field } from '@tsugo/plugins/openapi/schema'

/** The page of an operation only as Markdown, for the search, for its .md file and for an assistant. */
export function markdownOf({ method, path, server, isDeprecated, text, auth, groups = [], body, responses = [] }: Operation, examples: Examples): string {
  const [request] = examples.requests

  return join([
    `\`${method} ${server}${path}\``,
    isDeprecated && 'This operation is deprecated.',
    text,
    ...(auth ? ['## Authorization', authLines(auth)] : []),
    ...groups.flatMap(({ title, fields }) => [`## ${title}`, linesOf(fields)]),
    ...(body ? ['## Body', body.isRequired && 'Required.', body.text, ...contentLines(body.contents)] : []),
    ...(responses.length ? ['## Responses'] : []),
    ...responses.flatMap(({ status, text, headers = [], contents }) => [`### ${status}`, text, headers.length > 0 && `Headers:\n\n${linesOf(headers)}`, ...contentLines(contents)]),
    ...(request ? ['## Example request', fence(request.lang, request.code)] : []),
    ...examples.responses.filter(({ example }) => example !== undefined).slice(0, 1).flatMap(({ lang, example }) => ['## Example response', fence(lang, example!)]),
  ])
}

export function authLines(auth: Auth[]): string {
  return auth.map(way => `- ${way.map(({ name, how, text }) => `**${name}**: ${how}.${text ? ` ${oneLine(text)}` : ''}`).join(' And ') || 'Nothing: the request is also good without a person.'}`).join('\n')
}

const contentLines = (contents: Content[] = []) =>
  contents.flatMap(({ type, schema }) => [`\`${type}\`${schema ? `: ${schema.type}` : ''}`, schema && linesOf(insideOf(schema))])

/** What a list shows for a field: the fields inside, or its alternatives. */
export const insideOf = ({ fields = [], options = [] }: Field): Field[] => [...fields, ...options]

function linesOf(fields: Field[], spaces = 0): string {
  return fields.map(field => {
    const { name, type, isRequired, isDeprecated, text, facts = [], values = [] } = field
    const about = [type, isRequired && 'required', isDeprecated && 'deprecated'].filter(Boolean).join(', ')
    const more = [text && oneLine(text), values.length > 0 && `One of: ${values.map(value => `\`${value}\``).join(', ')}.`, ...facts.map(fact => `${fact}.`)].filter(Boolean).join(' ')
    const inside = insideOf(field)

    return `${' '.repeat(spaces)}- \`${name}\` (${about})${more && `: ${more}`}${inside.length ? `\n${linesOf(inside, spaces + 2)}` : ''}`
  }).join('\n')
}

/** The fence has more ` than the code. */
export function fence(lang: string, code: string): string {
  const longest = Math.max(2, ...[...code.matchAll(/`+/g)].map(([ticks]) => ticks.length))
  const ticks = '`'.repeat(longest + 1)

  return `${ticks}${lang}\n${code}\n${ticks}`
}

export const join = (parts: Array<string | false | undefined>) => parts.filter(Boolean).join('\n\n')

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()
