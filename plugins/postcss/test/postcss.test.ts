import { afterAll, expect, spyOn, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { build } from '@tsugo/core/build/build'

import { postcss } from '@tsugo/plugins/postcss'

const roots: string[] = []

afterAll(() => roots.forEach(root => rmSync(root, { recursive: true, force: true })))

/** It changes "size: 10px" into a width and a height, and warns about "old". */
const PLUGIN = `{
  postcssPlugin: 'size',
  Declaration: {
    size(node) {
      node.cloneBefore({ prop: 'width' })
      node.cloneBefore({ prop: 'height' })
      node.remove()
    },
    old: (node, { result }) => node.warn(result, 'do not use "old"'),
  },
}`

async function built(css: string) {
  const root = mkdtempSync(join(import.meta.dir, '.tmp-'))

  roots.push(root)

  const files = {
    'tsugo.config.ts': `import { postcss } from '@tsugo/plugins/postcss'\nexport default { name: 'Test', url: 'https://example.com', plugins: [postcss([${PLUGIN}])] }`,
    'app/views/_layout.tsx': 'import "../site.css"\nimport "a-package/a.css"\nexport default ({ children }) => <html><body>{children}</body></html>',
    'app/views/index.tsx': 'export default () => <p>text</p>',
    'app/site.css': css,
    'node_modules/a-package/a.css': '.package { size: 5px }',
  }

  await Promise.all(Object.entries(files).map(([name, text]) => Bun.write(join(root, name), text)))
  await build(root)

  const html = await Bun.file(join(root, 'out/index.html')).text()

  return Bun.file(join(root, 'out', /href="(\/_tsugo\/[^"]+\.css)"/.exec(html)![1]!)).text()
}

test('the plugins change the CSS of the app, and not of a package', async () => {
  const css = await built('.a { size: 10px }')

  expect(css).toMatch(/\.a \{\s*width: 10px;\s*height: 10px;/)
  expect(css).toContain('size: 5px')
})

test('shows the warnings and the errors with the file', async () => {
  const warn = spyOn(console, 'warn').mockImplementation(() => {})

  await built('.a { old: 1 }')

  expect(warn).toHaveBeenCalledWith('app/site.css: do not use "old"')

  warn.mockRestore()

  expect(built('.a {')).rejects.toThrow('site.css:1:1: Unclosed block')
})

test('an empty list is a mistake', () => {
  expect(() => postcss([])).toThrow('needs a list of plugins')
})
