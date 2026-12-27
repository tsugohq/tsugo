import { afterAll, expect, test } from 'bun:test'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

import { prepare } from '@tsugo/core/build/prepare'

import { buildStatic, makeApp, page, read, removeApps } from '@test/app'

afterAll(removeApps)

const face = (url: string) => `@font-face { font-family: A; src: url(${url}); }\n`

test('a small font is a file of its own, and not a text inside the CSS', async () => {
  const root = await makeApp({
    'app/assets/app.css': `@import './other.css';\n${face("'./fonts/small.woff2?v=1#a'")}${face('own-font/files/b.woff2')}${face('/public.woff2')}${face('https://a.com/c.woff2')}${face('data:font/woff2;base64,AAAA')}p { color: red }`,
    'app/assets/other.css': face('"fonts/small.woff2"'),
    'app/assets/fonts/small.woff2': 'the small font',
    'node_modules/own-font/package.json': '{ "name": "own-font" }',
    'node_modules/own-font/files/b.woff2': 'the font of a package',
    'public/public.woff2': 'the public font',
    'app/views/_layout.tsx': 'import "../assets/app.css"\nexport default ({ children }) => <html><body>{children}</body></html>',
    'app/views/index.tsx': `import font from '../assets/fonts/small.woff2'\n${page('home').replace('<p>', '<p title={font}>')}`,
  })

  await buildStatic(root)

  const names = readdirSync(join(root, 'out/_tsugo'))
  const css = await read(root, `out/_tsugo/${names.find(name => name.endsWith('.css'))}`)
  const urls = [...css.matchAll(/url\(["']?([^"')]+)/g)].map(([, url]) => url!)
  const fonts = urls.filter(url => url.startsWith('/_tsugo/'))

  expect(fonts).toEqual([expect.stringMatching(/^\/_tsugo\/small-\w+\.woff2$/), expect.stringMatching(/^\/_tsugo\/small-\w+\.woff2\?v=1#a$/), expect.stringMatching(/^\/_tsugo\/b-\w+\.woff2$/)])
  expect(urls.filter(url => !fonts.includes(url))).toEqual(['/public.woff2', 'https://a.com/c.woff2', 'data:font/woff2;base64,AAAA'])
  expect(await read(root, `out${fonts[0]}`)).toBe('the small font')
  expect(await read(root, `out${fonts[2]}`)).toBe('the font of a package')
})

test('a font that does not exist stops the build', async () => {
  const root = await makeApp({ 'app/assets/app.css': face('./nothing.woff2'), 'app/views/index.tsx': `import '../assets/app.css'\n${page('home')}` })

  await expect(prepare(root)).rejects.toThrow('nothing.woff2')
})
