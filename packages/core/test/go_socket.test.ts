import { afterAll, expect, spyOn, test } from 'bun:test'
import { join } from 'node:path'

import { openServer } from '@tsugo/core/adapters/server'
import { checkTypes } from '@tsugo/core/build/check'
import { prepare } from '@tsugo/core/build/prepare'

import { type Files, makeGoApp, page, removeApps, routesFile, SECRET, TSCONFIG } from '@test/app'
import { connect, UPGRADE } from '@test/ws'

afterAll(removeApps)

const FILES: Files = {
  'tsconfig.json': TSCONFIG,
  'tsugo.config.ts': "import { defineConfig } from '@tsugo/core'\n\nexport default defineConfig({ name: 'Test', url: 'http://localhost', output: 'server' })",
  'app/session.d.ts': 'export {}\n\ndeclare global { namespace Tsugo { interface Session { id: string } } }',
  'app/views/index.tsx': page('home'),
  'config/routes.ts': routesFile("post('/in/:id', 'in')", "get('/rooms/:room/ws', 'rooms/ws')"),
  'app/actions/in.ts': "import type { Action } from '@tsugo/core'\n\nexport default ({ session, params }: Action) => { session.set('id', params.id!); return { ok: true } }",
  'app/actions/rooms/me.ts': "import type { Action } from '@tsugo/core'\n\nexport default ({ user }: Action & { user: { id: string } }) => 'you are ' + user.id",

  // Hooks are in TypeScript, for the two languages.
  'app/hooks/rooms.ts': `
    import type { Context } from '@tsugo/core'
    type User = { user: { id: string } }
    const signedIn = ({ session }: Context) => { const id = session.get('id'); return id ? { user: { id, password: 'HIDDEN' } } : new Response(null, { status: 401 }) }
    const isMember = ({ user, params }: Context & User) => (params.room && params.room !== 'of-' + user.id ? new Response(null, { status: 403 }) : undefined)
    const isFull = ({ query }: Context) => (query.has('full') ? new Response(null, { status: 503 }) : undefined)
    export const before = [{ action: signedIn }, { action: isMember }]
    export const after = [{ action: isFull }]`,

  'app/actions/rooms/ws.go': `package rooms

import (
	"errors"
	"fmt"
	"os"
	"slices"

	"go.tsugo.dev/sdk"
)

type WsContext struct {
	User struct {
		ID string \`json:"id"\`
	} \`json:"user"\`
}

func note(text string) {
	file, _ := os.OpenFile(os.Getenv("NOTES"), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)

	defer file.Close()

	fmt.Fprintln(file, text)
}

func Ws(c *tsugo.Ctx[WsContext], _ tsugo.None) (*tsugo.Socket, error) {
	id := c.Values.User.ID

	note("asked " + id)
	c.Response.Header.Set("X-Room", id)

	return tsugo.NewSocket(func(conn *tsugo.Connection) tsugo.Handlers {
		count := 0

		_ = conn.Send(tsugo.Message{Text: "hi " + id})

		return tsugo.Handlers{
			Message: func(message tsugo.Message) error {
				count++

				switch message.Text {
				case "me":
					me, err := c.HTTP.Get[string]("/rooms/me")

					if err != nil {
						return err
					}

					return conn.Send(tsugo.Message{Text: me})

				case "end":
					conn.Close(4001, "the end")

					return nil

				case "fail":
					return errors.New("broken room")

				case "die":
					os.Exit(3)
				}

				if message.Bytes != nil {
					slices.Reverse(message.Bytes)

					return conn.Send(message)
				}

				return conn.Send(tsugo.Message{Text: fmt.Sprint(count, " ", message.Text)})
			},

			Close: func() { note(fmt.Sprint("closed ", id, " ", count, " ", c.Err())) },
		}
	}), nil
}
`,
}

