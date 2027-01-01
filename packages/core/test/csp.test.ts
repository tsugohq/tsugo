import { afterAll, expect, test } from 'bun:test'
import { join } from 'node:path'

import { createDev } from '@tsugo/core/adapters/dev'
import { createPreview } from '@tsugo/core/adapters/preview'
import { createServer } from '@tsugo/core/adapters/server'
import { prepare } from '@tsugo/core/build/prepare'
import { parseConfig } from '@tsugo/core/config/load'
import { CSP_HEADER, policyOf } from '@tsugo/core/runtime/csp'

import { buildStatic, CONFIG, type Files, makeApp, page, read, removeApps, SECRET, SERVER } from '@test/app'

afterAll(removeApps)

const configOf = (csp: unknown, scripts?: string[]) => parseConfig({ name: 'A', url: 'https://a.com', csp, plugins: scripts ? [{ name: 'p', scripts }] : [] })
const policy = (csp: unknown, env = {}, scripts?: string[]) => policyOf(configOf(csp, scripts), env)
const rule = (text: string | undefined, name: string) => text?.split('; ').find(part => part.startsWith(`${name} `))

const withCsp = (config: string, csp = 'true') => config.replace('defineConfig }', 'defineConfig, env }').replace('})', `, csp: ${csp} })`)

test('the app chooses, and "true" permits only the site itself', () => {
  expect(policy(undefined)).toBeUndefined()
  expect(policy(false)).toBeUndefined()

  expect(policy(true)).toBe(
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'; worker-src 'self'; style-src-attr 'unsafe-inline'",
  )
})

test('a value can be a text, a variable, or a list of both', () => {
  const text = policy(
    { scripts: { env: 'CSP_SCRIPT_SRC' }, connect: ['https://api.a.com', { env: 'CSP_CONNECT_SRC' }], images: 'https://*.a.com, https://a.com/i/', frames: { env: 'NOT_THERE' }, fonts: { env: 'EMPTY' } },
    { CSP_SCRIPT_SRC: " https://one.com, ,https://two.com:8443,, 'self', https://one.com, ", CSP_CONNECT_SRC: 'wss://a.com', EMPTY: ' , ' },
  )

  expect(rule(text, 'script-src')).toBe("script-src 'self' https://one.com https://two.com:8443")
  expect(rule(text, 'connect-src')).toBe("connect-src 'self' https://api.a.com wss://a.com")
  expect(rule(text, 'img-src')).toBe("img-src 'self' data: blob: https://*.a.com https://a.com/i/")
  expect(rule(text, 'frame-src')).toBe("frame-src 'self'")
  expect(rule(text, 'font-src')).toBe("font-src 'self' data:")
})

test.each(["https://a.com; script-src *", 'https://a.com https://b.com', 'https://a.com\nx: y', 'self', "'none'", 'javascript', "https://a.com/'x'"])('the value %j stops the app', value => {
  expect(() => policy({ scripts: { env: 'CSP_SCRIPT_SRC' } }, { CSP_SCRIPT_SRC: value })).toThrow('CSP_SCRIPT_SRC (csp.scripts) has the value')
  expect(() => policy({ images: value })).toThrow('csp.images has the value')
})

test.each(['cdn.a.com', '*.a.com', 'localhost:3001', 'http://localhost:*', 'https:', "'unsafe-eval'", "'sha256-abc+/='", '*'])('the value %s is good', value => {
  expect(rule(policy({ scripts: value }), 'script-src')).toBe(`script-src 'self' ${value}`)
})

test('a field with a wrong name stops the config', () => {
  expect(() => configOf({ script: 'https://a.com' })).toThrow('csp')
})

test('the scripts of a plugin have a hash, which "unsafe-inline" would turn off', () => {
  const hash = "'sha256-bhHHL3z2vDgxUt0W3dWQOrprscmda2Y5pLsLg4GF+pI='"

  expect(rule(policy(true, {}, ['alert(1)']), 'script-src')).toBe(`script-src 'self' ${hash}`)
  expect(rule(policy({ scripts: "'unsafe-inline'" }, {}, ['alert(1)']), 'script-src')).toBe("script-src 'self' 'unsafe-inline'")
})

test('the addresses of a plugin go next to those of the app', () => {
  const config = parseConfig({ name: 'A', url: 'https://a.com', csp: { connect: 'https://api.a.com' }, plugins: [{ name: 'p', connect: ['https://sandbox.a.com'] }] })

  expect(rule(policyOf(config, {}), 'connect-src')).toBe("connect-src 'self' https://api.a.com https://sandbox.a.com")
})

