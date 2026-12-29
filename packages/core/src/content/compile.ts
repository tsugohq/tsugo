import { compile } from '@mdx-js/mdx'
import rehypeShiki from '@shikijs/rehype'
import type { Element, ElementContent, Root as Html } from 'hast'
import rehypeSlug from 'rehype-slug'
import remarkFrontmatter from 'remark-frontmatter'
import remarkGfm from 'remark-gfm'

import { readTop, withoutTop } from '@tsugo/core/content/top'
import type { Section } from '@tsugo/core/content/types'
import { TsugoError } from '@tsugo/core/errors'

export type ContentModule = {
  default: React.ComponentType<{ components?: object }>
  data: Record<string, unknown>
  sections: Section[]
  isEmpty: boolean
}

const cache = new Map<string, { source: string; markdown?: string; result: string }>()

/** Compiles again only the files that changed, so that "dev" is fast. With "markdown", the sections come from that text. */
export async function compileContent(file: string, source: string, markdown?: string): Promise<string> {
  const known = cache.get(file)

  if (known?.source === source && known.markdown === markdown) return known.result

  const result = await compileFile(file, source, markdown)

  cache.set(file, { source, markdown, result })

  return result
}

/** Changes a .md or .mdx file into a module: the component, the values at the top, and the text by section. */
async function compileFile(file: string, source: string, markdown?: string): Promise<string> {
  const data = readTop(file, source)
  let sections: Section[] = []

  try {
    const result = await compile(
      { value: source, path: file },
      {
        format: file.endsWith('.mdx') ? 'mdx' : 'md',
        remarkPlugins: [remarkFrontmatter, remarkGfm],
        rehypePlugins: [
          rehypeSlug,
          () => (tree: Html) => {
            sections = sectionsOf(tree)
          },
          [rehypeShiki, { themes: { light: 'github-light', dark: 'github-dark' }, defaultColor: 'light-dark()', lazy: true, fallbackLanguage: 'text' }],
        ],
      },
    )

    // It has no code to color, so only the headings and their text come from here.
    if (markdown !== undefined) await compile(markdown, { format: 'md', remarkPlugins: [remarkGfm], rehypePlugins: [rehypeSlug, () => (tree: Html) => void (sections = sectionsOf(tree))] })

    return `${result}\nexport const data = ${JSON.stringify(data)}\nexport const sections = ${JSON.stringify(sections)}\nexport const isEmpty = ${!withoutTop(source)}\n`
  } catch (error) {
    if (error instanceof Error && 'reason' in error) {
      const line = 'line' in error && error.line ? `:${error.line}` : ''

      throw new TsugoError(`${file}${line}: ${error.reason}`)
    }

    throw error
  }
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
