import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'

import { createServer } from '@tsugo/core/adapters/server'
import { prepare } from '@tsugo/core/build/prepare'
import { setCaller } from '@tsugo/core/runtime/caller'

const folder = join(import.meta.dir, '.tmp', String(process.pid))

export type Files = Record<string, string>

/** With http, the app accepts a provider with http, as in dev. */
export const SITE = 'http://shop.test'

export const configWith = (options = '') => `import { defineConfig, env } from '@tsugo/core'
import { oidc } from '@tsugo/plugins/openid-connect'

export default defineConfig({ name: 'Shop', url: env('APP_URL'), output: 'server', plugins: [oidc(${options})] })
`

export const FILES: Files = {
  'tsugo.config.ts': configWith(),
  'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, module: 'esnext', moduleResolution: 'bundler', target: 'esnext', lib: ['esnext', 'dom', 'dom.iterable'], jsx: 'react-jsx', skipLibCheck: true, allowImportingTsExtensions: true, noEmit: true, types: ['bun'], paths: { '@/*': ['./app/*'] } } }),

  'app/hooks/account.ts': `import { signedIn } from '@tsugo/plugins/openid-connect'

export const before = [{ action: signedIn }]
`,

  'app/views/account.tsx': `import type { Load, Page } from '@tsugo/core'

import Menu from '@/components/menu.client'

export const load = ({ user }: Load<'/account'>) => ({ user })

export default ({ user }: Page<typeof load>) => <main><h1>{user.name}</h1><Menu user={user} /></main>
`,

  'app/components/menu.client.tsx': `import { type OIDCUser, useOIDC } from '@tsugo/plugins/openid-connect/react'

export default function Menu({ user }: { user?: OIDCUser | null }) {
  const oidc = useOIDC(user)

  if (oidc.status !== 'signed-in') return <button onClick={() => oidc.signIn({ provider: 'staff' })}>{oidc.status}</button>

  return <button onClick={oidc.signOut}>{oidc.user?.email}</button>
}
`,

  'app/views/index.tsx': `import type { Load, Page } from '@tsugo/core'

import Menu from '@/components/menu.client'

export const load = ({ flash }: Load) => ({ error: flash.error })

export default ({ error }: Page<typeof load>) => <main><h1>Home{error && \`: \${error}\`}</h1><Menu /></main>
`,
}

export async function makeApp(files: Files = {}): Promise<string> {
  mkdirSync(folder, { recursive: true })

  const root = mkdtempSync(join(folder, 'app-'))

  await Promise.all(Object.entries({ ...FILES, ...files }).map(([name, text]) => Bun.write(join(root, name), text)))

  // The app finds the library of this repository.
  mkdirSync(join(root, 'node_modules/@tsugo'), { recursive: true })
  symlinkSync(join(import.meta.dir, '../..'), join(root, 'node_modules/@tsugo/plugins'))

  return root
}

export type Answer = { status: number; to: string | null; html: string; headers: Headers }

const ACTIONS = join(import.meta.dir, '../src/actions.ts')

/** Starts the server. Each browser() keeps its own cookies. With "isSource", the routes are the files of src, with the default options, and not their copy in the bundle. */
export async function serve(root: string, env: Record<string, string> = {}, isSource = false) {
  const { config, manifest, assets, entry } = await prepare(root)
  const { modules: bundled } = await import(entry)
  const modules = isSource ? { ...bundled, [ACTIONS]: await import(ACTIONS) } : bundled

  // The code of the plugin reads the environment of the process.
  Object.assign(process.env, env)

  const { fetch, stop } = await createServer({ modules, manifest, assets, config }, root, { SESSION_SECRET: 'a-secret-of-32-characters-or-more!', APP_URL: SITE, ...env })

  function browser(jar = new Map<string, string>()) {
    async function open(to: string, { method = 'GET', ...headers }: Record<string, string> = {}): Promise<Answer> {
      const address = new URL(to, SITE)
      const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join('; ')
      const request = new Request(address, { method, headers: { host: address.host, accept: 'text/html', ...(cookie && { cookie }), ...headers } })
      const response = await fetch(setCaller(request, { ip: '10.0.0.1', id: 'abc' }))

      for (const line of response.headers.getSetCookie()) {
        const [pair = ''] = line.split(';')
        const at = pair.indexOf('=')

        if (/max-age=0/i.test(line)) jar.delete(pair.slice(0, at))
        else jar.set(pair.slice(0, at), pair.slice(at + 1))
      }

      return { status: response.status, to: response.headers.get('location'), html: await response.text(), headers: response.headers }
    }

    return { open, jar }
  }

  return { browser, stop }
}

export const titleOf = ({ html }: Answer) => /<h1[^>]*>(.*?)<\/h1>/.exec(html)?.[1]!.replaceAll('<!-- -->', '')

export function removeApps() {
  rmSync(folder, { recursive: true, force: true })
}