test('a Go action opens a WebSocket, with the same hooks and the same rules as in TypeScript', async () => {
  const log = spyOn(console, 'log').mockImplementation(() => {})
  const error = spyOn(console, 'error').mockImplementation(() => {})

  const root = await makeGoApp(FILES)
  const { config, manifest, assets, entry, go } = await prepare(root)
  const { modules } = await import(entry)
  const notes = join(root, 'notes')
  const env = { ...process.env, SESSION_SECRET: SECRET, PORT: '0', HOST: '127.0.0.1', NOTES: notes }

  await checkTypes(root)

  const { url, close } = await openServer({ modules, manifest, config, assets, go: go!.routes }, join(root, '.tsugo/go'), env)
  const at = (path: string) => new URL(path, url)
  const signIn = async (id: string) => (await fetch(at(`/in/${id}`), { method: 'POST' })).headers.get('set-cookie')!.split(';')[0]!
  const [ana, bia] = await Promise.all([signIn('ana'), signIn('bia')])
  const statusOf = async (path: string, headers = {}) => (await fetch(at(path), { headers: { ...UPGRADE, ...headers } })).status
  const written = async () => (await Bun.file(notes).text().catch(() => '')).split('\n').filter(Boolean)

  // The hooks refuse it before Go.
  expect(await statusOf('/rooms/of-ana/ws')).toBe(401)
  expect(await statusOf('/rooms/of-bia/ws', { cookie: ana })).toBe(403)
  expect(await statusOf('/rooms/of-ana/ws', { cookie: ana, origin: 'https://evil.com' })).toBe(403)
  expect(await written()).toEqual([])

  // Here the action ran, and the connection does not open.
  const plain = await fetch(at('/rooms/of-ana/ws'), { headers: { cookie: ana } })

  expect([plain.status, plain.headers.get('upgrade'), plain.headers.get('x-room')]).toEqual([426, 'websocket', 'ana'])
  expect(await statusOf('/rooms/of-ana/ws?full', { cookie: ana })).toBe(503)
  expect(await statusOf('/rooms/of-ana/ws', { 'cookie': ana, 'sec-websocket-key': '' })).toBe(400)
  expect(await written()).toEqual(['asked ana', 'asked ana', 'asked ana'])

  const [one, two] = await Promise.all([connect(at('/rooms/of-ana/ws'), { cookie: ana }), connect(at('/rooms/of-bia/ws'), { cookie: bia })])

  expect([await one.next(), await two.next()]).toEqual(['hi ana', 'hi bia'])

  // Each connection has its own variables, and the messages keep their order.
  for (const text of ['a', 'olá', '']) one.socket.send(text)

  two.socket.send('a')

  expect([await one.next(), await one.next(), await one.next(), await two.next()]).toEqual(['1 a', '2 olá', '3 ', '1 a'])

  two.socket.send(new Uint8Array(900_000).fill(7).with(0, 1))

  const bytes = new Uint8Array(await two.next() as ArrayBuffer)

  expect([bytes.length, bytes[0], bytes.at(-1)]).toEqual([900_000, 7, 1])

  // The action is over, and c.HTTP still is the same person. A string in Go is the text of the answer, here JSON.
  one.socket.send('me')

  expect(await one.next()).toBe('"you are ana"')

  one.socket.send('end')

  expect(await one.closed).toEqual({ code: 4001, reason: 'the end' })
  expect(error).not.toHaveBeenCalled()

  const failing = await connect(at('/rooms/of-ana/ws'), { cookie: ana })

  failing.socket.send('fail')

  expect((await failing.closed).code).toBe(1011)
  expect(String(error.mock.calls[0])).toMatch(/GET \/rooms\/of-ana\/ws id=[\s\S]*GET \/rooms\/:room\/ws \(Go\): broken room/)

  // The program dies, and the next connection starts it again.
  const dying = await connect(at('/rooms/of-ana/ws'), { cookie: ana })

  dying.socket.send('die')

  expect([(await dying.closed).code, (await two.closed).code]).toEqual([1011, 1011])
  expect(String(error.mock.calls.at(-1))).toContain('the program stopped')

  const last = await connect(at('/rooms/of-ana/ws'), { cookie: ana })

  expect(await last.next()).toBe('hi ana')

  // The stop waits for "Close".
  await close()

  expect((await last.closed).code).toBe(1001)
  expect(await written()).toContain('closed ana 5 context canceled')
  expect((await written()).at(-1)).toBe('closed ana 0 context canceled')

  log.mockRestore()
  error.mockRestore()
})
