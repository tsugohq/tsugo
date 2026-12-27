import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { type Line, openLine } from '@tsugo/core/bridge/post'

const folder = mkdtempSync(join(tmpdir(), 'tsugo-post-'))
const open: Array<{ server: Server; line: Line }> = []

afterAll(() => {
  for (const { server, line } of open) {
    line.close()
    server.closeAllConnections()
    server.close()
  }

  rmSync(folder, { recursive: true, force: true })
})

async function lineTo(answer: (response: ServerResponse) => unknown) {
  const socket = join(folder, `${open.length}.sock`)
  const server = createServer((_, response) => void answer(response))
  const line = openLine(socket)

  open.push({ server, line })

  await new Promise<void>(resolve => server.listen(socket, resolve))

  return (signal = new AbortController().signal) => line.post({}, 'a', signal)
}

test('keeps two headers with the same name, and an answer without a body', async () => {
  const post = await lineTo(response => response.writeHead(204, [['set-cookie', 'a=1'], ['set-cookie', 'b=2']] as never).end())
  const response = await post()

  expect([response.status, response.body, response.headers.getSetCookie()]).toEqual([204, null, ['a=1', 'b=2']])
})

test('an answer that stops in the middle is an error, and not a short answer', async () => {
  const post = await lineTo(response => {
    response.write('half')
    setTimeout(() => response.destroy(), 10)
  })

  const response = await post()

  await expect(response.text()).rejects.toThrow()
})

test('a slow reader makes the program wait, and gets everything', async () => {
  const size = 20 * 1024 * 1024
  let written = 0

  const post = await lineTo(async response => {
    for (; written < size; written += 65536) {
      if (!response.write(Buffer.alloc(65536))) await new Promise(resolve => response.once('drain', resolve))
    }

    response.end()
  })

  const response = await post()

  await Bun.sleep(100)

  expect(written).toBeLessThan(size)
  expect((await response.arrayBuffer()).byteLength).toBe(size)
})

test('the program knows when the browser leaves, before and in the middle of the answer', async () => {
  const left = Promise.withResolvers<void>()

  const waiting = await lineTo(() => {})
  const early = new AbortController()
  const answer = waiting(early.signal)

  early.abort(new Error('gone'))

  await expect(answer).rejects.toThrow('gone')

  const talking = await lineTo(response => {
    response.write('a')
    response.on('close', left.resolve)
  })

  const reader = (await talking()).body!.getReader()

  await reader.read()
  await reader.cancel()
  await left.promise

  const late = new AbortController()
  const response = await talking(late.signal)

  late.abort(new Error('gone'))

  await expect(response.text()).rejects.toThrow('gone')
})
