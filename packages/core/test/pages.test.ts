import { afterAll, expect, spyOn, test } from 'bun:test'
import { join } from 'node:path'

import { createDev } from '@tsugo/core/adapters/dev'
import { prepare } from '@tsugo/core/build/prepare'
import { runRoutes } from '@tsugo/core/cli/routes'

import { type Files, makeApp, page, removeApps, writeFiles } from '@test/app'

afterAll(removeApps)

/** A plugin that makes a page for each line of a file: "/docs/api/users Users". */
const PLUGIN = `
  import { readFileSync } from 'node:fs'
  import { join } from 'node:path'

  const pageOf = (line: string) => {
    const [path, title] = line.split(' ')

    return { path, text: \`---\\ntitle: \${title}\\n---\\n\\n<Shout>{"\${title}"}</Shout>\\n\`, markdown: \`## All \${title}\\n\\nThe text of \${title}.\` }
  }

  export const lines = (file: string) => ({
    name: 'lines',
    components: [join(import.meta.dir, 'shout.tsx')],
    pages: { files: [file], make: (root: string) => readFileSync(join(root, file), 'utf8').trim().split('\\n').map(pageOf) },
  })`

const FILES: Files = {
  'plugin.ts': PLUGIN,
  'shout.tsx': 'export const Shout = ({ children }: { children: string }) => <b>{children.toUpperCase()}</b>',
  'tsugo.config.ts': "import { lines } from './plugin'\n\nexport default { name: 'My app', url: 'https://example.com', output: 'server', plugins: [lines('api/lines.txt'), lines('more.txt')] }",
  'api/lines.txt': '/api/users Users\n/api/orders Orders',
  'more.txt': '/more More',
  'app/views/index.tsx': page('home'),
  'content/api/orders.md': '# Own orders\n\nThe page of the app.',
  'content/start.md': '# Start',
}

test('a plugin makes pages, and a page of the app with the same address replaces one', async () => {
  const root = await makeApp(FILES)
  const { routes, extras } = await prepare(root)
  const users = routes.content.find(({ path }) => path === '/api/users')!

  expect(routes.content.map(({ path, file }) => [path, file])).toEqual([['/more', null], ['/start', 'content/start.md'], ['/api/orders', 'content/api/orders.md'], ['/api/users', null]])
  expect(users.sections).toMatchObject([{ depth: 0 }, { id: 'all-users', title: 'All Users', depth: 2, text: 'The text of Users.' }])
  expect(extras['llms.txt']).toContain('[Users](https://example.com/api/users)')
  expect(extras['llms-full.txt']).toContain('# Users\n\n## All Users\n\nThe text of Users.')
  expect(extras['llms-full.txt']).not.toContain('Shout')

  const log = spyOn(console, 'log').mockImplementation(() => {})

  await runRoutes(root)

  expect(log.mock.calls.flat().join('\n')).toContain('/api/users')

  log.mockRestore()
})

test('dev makes the pages again when a file of the plugin changes, also after an error', async () => {
  const root = await makeApp(FILES)
  const events: Array<{ file?: string }> = []
  const dev = await createDev(root, event => events.push(event))
  const read = async (path: string) => (await dev.fetch(new Request(`http://localhost${path}`))).text()

  const change = async (text: string) => {
    const count = events.length

    await writeFiles(root, { 'api/lines.txt': text })

    while (!events.slice(count).some(({ file }) => file === 'api/lines.txt')) await Bun.sleep(5)
  }

  expect(await read('/api/users')).toContain('<b>USERS</b>')

  await change('no-slash Bad')

  expect(await read('/api/users')).toContain('The plugin &quot;lines&quot; makes a page at &quot;no-slash&quot;, and that is not a valid address')

  await change('/api/people People')

  expect(await read('/api/people')).toContain('<b>PEOPLE</b>')

  await dev.close()
})

test('a hook protects a page of a plugin, and then no public file has its text', async () => {
  const root = await makeApp({ ...FILES, 'app/hooks/more.ts': 'export const before = [{ action: () => new Response(null, { status: 401 }) }]' })
  const { guarded, extras } = await prepare(root)

  expect(guarded).toEqual(['/more'])
  expect(extras['llms-full.txt']).not.toContain('More')
})

test('two plugins cannot make the same page', async () => {
  const root = await makeApp({ ...FILES, 'more.txt': '/api/users Again' })

  expect(prepare(root)).rejects.toThrow('Two "lines" plugins make the page /api/users. Give each one a different address in tsugo.config.ts.')

  await writeFiles(root, { 'tsugo.config.ts': "import { lines } from './plugin'\n\nexport default { name: 'My app', url: 'https://example.com', output: 'server', plugins: [lines('api/lines.txt'), { ...lines('more.txt'), name: 'other' }] }" })

  expect(prepare(root)).rejects.toThrow('The plugins "lines" and "other" make the page /api/users.')
  expect(await Bun.file(join(root, 'more.txt')).text()).toBe('/api/users Again')
})
