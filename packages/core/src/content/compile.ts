import { compile } from '@mdx-js/mdx'
import rehypeShiki from '@shikijs/rehype'
import type { Element, ElementContent, Root as Html } from 'hast'
import rehypeSlug from 'rehype-slug'
import remarkFrontmatter from 'remark-frontmatter'
import remarkGfm from 'remark-gfm'

import { TOP, withoutTop } from '@tsugo/core/content/top'
import type { Section } from '@tsugo/core/content/types'
import { TsugoError } from '@tsugo/core/errors'

export type ContentModule = {
  default: React.ComponentType<{ components?: object }>
  data: Record<string, unknown>
  sections: Section[]
  isEmpty: boolean
}

const cache = new Map<string, { source: string; result: string }>()

/** Compiles again only the files that changed, so that "dev" is fast. */
export async function compileContent(file: string, source: string): Promise<string> {
  const known = cache.get(file)

  if (known?.source === source) return known.result

  const result = await compileFile(file, source)

  cache.set(file, { source, result })

  return result
}

/** Changes a .md or .mdx file into a module: the component, the values at the top, and the text by section. */
async function compileFile(file: string, source: string): Promise<string> {
  const data = readTop(file, source)
  const sections: Section[] = []

  try {
    const result = await compile(
      { value: source, path: file },
      {
        format: file.endsWith('.mdx') ? 'mdx' : 'md',
        remarkPlugins: [remarkFrontmatter, remarkGfm],
        rehypePlugins: [
          rehypeSlug,
          () => (tree: Html) => void sections.push(...sectionsOf(tree)),
          [rehypeShiki, { themes: { light: 'github-light', dark: 'github-dark' }, defaultColor: 'light-dark()', lazy: true, fallbackLanguage: 'text' }],
        ],
      },
    )

    return `${result}\nexport const data = ${JSON.stringify(data)}\nexport const sections = ${JSON.stringify(sections)}\nexport const isEmpty = ${!withoutTop(source)}\n`
  } catch (error) {
    if (error instanceof Error && 'reason' in error) {
      const line = 'line' in error && error.line ? `:${error.line}` : ''

      throw new TsugoError(`${file}${line}: ${error.reason}`)
    }

    throw error
  }
}

function readTop(file: string, source: string): Record<string, unknown> {
  const text = TOP.exec(source)?.[1]

  if (!text) return {}

  let data: unknown

  try {
    data = Bun.YAML.parse(text)
  } catch (error) {
    throw new TsugoError(`${file}: the values at the top are not valid YAML: ${error instanceof Error ? error.message : error}`)
  }

  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new TsugoError(`${file}: the values at the top must be names and values, for example "title: Install"`)
  }

  return data as Record<string, unknown>
}

function sectionsOf(tree: Html): Section[] {
  const sections: Section[] = [{ id: '', title: '', depth: 0, text: '' }]

  const visit = (nodes: Array<Html['children'][number] | ElementContent>) => {
    for (const node of nodes) {
      const depth = node.type === 'element' ? Number(/^h([1-6])$/.exec(node.tagName)?.[1] ?? 0) : 0

      if (depth) {
        const heading = node as Element

        sections.push({ id: String(heading.properties.id ?? ''), title: wordsOf(heading), depth, text: '' })
      } else if (node.type === 'text') {
        sections.at(-1)!.text += node.value
      } else if ('children' in node) {
        visit(node.children)

        sections.at(-1)!.text += ' '
      }
    }
  }

  visit(tree.children)

  return sections.map(section => ({ ...section, text: section.text.replace(/\s+/g, ' ').trim() }))
}

function wordsOf(node: Element): string {
  return node.children.map(child => (child.type === 'text' ? child.value : 'children' in child ? wordsOf(child as Element) : '')).join('')
}
