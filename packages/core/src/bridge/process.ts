import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { type Line, openLine } from '@tsugo/core/bridge/post'
import { GoSocket } from '@tsugo/core/bridge/socket'
import type { GoSend, ToApp } from '@tsugo/core/bridge/types'
import { environmentName } from '@tsugo/core/config/environment'
import { TsugoError } from '@tsugo/core/errors'
import type { Cookies, SealedCookies } from '@tsugo/core/runtime/cookies'
import type { Inside } from '@tsugo/core/runtime/embedded'
import { keepPerson } from '@tsugo/core/runtime/person'

/** Milliseconds. An initializer of the app has no limit, as in TypeScript: it can read a large file. */
const START_TIME = 10_000

export type Bridge = {
  /** Starts the program now, and not with the first request. */
  start: () => Promise<void>
  send: GoSend

  /** The function that gets the messages of the Go program to a plugin. */
  receive: (plugin: string, get: Receive) => void
  close: () => Promise<void>
}

type Receive = (message: unknown) => void

/** A request that waits for its answer from Go. */
type Call = { toApp?: ToApp; cookies?: Cookies; asPerson: ReturnType<typeof keepPerson> }

type App = { calls: Map<string, Call>; receivers: Map<string, Receive> }

type Program = { line: Line; stopped: Promise<void>; stop: () => Promise<void> }

/** Nobody received the request, so it is safe to send it again. */
const NOT_SENT = new Set(['ECONNREFUSED', 'ENOENT', 'EAGAIN', 'FailedToOpenSocket'])

/** Milliseconds before a new try. */
const PAUSE = 5

/** Milliseconds. A connection that breaks often says that the program died, and its end arrives a moment later. */
const END_TIME = 100

/** The path of the Go program, or its files in the executable. */
export type GoProgram = string | Record<string, Inside>

/** Runs the Go program next to this one. If it stops, the next request starts it again. */
export function createBridge(binary: GoProgram, env: Record<string, string | undefined>): Bridge {
  let current: Promise<Program> | undefined
  let closed = false

  /** The Go function knows only the key of its request. The cookie of the user stays here. */
  const app: App = { calls: new Map(), receivers: new Map() }

  function open(): Promise<Program> {
    if (closed) return Promise.reject(new Error('The Go program is closed'))

    if (current) return current

    // An old program that ends late must not remove a new one.
    const forget = () => {
      if (current === program) current = undefined
    }

    const program = startProgram(binary, env, app, forget).catch(error => {
      forget()

      throw error
    })

    current = program

    return program
  }

  return {
    start: async () => void (await open()),

    async send(name, body, signal, { toApp, cookies, isSocket } = {}) {
      const key = crypto.randomUUID()
      const end = () => void app.calls.delete(key)

      app.calls.set(key, { toApp, cookies, asPerson: keepPerson() })

      const isText = typeof body === 'string'
      const headers = { 'x-tsugo-action': name, 'x-tsugo-call': key, ...(!isText && { 'content-type': body.type }) }
      const limit = Date.now() + START_TIME

      const post = async (): Promise<Response> => {
        const program = await open()

        try {
          return await program.line.post(headers, isText ? body : body.bytes, signal, isSocket)
        } catch (error) {
          if (signal.aborted) throw error

          // Perhaps the function already did its work, so nobody sends it again. The next request must find a new program.
          if (Date.now() > limit || !NOT_SENT.has((error as { code?: string }).code ?? '')) {
            await Promise.race([program.stopped, Bun.sleep(END_TIME)])

            throw error
          }

          // The program died a moment ago, and then a new one starts. Or too many requests came at the same moment, and it lives.
          await Promise.race([program.stopped, Bun.sleep(PAUSE)])

          return post()
        }
      }

      try {
        const response = await post()

        if (response instanceof GoSocket) {
          void response.ended.then(end)

          return response
        }

        if (response.headers.has('x-tsugo-response') && response.body) return new Response(withEnd(response.body, end), response)

        end()

        return response
      } catch (error) {
        end()

        throw error
      }
    },

    receive: (plugin, get) => void app.receivers.set(plugin, get),

    async close() {
      closed = true

      const program = await current?.catch(() => undefined)

      await program?.stop()
    },
  }
}

/** The same stream, and "onEnd" when it is complete, or when the reader stops. */
function withEnd(body: ReadableStream<Uint8Array>, onEnd: () => void): ReadableStream<Uint8Array> {
  const reader = body.getReader()

  return new ReadableStream({
    async pull(stream) {
      try {
        const { done, value } = await reader.read()

        if (!done) return stream.enqueue(value)

        onEnd()
        stream.close()
      } catch (error) {
        onEnd()
        stream.error(error)
      }
    },

    cancel(reason) {
      onEnd()

      return reader.cancel(reason)
    },
  })
}

