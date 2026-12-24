import { afterAll, describe, expect, test } from 'bun:test'

import { buildStatic, CONFIG, exists, makeApp, page, read, removeApps, SERVER, TSCONFIG } from '@test/app'
import { build } from '@tsugo/core/build/build'
import { createApp } from '@tsugo/core/runtime/app'
import { prepare } from '@tsugo/core/build/prepare'

afterAll(removeApps)

const OFF = CONFIG.replace('})', ', seo: false })')
const PNG = await new Bun.Image(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')).resize(1200, 630).png().bytes()

const view = (body: string, more = '') => `${more}\nexport default () => <>${body}</>`

async function headOf(files: Record<string, string>, name = 'index.html') {
  const root = await makeApp(files)

  await buildStatic(root)

  return (await read(root, `out/${name}`)).split('</head>')[0]!
}

describe('the automatic tags', () => {
  test('come from the title, the description and the config', async () => {
    const root = await makeApp({ 'app/views/index.tsx': page('home'), 'app/views/about.tsx': view('<title>{`Cats & "dogs" $1`}</title><meta name="description" content={`All <b> about "them"`} />') })

    await Bun.write(`${root}/public/share.png`, PNG)
    await buildStatic(root)

    const head = await read(root, 'out/about.html')

    for (const tag of [
      '<link rel="canonical" href="https://example.com/about"/>',
      '<meta name="robots" content="max-image-preview:large, max-snippet:-1, max-video-preview:-1"/>',
      '<meta property="og:type" content="website"/>',
      '<meta property="og:site_name" content="Test"/>',
      '<meta property="og:url" content="https://example.com/about"/>',
      '<meta property="og:title" content="Cats &amp; &quot;dogs&quot; $1"/>',
      '<meta property="og:description" content="All &lt;b&gt; about &quot;them&quot;"/>',
      '<meta property="og:image" content="https://example.com/share.png"/>',
      '<meta property="og:image:width" content="1200"/>',
      '<meta property="og:image:height" content="630"/>',
      '<meta name="twitter:card" content="summary_large_image"/>',
    ]) {
      expect(head).toContain(tag)
    }

    expect(await read(root, 'out/404.html')).not.toContain('og:')
  })

  test('without an image or a title, there is no tag for them', async () => {
    const head = await headOf({ 'app/views/index.tsx': page('home') })

    expect(head).toContain('<meta name="twitter:card" content="summary"/>')
    expect(head).not.toMatch(/og:image|og:title|og:description/)
  })

  test('a tag of the page stays', async () => {
    const head = await headOf({ 'app/views/index.tsx': view('<link rel="canonical" href="https://other.com/" /><meta property="og:title" content="Mine" /><title>Home</title>') })

    expect(head.match(/rel="canonical"/g)).toHaveLength(1)
    expect(head).toContain('https://other.com/')
    expect(head.match(/og:title/g)).toHaveLength(1)
    expect(head).toContain('content="Mine"')
  })

  test('a content page has them, with its own image', async () => {
    const head = await headOf({ 'app/views/index.tsx': page('home'), 'content/guide.md': '---\ntitle: Guide\ndescription: How\nimage: /guide.png\n---\n\nText' }, 'guide.html')

    expect(head).toContain('og:title" content="Guide"')
    expect(head).toContain('og:image" content="https://example.com/guide.png"')
  })

  test('"seo: false" in the config turns them off', async () => {
    expect(await headOf({ 'tsugo.config.ts': OFF, 'app/views/index.tsx': view('<title>Home</title>') })).not.toMatch(/og:|canonical|robots/)
  })

  test('share.png must be an image', async () => {
    await expect(headOf({ 'app/views/index.tsx': page('home'), 'public/share.png': 'text' })).rejects.toThrow('public/share.png is not an image')
  })
})

describe('the export "seo" of a page', () => {
  const own = "export const seo = { title: 'Own', description: 'Text', image: 'https://cdn.com/a.png', type: 'article', canonical: '/main' }"

  test('replaces the title and the description, also with the automatic tags off', async () => {
    const head = await headOf({ 'tsugo.config.ts': OFF, 'app/views/index.tsx': view('<title>Old</title><meta name="description" content="Old" />', own) })

    expect(head.match(/<title>/g)).toHaveLength(1)
    expect(head).toContain('<title>Own</title>')
    expect(head).toContain('<meta name="description" content="Text"/>')
    expect(head).toContain('og:title" content="Own"')
    expect(head).toContain('og:type" content="article"')
    expect(head).toContain('og:image" content="https://cdn.com/a.png"')
    expect(head).toContain('rel="canonical" href="https://example.com/main"')
    expect(head).not.toMatch(/Old|og:image:width/)
  })

  test('a function receives the data of load', async () => {
    const head = await headOf({ 'app/views/index.tsx': view('', "export const load = async () => ({ name: 'Order 7' })\nexport const seo = ({ name }) => ({ title: name })") })

    expect(head).toContain('<title>Order 7</title>')
    expect(head).toContain('og:title" content="Order 7"')
  })

  test('false removes the tags of one page', async () => {
    expect(await headOf({ 'app/views/index.tsx': view('<title>Home</title>', 'export const seo = false') })).not.toMatch(/og:|canonical/)
  })

  test('"index: false" hides the page from search engines and from the sitemap', async () => {
    const root = await makeApp({ 'app/views/index.tsx': page('home'), 'app/views/secret.tsx': view('', 'export const seo = { index: false }'), 'app/views/old.tsx': view('<meta name="robots" content="noindex" />') })

    await buildStatic(root)

    const secret = await read(root, 'out/secret.html')

    expect(secret).toContain('<meta name="robots" content="noindex"/>')
    expect(secret).not.toContain('canonical')
    expect(await read(root, 'out/sitemap.xml')).toContain('example.com/<')
    expect(await read(root, 'out/sitemap.xml')).not.toMatch(/secret|old/)
  })

  test.each([
    ["{ titel: 'x' }", 'has no value "titel"'],
    ["() => ({ titel: 'x' })", 'has no value "titel"'],
    ["'text'", 'must be an object, a function, or false'],
  ])('refuses %s', async (value, message) => {
    await expect(headOf({ 'app/views/index.tsx': view('', `export const seo = ${value}`) })).rejects.toThrow(message)
  })
})

describe('an app with a server', () => {
  const files = {
    'tsconfig.json': TSCONFIG,
    'tsugo.config.ts': SERVER,
    'app/views/index.tsx': page('home'),
    'app/views/secret.tsx': view('', "import type { Seo } from '@tsugo/core'\nexport const seo: Seo = { index: false }"),
  }

  test('the build leaves a hidden page out of the sitemap, and writes compressed copies', async () => {
    const root = await makeApp({ ...files, 'public/large.txt': 'word '.repeat(1000), 'public/small.txt': 'word' })

    await build(root)

    expect(await read(root, 'out/public/sitemap.xml')).not.toContain('secret')
    expect(await exists(root, 'out/public/large.txt.br')).toBe(true)
    expect(await exists(root, 'out/public/large.txt.gz')).toBe(true)
    expect(await exists(root, 'out/public/small.txt.br')).toBe(false)
  })

  test('the build checks the types of "seo" and of the data that it receives', async () => {
    const wrong = await makeApp({ ...files, 'app/views/order.tsx': view('', "export const load = () => ({ size: 1 })\nexport const seo = ({ name }: { name: string }) => ({ title: name })") })

    await expect(build(wrong)).rejects.toThrow('app/views/order.tsx')

    const right = await makeApp({ ...files, 'app/views/order.tsx': view('', "import type { Page, Seo } from '@tsugo/core'\nexport const load = () => ({ size: 1 })\nexport const seo = ({ size }: Page<typeof load>): Seo => ({ title: String(size) })") })

    await build(right)
  })

  test('the canonical address has no query', async () => {
    const root = await makeApp({ 'tsugo.config.ts': SERVER, 'app/views/index.tsx': page('home') })
    const { routes, assets } = await prepare(root)

    const app = createApp({ routes, assets, settings: {}, deps: {}, url: 'https://example.com', onError: error => { throw error } })
    const html = await (await app.fetch(new Request('http://10.0.0.1/?from=mail'))).text()

    expect(html).toContain('rel="canonical" href="https://example.com/"')
  })
})
