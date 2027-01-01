import type { MadePage } from '@tsugo/core'

import type { Language } from '@tsugo/plugins/openapi/languages'
import { authLines, fence, join, markdownOf } from '@tsugo/plugins/openapi/markdown'
import { type Auth, authOf, describe, type Examples, withVariables } from '@tsugo/plugins/openapi/operation'
import type { Api } from '@tsugo/plugins/openapi/read'
import { METHODS, type OperationObject, type PathItem, type Tag } from '@tsugo/plugins/openapi/types'

/** One line of the list of operations. */
export type Line = { method: string; path: string; title: string; href: string; isDeprecated?: boolean }

export type About = { text?: string; version?: string; servers?: Array<{ url: string; text?: string }>; auth?: Auth[] }
export type Folder = { id?: string; title?: string; href?: string; text?: string; lines: Line[] }

/** A folder for each tag, with one page for each operation. `top` has more values for the first page. */
export function pagesOf(api: Api, root: string, top: Record<string, unknown>, languages: Language[], sandbox?: string): MadePage[] {
  const { info, servers = [], security = [] } = api.spec
  const groups = groupsOf(api)
  const names = new Set<string>()
  const folders: Folder[] = []
  const pages: MadePage[] = []

  for (const [i, { tag, operations }] of groups.entries()) {
    const title = tag && (tag['x-displayName'] ?? tag.name)
    const folder = tag ? `${root}/${nameFor(tag.name, `group-${i + 1}`, names)}` : root
    const inside = new Set(tag ? [] : names)

    const lines = operations.map(({ method, path, item, operation }, order): Line => {
      const { summary, operationId, description = '' } = operation
      const { operation: about, examples } = describe(api, method, path, item, operation, languages, sandbox)
      const title = summary?.trim() || (operationId ?? `${about.method} ${path}`)
      const href = `${folder}/${nameFor(operationId ?? `${method} ${path}`, `operation-${order + 1}`, inside)}`
      const { lead, rest } = leadOf(description)
      const values = { title, description: lead, badge: about.method, order: order + 1, wide: true }

      pages.push({ path: href, text: join([topOf(values), `<ApiOperation {...${JSON.stringify({ ...about, text: rest, ...(about.sandbox && { languages }) })}}>`, ...exampleParts(examples), '</ApiOperation>']), markdown: markdownOf({ ...about, text: rest }, examples) })

      return { method: about.method, path, title, href, ...(about.isDeprecated && { isDeprecated: true }) }
    })

    folders.push({ id: title && idOf(title), title, href: tag && folder, text: tag?.description?.trim(), lines })

    if (tag) pages.push({ path: folder, ...listPage({ title, order: i + 1 }, { text: tag.description?.trim() }, [{ lines }]) })
  }

  const { auth } = authOf(api, security)

  const about: About = {
    text: info.description?.trim(),
    version: info.version && String(info.version),
    servers: servers.map(server => ({ url: withVariables(server), text: server.description })),
    auth,
  }

  return [{ path: root, ...listPage({ title: info.title, ...top }, about, folders) }, ...pages]
}

/** The first page, or the page of a tag: what the author wrote, and all the operations. */
function listPage(values: Record<string, unknown>, about: About, folders: Folder[]) {
  const { lead, rest } = leadOf(about.text ?? '')
  const { version, servers = [], auth = [] } = about

  const lists = folders.flatMap(({ title, text, lines }) => [
    title && `## ${title}`,
    title && text,
    lines.map(({ method, path, title, href }) => `- [${method} ${path}](${href}.md): ${title}`).join('\n'),
  ])

  return {
    text: join([topOf({ description: lead, ...values }), `<ApiIndex {...${JSON.stringify({ ...about, text: rest, folders })}} />`]),

    markdown: join([
      version && `Version ${version}.`,
      rest,
      ...(servers.length ? ['## Servers', servers.map(({ url, text }) => `- \`${url}\`${text ? `: ${text}` : ''}`).join('\n')] : []),
      ...(auth.length ? ['## Authorization', authLines(auth)] : []),
      ...lists,
    ]),
  }
}

function exampleParts({ requests, responses }: Examples): string[] {
  const tab = (label: string, text: string) => join([`<Tab label=${JSON.stringify(label)}>`, text, '</Tab>'])

  const answers = responses.map(({ status, lang, example }) => tab(status, example === undefined ? '<ApiNoExample />' : fence(lang, example)))

  return [
    '<ApiExample kind="request">',
    ...requests.map(({ label, lang, code }) => tab(label, fence(lang, code))),
    '</ApiExample>',
    ...(answers.length ? ['<ApiExample kind="response">', ...answers, '</ApiExample>'] : []),
  ]
}

type Found = { method: (typeof METHODS)[number]; path: string; item: PathItem; operation: OperationObject }

/** The operations by their first tag, in the order of "tags". Those without a tag come first, with no folder. */
function groupsOf(api: Api): Array<{ tag?: Tag; operations: Found[] }> {
  const { paths = {}, tags = [] } = api.spec

  const all = Object.entries(paths).flatMap(([path, value]) => {
    const item = api.find<PathItem>(value).value

    return METHODS.flatMap(method => {
      const operation = item[method]

      return operation && !operation['x-internal'] && !item['x-internal'] ? [{ method, path, item, operation }] : []
    })
  })

  const names = new Set<string | undefined>([undefined, ...tags.map(({ name }) => name), ...all.map(({ operation }) => operation.tags?.[0])])

  return [...names]
    .map(name => ({ tag: name === undefined ? undefined : tags.find(tag => tag.name === name) ?? { name }, operations: all.filter(({ operation }) => operation.tags?.[0] === name) }))
    .filter(({ operations }) => operations.length)
}

/** The first paragraph goes below the title, if it is only words. */
function leadOf(text: string): { lead?: string; rest?: string } {
  const [first = '', ...others] = text.trim().split(/\n\s*\n/)
  const isPlain = first && !/[`*_[\]<>|#]|^\s*([-+]|\d+\.)\s/m.test(first)

  return isPlain ? { lead: first.replace(/\s+/g, ' '), rest: others.join('\n\n') || undefined } : { rest: text.trim() || undefined }
}

/** The id that the compiler of the content gives to this heading. */
const idOf = (title: string) => title.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, '').replaceAll(' ', '-')

/** JSON is also YAML, so a title can have any character. */
const topOf = (values: Record<string, unknown>) => `---\n${JSON.stringify(values)}\n---`

/** The name of a file: "listAccessGroups" is "list-access-groups". Two equal names get a number. */
function nameFor(text: string, other: string, taken: Set<string>): string {
  const name = text
    .normalize('NFD')
    .replace(/([a-z\d])([A-Z])/g, '$1-$2')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-zA-Z\d]+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase() || other

  let result = name

  for (let i = 2; taken.has(result); i++) result = `${name}-${i}`

  taken.add(result)

  return result
}