/** Receives the requests of c.HTTP to the actions of the app, the messages to a plugin, and the questions about a cookie. */
function openApp(socket: string, { calls, receivers }: App) {
  return Bun.serve({
    unix: socket,
    idleTimeout: 0,

    async fetch(request) {
      const call = calls.get(request.headers.get('x-tsugo-call') ?? '')
      const plugin = request.headers.get('x-tsugo-plugin')

      if (plugin) return receive(plugin, await request.json(), call)

      const jar = request.headers.get('x-tsugo-cookie')

      if (jar) return cookieOf(call?.cookies?.[jar as 'signed' | 'encrypted'], await request.text())

      const toApp = call?.toApp

      if (!toApp) return Response.json({ errors: { input: ['The request of this function already ended'] } }, { status: 410 })

      const { pathname, search } = new URL(request.url)
      const headers = new Headers(request.headers)

      for (const name of ['x-tsugo-call', 'connection', 'transfer-encoding']) headers.delete(name)

      // Without a name in the options of Go, the action receives the host of the user.
      if (headers.get('host') === 'app') headers.delete('host')

      return call.asPerson(() => toApp(pathname + search, { method: request.method, headers, body: request.body, signal: request.signal }))
    },

    error: () => Response.json({ errors: {} }, { status: 500 }),
  })

  /** A message can also come after the answer, from a goroutine. Then nobody knows the person. */
  function receive(plugin: string, message: unknown, call?: Call): Response {
    const get = receivers.get(plugin)

    if (!get) return new Response(`the app does not have the plugin in tsugo.config.ts`, { status: 404 })

    if (call) call.asPerson(() => get(message))
    else get(message)

    return new Response(null, { status: 204 })
  }
}

/** The key of the cookies stays in this process, so Go asks for the content. */
function cookieOf(jar: SealedCookies | undefined, name: string): Response {
  const value = jar?.get(name)

  return value === undefined ? new Response(null, { status: 404 }) : Response.json(value)
}

/** A system runs a program only from the disk, so the one in the executable goes there first. Gives its path. */
async function writeProgram(files: Record<string, Inside>, folder: string): Promise<string> {
  const program = join(folder, 'actions')

  for (const [name, { path }] of Object.entries(files)) await Bun.write(join(folder, name), Bun.file(path))

  chmodSync(program, 0o700)

  return program
}

function spawnProgram(binary: string, env: Record<string, string | undefined>, isInside: boolean) {
  try {
    return Bun.spawn([binary], { env, stdin: 'pipe', stdout: 'inherit', stderr: 'inherit' })
  } catch (error) {
    if (!isInside || (error as { code?: string }).code !== 'EACCES') throw error

    throw new TsugoError(`The system does not permit a program in ${tmpdir()}, and the Go program of the executable must run there. Give another folder with TMPDIR`)
  }
}

async function startProgram(program: GoProgram, env: Record<string, string | undefined>, parts: App, onStop: () => void): Promise<Program> {
  // Only this user can open the folder, and so the socket.
  const folder = mkdtempSync(join(tmpdir(), 'tsugo-'))
  const socket = join(folder, 's')
  const appSocket = join(folder, 'app')
  const isInside = typeof program !== 'string'
  const own = join(folder, 'go')
  const app = openApp(appSocket, parts)

  const clean = () => {
    void app.stop(true)
    rmSync(folder, { recursive: true, force: true })
  }

  // The Go program does not need the keys of the sessions.
  const values = { ...env, SESSION_SECRET: undefined, SESSION_SECRET_OLD: undefined, TSUGO_ENV: env.TSUGO_ENV || environmentName(), TSUGO_SOCKET: socket, TSUGO_APP_SOCKET: appSocket }

  const child = await (async () => spawnProgram(isInside ? await writeProgram(program, own) : program, values, isInside))().catch(error => {
    clean()

    throw error
  })

  const line = openLine(socket)
  let problem = ''

  const stopped = child.exited.then(() => {
    problem = textOf(`${socket}.error`)

    line.close()
    clean()
    onStop()
  })

  const started = Date.now()
  let isAlive = false

  while (!existsSync(socket)) {
    if (child.exitCode !== null || child.signalCode !== null) {
      await stopped

      throw problem ? new TsugoError(problem) : new Error(`The Go program stopped when it started (code ${child.exitCode ?? child.signalCode})`)
    }

    // The program makes this file first, and then runs the initializers.
    isAlive ||= existsSync(`${socket}.new`)

    const time = Date.now() - started

    if (!isAlive && time > START_TIME) {
      child.kill('SIGKILL')

      throw new Error(`The Go program did not start in ${START_TIME / 1000} seconds`)
    }

    await Bun.sleep(time < 1000 ? 1 : 20)
  }

  // The system has the program in its memory now, and a server that dies leaves no copy behind.
  if (isInside) rmSync(own, { recursive: true, force: true })

  return {
    line,
    stopped,

    // It stops when this pipe closes, so it also stops when this process dies.
    async stop() {
      child.stdin.end()

      await stopped
    },
  }
}

function textOf(file: string): string {
  return existsSync(file) ? readFileSync(file, 'utf8') : ''
}