const files: Files = {
  'app/views/index.tsx': page('home'),
  'public/a.svg': '<svg xmlns="http://www.w3.org/2000/svg" />',
  'public/a.css': 'body {}',
}

async function serve(csp: string | undefined, env = {}) {
  const root = await makeApp({
    ...files,
    'tsugo.config.ts': csp ? withCsp(SERVER, csp) : SERVER,
    'app/actions/data.ts': 'export default () => ({ ok: true })',
    'app/actions/own.ts': 'export default () => new Response("<p>own</p>", { headers: { "content-type": "text/html", "content-security-policy": "default-src *" } })',
    'app/actions/bad.ts': 'export default () => { throw new Error("no") }',
  })

  const { config, manifest, assets, entry } = await prepare(root)
  const { modules } = await import(entry)
  const server = await createServer({ modules, manifest, assets, config: JSON.parse(JSON.stringify(config)) }, root, { SESSION_SECRET: SECRET, ...env })

  return (path: string, headers = {}) => server.fetch(new Request(`https://example.com${path}`, { headers }))
}

test('a server puts the policy on pages and SVG files, and not on data', async () => {
  const ask = await serve('{ scripts: env("CSP_SCRIPT_SRC") }', { CSP_SCRIPT_SRC: 'https://one.com' })
  const of = async (path: string, headers: Record<string, string> = { accept: 'text/html' }) => (await ask(path, headers)).headers.get(CSP_HEADER)

  for (const path of ['/', '/nothing', '/a.svg']) expect(await of(path)).toContain("script-src 'self' https://one.com;")

  expect(await of('/bad', { accept: 'text/html' })).toContain('https://one.com')
  expect(await of('/data')).toBeNull()
  expect(await of('/a.css')).toBeNull()
  expect(await of('/own')).toBe('default-src *')
})

test('another policy gives another ETag, and without "csp" there is no header', async () => {
  const [one, two, none] = await Promise.all([serve('{ scripts: env("S") }', { S: 'https://one.com' }), serve('{ scripts: env("S") }', { S: 'https://two.com' }), serve(undefined)])
  const etag = (await one('/')).headers.get('etag')!

  expect((await one('/', { 'if-none-match': etag })).status).toBe(304)
  expect((await two('/', { 'if-none-match': etag })).status).toBe(200)
  expect((await none('/')).headers.has(CSP_HEADER)).toBe(false)
})

test('a static site has the policy in _headers, and the preview sends it', async () => {
  const root = await makeApp({ ...files, 'tsugo.config.ts': withCsp(CONFIG) })

  await buildStatic(root)

  expect(await read(root, 'out/_headers')).toContain("/*\n  x-content-type-options: nosniff\n  referrer-policy: strict-origin-when-cross-origin\n  content-security-policy: default-src 'self';")

  const preview = await createPreview(root)

  for (const path of ['/', '/nothing']) expect((await preview(new Request(`http://localhost${path}`))).headers.get(CSP_HEADER)).toBe(policy(true)!)
})

test('a static build stops when the policy would not arrive', async () => {
  const own = (text: string) => makeApp({ ...files, 'tsugo.config.ts': withCsp(CONFIG), 'public/_headers': text })
  const long = await makeApp({ ...files, 'tsugo.config.ts': withCsp(CONFIG, `{ images: Array.from({ length: 100 }, (_, i) => 'https://' + i + '.example.com') }`) })

  await expect(buildStatic(await own('/*\n  X-A: 1\n'))).rejects.toThrow("Content-Security-Policy: default-src 'self'")
  await expect(buildStatic(long)).rejects.toThrow('Cloudflare accepts 2000')

  await buildStatic(await own("/*\n  Content-Security-Policy: default-src 'none'\n"))
})

test('dev sends the policy too', async () => {
  const root = await makeApp({ ...files, 'tsugo.config.ts': withCsp(CONFIG) })
  const dev = await createDev(root, () => {})

  try {
    for (const path of ['/', '/a.svg']) expect((await dev.fetch(new Request(`http://localhost${path}`))).headers.get(CSP_HEADER)).toBe(policy(true)!)
  } finally {
    await dev.close()
  }

  expect(await Bun.file(join(root, 'out')).exists()).toBe(false)
})
