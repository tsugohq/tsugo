import type { Site } from '@tsugo/core/plugin'

/**
 * The files for language models: llms.txt is the list of pages (https://llmstxt.org), and llms-full.txt has the text of all of
 * them. A page that a plugin also makes as Markdown, for example docs/install.md, uses that file.
 */
export function llmsFiles({ name, url, content }: Site, made: Record<string, string>): Record<string, string> {
  if (!content.length) return {}

  const pages = content.map(page => {
    const file = `${page.path === '/' ? 'index' : page.path.slice(1)}.md`

    return { ...page, address: `${url}${file in made ? `/${file}` : page.path}`, text: made[file] ?? textOf(page) }
  })

  const lines = pages.map(({ title, description, address }) => `- [${title}](${address})${description && `: ${description}`}`)
  const texts = pages.map(({ path, text }) => `<page url="${url}${path}">\n\n${text.trim()}\n\n</page>`)

  return {
    'llms.txt': `# ${name}\n\n> All the pages in one file: ${url}/llms-full.txt\n\n## Pages\n\n${lines.join('\n')}\n`,
    'llms-full.txt': `# ${name}\n\n${texts.join('\n\n')}\n`,
  }
}

function textOf({ title, description, sections, source }: Site['content'][number]): string {
  const hasHeading = sections.some(({ depth }) => depth === 1)

  return [...(hasHeading ? [] : [`# ${title}`, description]), source].filter(Boolean).join('\n\n')
}
