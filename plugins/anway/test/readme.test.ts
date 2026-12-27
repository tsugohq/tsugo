import { afterAll, expect, test } from 'bun:test'

import { checkTypes } from '@tsugo/core/build/check'
import { prepare } from '@tsugo/core/build/prepare'

import { FILES, makeApp, removeApps } from '@test/app'

afterAll(removeApps)

test('the examples of the README compile', async () => {
  const text = await Bun.file(`${import.meta.dir}/../README.md`).text()
  const examples = Object.fromEntries([...text.matchAll(/```ts\n\/\/ (\S+)\n([^]*?)```/g)].map(([, name, code]) => [name!, code!]))

  expect(Object.keys(examples)).toHaveLength(8)

  const root = await makeApp({
    ...examples,
    'config/routes.ts': "import { routes } from '@tsugo/core'\n\nexport default routes(({ post }) => { post('/signup', 'signup') })",
    'app/deps/mailer.ts': `
      import { dep } from '@tsugo/core'

      export default dep({ start: () => ({ send: async (to: string, text: string) => void [to, text] }) })`,
  })

  await Promise.all(Object.keys(FILES).filter(name => name.startsWith('app/workers/') && !(name in examples)).map(name => Bun.file(`${root}/${name}`).delete()))

  await prepare(root)
  await checkTypes(root)
})
