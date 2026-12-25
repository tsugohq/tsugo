import { afterAll, expect, test } from 'bun:test'

import { prepare } from '@tsugo/core/build/prepare'
import { checkTypes } from '@tsugo/core/build/check'

import { type Files, FILES, makeApp, removeApps } from '@test/app'

afterAll(removeApps)

test('the examples of the README compile', async () => {
  const text = await Bun.file(`${import.meta.dir}/../README.md`).text()
  const examples = [...text.matchAll(/```tsx?\n\/\/ (\S+)\n([^]*?)```/g)].map(([, name, code]) => [name!, code!] as const)

  // Some examples change a file of an earlier one, and each version must compile.
  const versionsOf = Object.groupBy(examples, ([name]) => name)
  const most = Math.max(...Object.values(versionsOf).map(list => list!.length))
  const versions = Array.from({ length: most }, (_, i) => Object.fromEntries(Object.values(versionsOf).map(list => list![Math.min(i, list!.length - 1)]!)))

  expect(examples).toHaveLength(22)

  for (const files of versions) await compile(files)
})

async function compile(files: Files) {

  const root = await makeApp({
    ...files,
    'app/session.d.ts': 'declare namespace Tsugo { interface Session { team: string } }',
    'app/models/order.ts': 'export const findOrders = async (text: string) => [{ id: 1, name: text }]',
    'app/models/sale.ts': 'export const salesOf = async (team?: string) => team ? 1 : 0; export const createSale = async (team: string | undefined, price: number) => void [team, price]',
    'app/models/stock.ts': 'export const countStock = async () => 1',
    'app/models/message.ts': `
      type Message = { id: string; text: string }
      export const listMessages = async (): Promise<Message[]> => []
      export const findMessage = async (id: string): Promise<Message | undefined> => ({ id, text: '' })
      export const createMessage = async (text: string): Promise<Message> => ({ id: '1', text })
      export const updateMessage = async (id: string, text: string) => void [id, text]`,
  })

  await Promise.all(Object.keys(FILES).filter(name => name.startsWith('app/') && !(name in files)).map(name => Bun.file(`${root}/${name}`).delete()))

  await prepare(root)
  await checkTypes(root)
}
