import { join } from 'node:path'

import type { Plugin } from '@tsugo/core'

import { ALL } from '@tsugo/plugins/docs/assistants'
import { makeMarkdown } from '@tsugo/plugins/docs/markdown'
import { ALIGNS, type DocsOptions, ICON_PLACES, LABELS, MODES, TEMPLATES, THEMES } from '@tsugo/plugins/docs/options'
import { SAVED_MODE } from '@tsugo/plugins/docs/saved_mode'
import { makeIndex } from '@tsugo/plugins/docs/search'

export type { Assistant } from '@tsugo/plugins/docs/assistants'
export type { Brand, DocsOptions, Labels, Link } from '@tsugo/plugins/docs/options'

export function docs(options: DocsOptions = {}): Plugin {
  const { path = '/docs', template = 'sidebar', theme = 'stone', mode = 'system', align = 'center', icons = 'folders' } = options
  const { breadcrumb = true, markdown = true, overview = true, filter = false, assistants = ALL, edit } = options

  if (!/^\/([\w.~-]+(\/[\w.~-]+)*)?$/.test(path)) throw new Error(`docs(): "${path}" is not a valid path, for example "/docs"`)

  requireOne('template', template, TEMPLATES)
  requireOne('theme', theme, THEMES)
  requireOne('mode', mode, MODES)
  requireOne('align', align, ALIGNS)
  requireOne('icons', icons, ICON_PLACES)

  for (const name of assistants) requireOne('assistants', name, ALL)

  if (edit !== undefined && !/^https?:\/\/[^/]/.test(edit)) throw new Error(`docs(): "edit" must be an address, for example "https://github.com/acme/site/edit/main", and not "${edit}"`)

  const file = (name: string) => join(import.meta.dir, name)
  const index = `${path === '/' ? '' : path}/search.json`
  const labels = { ...LABELS, ...options.labels }
  const values = { ...options, path, theme, mode, align, icons, breadcrumb, markdown, overview, filter, assistants, index, labels }

  return {
    name: 'docs',
    layouts: [{ path, file: options.layout ?? file(`templates/${template}.tsx`), options: values, ownsTitle: true, folderPages: overview }],
    components: [file('components.tsx'), ...(options.components ? [options.components] : [])],
    scripts: [SAVED_MODE],
    files: site => ({ [index.slice(1)]: JSON.stringify(makeIndex(site.content, path)), ...(markdown && makeMarkdown(site, path, labels.start)) }),
  }
}

function requireOne(name: string, value: string, values: readonly string[]) {
  if (!values.includes(value)) throw new Error(`docs(): "${name}" can be ${values.join(', ')}, and not "${value}"`)
}
