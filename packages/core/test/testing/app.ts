import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'

const folder = join(import.meta.dir, '.tmp')
const core = join(import.meta.dir, '../..')

export type Files = Record<string, string>

const TSCONFIG = JSON.stringify({
  compilerOptions: { strict: true, module: 'esnext', moduleResolution: 'bundler', target: 'esnext', lib: ['esnext', 'dom'], jsx: 'react-jsx', skipLibCheck: true, noEmit: true, types: ['bun'], paths: { '@/*': ['./app/*'] } },
})

export const configFile = (options = '') => `import { defineConfig } from '@tsugo/core'\n\nexport default defineConfig({ name: 'Shop', url: 'https://shop.example.com', ${options} })\n`

/** An app with a session, a page, and an action in TypeScript and in Go. */
export const SERVER: Files = {
  'tsugo.config.ts': configFile("output: 'server', pwa: false"),
  'go.mod': 'module example.com/shop\n\ngo 1.27\n\nrequire go.tsugo.dev/sdk v0.0.0\n\nreplace go.tsugo.dev/sdk => ./node_modules/@tsugo/core/go\n',
  'config/routes.ts': `import { routes } from '@tsugo/core'

export default routes(({ get, post }) => {
  post('/in', 'in')
  post('/out', 'out')
  get('/me', 'me')
  post('/total', 'total')
  get('/broken', 'broken')
  get('/chat', 'chat')
  get('/echo', 'echo')
  post('/seal', 'seal', { origin: 'app' })
})
`,
  'app/types.d.ts': 'declare namespace Tsugo {\n  interface Session { id: string }\n}\n',
  'app/deps/store.ts': `export default { start: () => 41, stop: async () => { await Bun.write('stopped.txt', 'yes') } }\n`,
  'app/actions/in.ts': `import type { Action } from '@tsugo/core'\n\nexport default ({ session }: Action) => { session.set('id', 'ana') }\n`,
  'app/actions/out.ts': `import type { Action } from '@tsugo/core'\n\nexport default ({ session }: Action) => { session.clear() }\n`,
  'app/actions/me.ts': `import type { Action } from '@tsugo/core'\n\nexport default ({ session }: Action) => ({ id: session.get('id') ?? null })\n`,
  'app/actions/seal.ts': `import type { Action } from '@tsugo/core'\n\nexport default ({ input, session, url }: Action) => ({ input, user: session.get('id') ?? null, url })\n`,
  'app/actions/broken.ts': `export default () => { throw new Error('the reason') }\n`,
  'app/hooks/chat.ts': `import type { Context } from '@tsugo/core'

const signedIn = ({ session }: Context) => (session.get('id') ? undefined : new Response(null, { status: 401 }))

export const before = [{ action: signedIn }]
`,
  'app/actions/chat.ts': `import { type Action, socket } from '@tsugo/core'

export default ({ session, query }: Action) => socket(connection => {
  connection.send('hi ' + session.get('id') + ' in ' + query.get('room'))

  return {
    message(data) {
      if (data === 'leave') return connection.close(4001, 'full')

      connection.send(data)
    },

    close: () => { Object.assign(globalThis, { isLeft: true }) },
  }
})
`,
  'app/actions/echo.go': `package actions

import "go.tsugo.dev/sdk"

func Echo(*tsugo.Ctx[tsugo.None], tsugo.None) (*tsugo.Socket, error) {
	return tsugo.NewSocket(func(conn *tsugo.Connection) tsugo.Handlers {
		return tsugo.Handlers{Message: conn.Send}
	}), nil
}
`,
  'app/actions/total.go': `package actions

import "go.tsugo.dev/sdk"

type TotalInput struct {
	Items []int \`json:"items"\`
}

type TotalOutput struct {
	Total int \`json:"total"\`
}

func Total(c *tsugo.Ctx[tsugo.None], in TotalInput) (TotalOutput, error) {
	total := 0

	for _, item := range in.Items {
		total += item
	}

	return TotalOutput{Total: total}, nil
}
`,
  'app/components/counter.tsx': `'use client'

import { useState } from 'react'

export default function Counter() {
  const [count, setCount] = useState(0)

  return <button onClick={() => setCount(count + 1)}>{count}</button>
}
`,
  'app/views/index.tsx': `import Counter from '@/components/counter'\n\nexport default () => <main><h1>Orders</h1><Counter /></main>\n`,
  'public/hello.txt': 'hello',
}

/** Writes an app inside this package, so that it finds React and the packages of tsugo. */
export async function makeApp(files: Files): Promise<string> {
  mkdirSync(folder, { recursive: true })

  const root = mkdtempSync(join(folder, 'app-'))

  await Promise.all(Object.entries({ 'tsconfig.json': TSCONFIG, ...files }).map(([name, text]) => Bun.write(join(root, name), text)))

  // Go reads its module from the folder of the app.
  mkdirSync(join(root, 'node_modules/@tsugo'), { recursive: true })
  symlinkSync(core, join(root, 'node_modules/@tsugo/core'))

  if ('app/actions/total.go' in files) await Bun.spawn(['go', 'mod', 'tidy'], { cwd: root, stderr: 'ignore' }).exited

  return root
}

export function removeApps() {
  rmSync(folder, { recursive: true, force: true })
}
