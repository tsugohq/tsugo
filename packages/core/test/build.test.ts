import { afterAll, expect, test } from 'bun:test'

import { build } from '@tsugo/core/build/build'

import { buildStatic, exists, type Files, makeApp, page, read, removeApps, writeFiles } from '@test/app'

afterAll(removeApps)

async function built(files: Files) {
  const root = await makeApp(files)
  const result = await buildStatic(root)

  return { root, result }
}

test('one view is enough', async () => {
  const { root } = await built({ 'app/views/index.tsx': page('hello') })
  const html = await read(root, 'out/index.html')

  expect(html).toStartWith('<!DOCTYPE html><html lang="en">')
  expect(html).toContain('<p>hello</p>')
  expect(html).not.toContain('<script')
  expect(await read(root, 'out/404.html')).toContain('<h1>404</h1>')
  expect(await read(root, 'out/robots.txt')).toContain('Sitemap: https://example.com/sitemap.xml')
})

test('layouts go from the root to the page, and each one has its own data', async () => {
  const { root } = await built({
    'app/views/_layout.tsx': `
      export const load = () => ({ user: 'Ana' })
      export default ({ user, children }) => <html><body><b>{user}</b>{children}</body></html>
    `,
    'app/views/a/_layout.tsx': 'export default ({ children }) => <section>{children}</section>',
    'app/views/a/index.tsx': `
      export const load = async () => ({ text: 'page' })
      export default ({ text, user }) => <p>{text}{String(user)}</p>
    `,
    'app/views/_404.tsx': page('lost'),
  })

  expect(await read(root, 'out/a.html')).toContain('<b>Ana</b><section><p>page<!-- -->undefined</p></section>')
  expect(await read(root, 'out/404.html')).toContain('<b>Ana</b><p>lost</p>')
})

test('text from data is escaped', async () => {
  const { root } = await built({
    'app/views/index.tsx': 'export const load = () => ({ t: "<script>x</script>" })\nexport default ({ t }) => <p>{t}</p>',
  })

  expect(await read(root, 'out/index.html')).toContain('&lt;script&gt;')
})

test('a page with a parameter makes one file for each item', async () => {
  const { root, result } = await built({
    'app/views/blog/new.tsx': page('fixed'),
    'app/views/blog/[slug].tsx': `
      export const paths = () => [{ slug: 'one' }, { slug: 'olá & co' }]
      export const load = ({ params }) => ({ slug: params.slug })
      export default ({ slug }) => <p>{slug}</p>
    `,
  })

  expect(result.pages).toEqual(['/blog/new', '/blog/one', '/blog/ol%C3%A1%20%26%20co'])
  expect(await read(root, 'out/blog/new.html')).toContain('fixed')
  expect(await read(root, 'out/blog/olá & co.html')).toContain('<p>olá &amp; co</p>')
  expect(await read(root, 'out/sitemap.xml')).toContain('<loc>https://example.com/blog/ol%C3%A1%20%26%20co</loc>')
})

test('a redirect goes to _redirects and not to the sitemap', async () => {
  const { root, result } = await built({
    'app/views/index.tsx': page('home'),
    'app/views/old.tsx': 'import { redirect } from "@tsugo/core"\nexport const load = () => redirect("/new page/a%2Fb/é", 301)\nexport default () => null',
  })

  expect(result.pages).toEqual(['/'])
  expect(await read(root, 'out/_redirects')).toBe('/old /new%20page/a%2Fb/%C3%A9 301\n')
  expect(await read(root, 'out/sitemap.xml')).not.toContain('/old')
})

test('public/ is copied, and it can replace robots.txt', async () => {
  const { root } = await built({
    'app/views/index.tsx': page('home'),
    'public/robots.txt': 'mine',
    'public/icons/a.svg': '<svg/>',
  })

  expect(await read(root, 'out/robots.txt')).toBe('mine')
  expect(await exists(root, 'out/icons/a.svg')).toBe(true)
})

test('a secret arrives in load, and its value is not in the files of the build', async () => {
  process.env.TSUGO_TEST_KEY = 'very-secret'

  const { root } = await built({
    'tsugo.config.ts': 'export default { name: "T", url: "https://example.com", settings: { key: { env: "TSUGO_TEST_KEY" } } }',
    'app/views/index.tsx': 'export const load = ({ settings }) => ({ size: settings.key.length })\nexport default ({ size }) => <p>{size}</p>',
  })

  expect(await read(root, 'out/index.html')).toContain('<p>11</p>')
  expect(await read(root, '.tsugo/config.json')).toContain('TSUGO_TEST_KEY')

  for await (const file of new Bun.Glob('{out,.tsugo}/**/*').scan({ cwd: root, dot: true })) {
    expect(await read(root, file)).not.toContain('very-secret')
  }
})

