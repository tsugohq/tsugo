import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { findFile, safeDecode, typeOf } from '@tsugo/core/adapters/files'
import { TsugoError } from '@tsugo/core/errors'
import { withoutSlash } from '@tsugo/core/runtime/responses'

/** Serves out/ with the same addresses as Cloudflare: /about is about.html. */
export async function createPreview(root: string) {
  const out = join(root, 'out')

  if (!existsSync(join(out, '404.html'))) throw new TsugoError('There is no build in out/. Run "tsugo build" first.')

  const redirects = await readRedirects(join(out, '_redirects'))
  const headersOf = await readHeaders(join(out, '_headers'))

  const send = (file: Bun.BunFile, pathname: string, status = 200) => new Response(file, { status, headers: { 'content-type': typeOf(file), ...headersOf(pathname) } })

  return async (request: Request): Promise<Response> => {
    const { pathname } = new URL(request.url)
    const rule = redirects.get(pathname)

    if (rule) return new Response(null, { status: rule.status, headers: { location: rule.to } })

    const isRule = /^\/_(headers|redirects)$/.test(safeDecode(pathname) ?? '')
    const file = isRule ? null : await findFile(out, pathname === '/' ? '/index.html' : pathname, ['', '.html'])

    if (file) return send(file, pathname)

    const correct = withoutSlash(request.url)

    if (correct && (await findFile(out, pathname.slice(0, -1), ['.html']))) return new Response(null, { status: 307, headers: { location: correct } })

    return send(Bun.file(join(out, '404.html')), pathname, 404)
  }
}

/** The headers for an address, as Cloudflare sends them: the values of two rules join, and "! name" removes the earlier ones. */
async function readHeaders(path: string) {
  const file = Bun.file(path)
  const text = (await file.exists()) ? await file.text() : ''
  const rules: Array<{ isFor: (path: string) => boolean; lines: string[] }> = []

  for (const line of text.split('\n')) {
    if (/^\s*(#|$)/.test(line)) continue

    if (/^\s/.test(line)) {
      rules.at(-1)?.lines.push(line.trim())

      continue
    }

    const pattern = new RegExp(`^${line.trim().split('*').map(RegExp.escape).join('.*')}$`)

    rules.push({ isFor: path => pattern.test(path), lines: [] })
  }

  return (pathname: string) => {
    const headers = new Headers()

    for (const line of rules.filter(({ isFor }) => isFor(pathname)).flatMap(({ lines }) => lines)) {
      const at = line.indexOf(':')

      if (line.startsWith('!')) headers.delete(line.slice(1).trim())
      else if (at > 0) headers.append(line.slice(0, at), line.slice(at + 1).trim())
    }

    return Object.fromEntries(headers)
  }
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
