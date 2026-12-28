export const UPGRADE = { 'connection': 'Upgrade', 'upgrade': 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': btoa('0123456789abcdef') }

/** Opens a WebSocket. "next" gives what arrives, one by one. */
export async function connect(address: URL, headers: Record<string, string> = {}) {
  const socket = new WebSocket(address.href.replace('http', 'ws'), { headers } as never)
  const got: unknown[] = []
  const waiting: Array<(value: unknown) => void> = []
  const { promise: closed, resolve } = Promise.withResolvers<{ code: number; reason: string }>()

  socket.binaryType = 'arraybuffer'

  socket.addEventListener('message', ({ data }) => {
    const next = waiting.shift()

    if (next) next(data)
    else got.push(data)
  })

  socket.addEventListener('close', ({ code, reason }) => resolve({ code, reason }))

  await Promise.race([closed, new Promise(done => socket.addEventListener('open', done))])

  const next = () => (got.length ? Promise.resolve(got.shift()) : new Promise(done => waiting.push(done)))

  return { socket, closed, next }
}
