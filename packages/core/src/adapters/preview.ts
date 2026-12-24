import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { findFile, safeDecode } from '@tsugo/core/adapters/files'
import { TsugoError } from '@tsugo/core/errors'
import { addPolicy, CSP_HEADER } from '@tsugo/core/runtime/csp'
import { withoutSlash } from '@tsugo/core/runtime/responses'

/** Serves out/ with the same addresses as Cloudflare: /about is about.html. */
export async function createPreview(root: string) {
  const out = join(root, 'out')

  if (!existsSync(join(out, '404.html'))) throw new TsugoError('There is no build in out/. Run "tsugo build" first.')

  const redirects = await readRedirects(join(out, '_redirects'))
  const policy = await readPolicy(join(out, '_headers'))

  const send = (file: Bun.BunFile, status = 200) => {
    const headers = new Headers({ 'content-type': file.type })

    addPolicy(headers, policy)

    return new Response(file, { status, headers })
  }

  return async (request: Request): Promise<Response> => {
    const { pathname } = new URL(request.url)
    const rule = redirects.get(pathname)

    if (rule) return new Response(null, { status: rule.status, headers: { location: rule.to } })

    const isRule = /^\/_(headers|redirects)$/.test(safeDecode(pathname) ?? '')
    const file = isRule ? null : await findFile(out, pathname === '/' ? '/index.html' : pathname, ['', '.html'])

    if (file) return send(file)

    const correct = withoutSlash(request.url)

    if (correct && (await findFile(out, pathname.slice(0, -1), ['.html']))) return new Response(null, { status: 307, headers: { location: correct } })

    return send(Bun.file(join(out, '404.html')), 404)
  }
}

/** The policy for all the pages, as Cloudflare sends it. */
async function readPolicy(path: string): Promise<string | undefined> {
  const file = Bun.file(path)
  const text = (await file.exists()) ? await file.text() : ''

  return new RegExp(`^\\s+${CSP_HEADER}:\\s*(.+)$`, 'im').exec(text)?.[1]
}

async function readRedirects(path: string) {
  const file = Bun.file(path)
  const text = (await file.exists()) ? await file.text() : ''
  const rules = new Map<string, { to: string; status: number }>()

  for (const line of text.split('\n')) {
    const [from, to, status] = line.trim().split(/\s+/)

    if (from && to && !from.startsWith('#')) rules.set(from, { to, status: Number(status ?? 302) })
  }

  return rules
}
