import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'

import { createServer } from '@tsugo/core/adapters/server'
import { prepare } from '@tsugo/core/build/prepare'
import { setCaller } from '@tsugo/core/runtime/caller'

const folder = join(import.meta.dir, '.tmp', String(process.pid))

export type Files = Record<string, string>

export const configWith = (options = "languages: ['en', 'pt']", more = "output: 'server'") => `import { defineConfig } from '@tsugo/core'
import { i18n } from '@tsugo/plugins/i18n/plugin'

export default defineConfig({ name: 'Shop', url: 'https://shop.com', ${more}, plugins: [i18n({ ${options} })] })
`

export const FILES: Files = {
  'tsugo.config.ts': configWith(),
  'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, module: 'esnext', moduleResolution: 'bundler', target: 'esnext', lib: ['esnext', 'dom'], jsx: 'react-jsx', skipLibCheck: true, allowImportingTsExtensions: true, noEmit: true, types: ['bun'], paths: { '@/*': ['./app/*'] } } }),

  'config/locales/en.yml': `shop:
  title: Shop
  items_one: '{{count}} item'
  items_other: '{{count}} items'
  only: Only in English
errors:
  empty: Write a name
`,
  'config/locales/pt.yml': `shop:
  title: Loja
  items_one: '{{count}} item'
  items_other: '{{count}} itens'
errors:
  empty: Escreva um nome
`,

  'config/routes.ts': `import { routes } from '@tsugo/core'

export default routes(({ post }) => {
  post('/orders', 'orders')
  post('/names', 'names')
})
`,

  'app/models/order.ts': `import { i18n } from '@tsugo/plugins/i18n'

const { t } = i18n

export async function summary(count: number) {
  await Bun.sleep(1)

  return t('shop.items', { count })
}
`,

  'app/hooks/admin.ts': `import type { Context } from '@tsugo/core'
import { i18n } from '@tsugo/plugins/i18n'

const byUser = async ({ request }: Context) => {
  const language = request.headers.get('x-user-language')

  if (language) await i18n.changeLanguage(language)
}

export const before = [{ action: byUser }]
`,

  'app/actions/orders.ts': `import { type Action, redirect } from '@tsugo/core'

import { summary } from '@/models/order'

export default async function orders({ request }: Action) {
  return request.headers.has('x-go') ? redirect('/cart?a=1') : { text: await summary(2) }
}
`,

  'app/actions/names.ts': `import type { Action } from '@tsugo/core'
import { i18n } from '@tsugo/plugins/i18n'
import { z } from 'zod'

export const schema = z.object({ name: z.string().min(1, { error: () => i18n.t('errors.empty') }) })

export default ({ input }: Action<typeof schema>) => input
`,

  'app/actions/inside.ts': `import type { Action } from '@tsugo/core'

export default async function inside({ http }: Action) {
  const answer = await http.post('/orders')

  return answer.ok ? answer.data : null
}
`,

  'app/components/cart.client.tsx': `import { localePath, useI18n } from '@tsugo/plugins/i18n'

export default function Cart({ count }: { count: number }) {
  const { t, language } = useI18n()

  return <a href={localePath('/cart')} data-language={language}>{t('shop.items', { count })} {t('shop.only')}</a>
}
`,

  'app/views/_layout.tsx': `import type { ReactNode } from 'react'

export default ({ children }: { children: ReactNode }) => <html lang="en" className="a"><head><meta charSet="utf-8" /></head><body>{children}</body></html>
`,

  'app/views/index.tsx': `import { i18n, localePath } from '@tsugo/plugins/i18n'

import Cart from '@/components/cart.client'
import { summary } from '@/models/order'

export const load = async () => ({ text: await summary(1) })

export const seo = () => ({ title: i18n.t('shop.title') })

export default ({ text }: { text: string }) => <main><h1>{i18n.t('shop.title')}</h1><p>{text}</p><a href={localePath('/', 'en')}>English</a><Cart count={2} /></main>
`,

  'app/views/cart.tsx': "import { i18n } from '@tsugo/plugins/i18n'\n\nexport default () => <h1>{i18n.t('shop.title')} cart</h1>\n",
  'app/views/admin/index.tsx': "import { i18n } from '@tsugo/plugins/i18n'\n\nexport default () => <h1>{i18n.t('shop.title')} admin</h1>\n",
  'app/views/products/[id].tsx': "import type { Load } from '@tsugo/core'\nimport { i18n } from '@tsugo/plugins/i18n'\n\nexport const load = ({ params, route }: Load) => ({ text: `${route} ${params.id}` })\n\nexport default ({ text }: { text: string }) => <h1>{i18n.t('shop.title')} {text}</h1>\n",
  'app/views/_404.tsx': "import { i18n } from '@tsugo/plugins/i18n'\n\nexport default () => <h1>404 {i18n.t('shop.title')}</h1>\n",
  'content/help.md': '# Help\n',
  'content/pt/about.md': '# Sobre\n',
}

export async function makeApp(files: Files = {}, all = FILES): Promise<string> {
  mkdirSync(folder, { recursive: true })

  const root = mkdtempSync(join(folder, 'app-'))

  await Promise.all(Object.entries({ ...all, ...files }).map(([name, text]) => Bun.write(join(root, name), text)))

  // The app finds the library of this repository.
  mkdirSync(join(root, 'node_modules/@tsugo'), { recursive: true })
  symlinkSync(join(import.meta.dir, '../..'), join(root, 'node_modules/@tsugo/plugins'))

  return root
}

export type Answer = Response & { html: string }

export async function serve(root: string) {
  const project = await prepare(root)
  const { config, manifest, assets, entry } = project
  const { modules } = await import(entry)
  const { fetch, stop } = await createServer({ modules, manifest, assets, config }, root, { SESSION_SECRET: 'a-secret-of-32-characters-or-more!' })

  async function ask(path: string, { method = 'GET', body, ...headers }: Record<string, string> = {}): Promise<Answer> {
    const request = new Request(`https://shop.com${path}`, { method, body, headers: { host: 'shop.com', accept: 'text/html', ...headers } })
    const response = await fetch(setCaller(request, { ip: '10.0.0.1', id: 'abc' }))
    const html = await response.clone().text()

    return Object.assign(response, { html })
  }

  return { ask, stop, project }
}

/** The status and the place of a redirect, or the first title of the page. */
export const placeOf = ({ status, headers, html }: Answer) => (headers.get('location') ? `${status} ${headers.get('location')}` : /<h1[^>]*>(.*?)<\/h1>/.exec(html)?.[1]!.replaceAll('<!-- -->', ''))

export function removeApps() {
  rmSync(folder, { recursive: true, force: true })
}
