import { existsSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'

import { TsugoError } from '#tsugo/errors'

/** Serves out/ with the same addresses as Cloudflare: /about is about.html. */
export async function createPreview(root: string) {
  const out = join(root, 'out')

  if (!existsSync(join(out, '404.html'))) throw new TsugoError('There is no build in out/. Run "tsugo build" first.')

  const redirects = await readRedirects(join(out, '_redirects'))

  return async (request: Request): Promise<Response> => {
    const { pathname } = new URL(request.url)
    const rule = redirects.get(pathname)

    if (rule) return new Response(null, { status: rule.status, headers: { location: rule.to } })

    const file = await findFile(out, pathname)

    if (file) return new Response(file)

    return new Response(Bun.file(join(out, '404.html')), { status: 404 })
  }
}

async function findFile(out: string, pathname: string) {
  const name = safeDecode(pathname)

  if (name === null || ['/_headers', '/_redirects'].includes(name)) return null

  const candidates = name === '/' ? ['/index.html'] : [name, `${name}.html`]

  for (const candidate of candidates) {
    const path = resolve(out, `.${candidate}`)
    const file = Bun.file(path)

    if (path.startsWith(out + sep) && (await file.exists())) return file
  }

  return null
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

function safeDecode(pathname: string): string | null {
  try {
    const name = decodeURIComponent(pathname)

    return name.includes('\0') ? null : name
  } catch {
    return null
  }
}
