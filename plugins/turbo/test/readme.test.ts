import { afterAll, expect, test } from 'bun:test'

import { prepare } from '@tsugo/core/build/prepare'
import { checkTypes } from '@tsugo/core/build/check'

import { FILES, makeApp, removeApps } from '@test/app'

afterAll(removeApps)

test('the examples of the README compile', async () => {
  const text = await Bun.file(`${import.meta.dir}/../README.md`).text()
  const files = Object.fromEntries([...text.matchAll(/```tsx?\n\/\/ (\S+)\n([^]*?)```/g)].map(([, name, code]) => [name!, code!]))

  const root = await makeApp({
    ...files,
    'app/models/order.ts': 'export const findOrders = async (text: string) => [{ id: 1, name: text }]',
    'app/models/message.ts': `
      type Message = { id: string; text: string }
      export const listMessages = async (): Promise<Message[]> => []
      export const findMessage = async (id: string): Promise<Message | undefined> => ({ id, text: '' })
      export const createMessage = async (text: string): Promise<Message> => ({ id: '1', text })
      export const updateMessage = async (id: string, text: string) => void [id, text]`,
  })

  await Promise.all(Object.keys(FILES).filter(name => name.startsWith('app/') && !(name in files)).map(name => Bun.file(`${root}/${name}`).delete()))

  expect(Object.keys(files)).toHaveLength(11)

  await prepare(root)
  await checkTypes(root)
})
