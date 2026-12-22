import type { Site } from '@tsugo/core/plugin'

/** The list of pages for language models: https://llmstxt.org */
export function llmsText({ name, url, content }: Site): string {
  const lines = content.map(({ path, title, description }) => `- [${title}](${url}${path})${description && `: ${description}`}`)

  return `# ${name}\n\n## Pages\n\n${lines.join('\n')}\n`
}