test('a build that fails keeps the old out/', async () => {
  const { root } = await built({ 'app/views/index.tsx': page('good') })

  await writeFiles(root, { 'app/views/bad.tsx': 'export default () => { throw new Error("broken") }' })

  await expect(build(root)).rejects.toThrow('app/views/bad.tsx (/bad): broken')
  expect(await read(root, 'out/index.html')).toContain('good')
})

const home = { 'app/views/index.tsx': page('home') }

const refused: Array<[string, Files, string]> = [
  ['no page', {}, 'There is no page'],
  ['two files for one page', { 'app/views/a.tsx': page('1'), 'app/views/a/index.tsx': page('2') }, 'Two files have the address /a'],
  ['two parameters in one place', { 'app/views/[a].tsx': page('1'), 'app/views/[b].tsx': page('2') }, 'Two files have the address'],
  ['parameter without paths', { 'app/views/[id].tsx': page('1') }, 'needs "export function paths()"'],
  ['parameter that leaves out/', { 'app/views/[id].tsx': 'export const paths = () => [{ id: ".." }]\nexport default () => null' }, 'not valid: ".."'],
  ['parameter with a slash', { 'app/views/[id].tsx': 'export const paths = () => [{ id: "a/b" }]\nexport default () => null' }, 'not valid: "a/b"'],
  ['parameter with a wrong name', { 'app/views/[id].tsx': 'export const paths = () => [{ slug: "a" }]\nexport default () => null' }, 'not valid: undefined'],
  ['the same page two times', { 'app/views/[id].tsx': 'export const paths = () => [{ id: "a" }, { id: "a" }]\nexport default () => null' }, 'Two things write out/a.html'],
  ['page and public file', { ...home, 'public/index.html': 'x' }, 'Two things write out/index.html'],
  ['page that is not found', { 'app/views/index.tsx': 'import { notFound } from "@tsugo/core"\nexport const load = () => notFound()\nexport default () => null' }, 'answered 404'],
  ['no default function', { 'app/views/index.tsx': 'export const load = () => 1' }, 'must have a default function'],
  ['hook in a static page', { 'app/views/index.tsx': 'export const before = [{ action: () => {} }]\nexport default () => null' }, 'app/views/index.tsx has hooks'],
  ['a page with an unknown export', { 'app/views/index.tsx': 'export const befor = []\nexport default () => null' }, 'exports "befor"'],
  ['hook in a static layout', { ...home, 'app/views/_layout.tsx': 'export const before = []\nexport default () => null' }, 'exports "before"'],
  ['action in a static site', { ...home, 'app/actions/contact.ts': '' }, 'app/actions/contact.ts needs a server'],
  ['Go in a static site', { ...home, 'app/actions/report.go': '' }, 'app/actions/report.go needs a server'],
  ['routes in a static site', { ...home, 'config/routes.ts': 'export default []' }, 'config/routes.ts needs a server'],
  ['hooks folder in a static site', { ...home, 'app/hooks/index.ts': '' }, 'app/hooks/index.ts needs a server'],
  ['unknown file with _', { ...home, 'app/views/_menu.tsx': page('x') }, 'only _layout.tsx, _404.tsx, _406.tsx, _500.tsx, _502.tsx, _504.tsx and _offline.tsx'],
  ['404 in a subfolder', { ...home, 'app/views/a/_404.tsx': page('x') }, '_404.tsx can only be in app/views'],
  ['layout without html', { ...home, 'app/views/_layout.tsx': 'export default ({ children }) => <div>{children}</div>' }, 'must render <html>'],
  ['no config', { ...home, 'tsugo.config.ts': 'export {}' }, 'tsugo.config.ts is not valid'],
  ['wrong name in the config', { ...home, 'tsugo.config.ts': 'export default { name: "T", url: "https://a.com", outptu: "static" }' }, 'outptu'],
  ['url with a path', { ...home, 'tsugo.config.ts': 'export default { name: "T", url: "https://a.com/docs" }' }, 'must have no path'],
  ['missing setting', { ...home, 'tsugo.config.ts': 'export default { name: "T", url: "https://a.com", settings: { key: { env: "TSUGO_NOT_HERE" } } }' }, 'TSUGO_NOT_HERE (settings.key)'],
]

test.each(refused)('the build stops: %s', async (_, files, message) => {
  const root = await makeApp(files)

  await expect(build(root)).rejects.toThrow(message)
  expect(await exists(root, 'out/404.html')).toBe(false)
})
