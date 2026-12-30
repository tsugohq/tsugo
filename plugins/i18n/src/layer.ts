import type { LayerContext, LayerPlace, PluginLayer } from '@tsugo/core'
import { pageOf } from '@tsugo/core/runtime/visit'
import { COOKIE, LIFE } from '@tsugo/plugins/i18n/cookie'
import { closestLanguage, languageOfBrowser } from '@tsugo/plugins/i18n/detect'
import { finishLoading, withLanguage } from '@tsugo/plugins/i18n/server'
import type { Source } from '@tsugo/plugins/i18n/types'

type Options = { languages: string[]; detect: Source[] }

/** Another person can get the next answer for the same address in another language. */
const VARY = 'cookie, accept-language'

export const loaded: PluginLayer['loaded'] = finishLoading

/** Finds the language of the request, and then the page, the hooks and the actions run in it. */
export const around: PluginLayer['around'] = async (ctx, next) => {
  const { request, find, cookies } = ctx
  const { languages, detect } = ctx.options as Options
  const { pathname, search } = new URL(request.url)
  const first = languages[0]!
  const isRead = request.method === 'GET' || request.method === 'HEAD'
  const isUrl = detect.includes('url')
  const place = find(pathname)
  const { prefix, path, page, isOwn } = place

  const goTo = (language: string, status = 307) => {
    const to = language === first ? path : prefixed(language, path)

    return new Response(null, { status, headers: { 'location': to + search, 'cache-control': 'private, no-store', 'vary': VARY } })
  }

  if (prefix) {
    const named = prefix.slice(1)

    // The next links can be without the prefix, so the browser must remember what the person chose.
    if (page && isRead && !isPrefetch(request) && detect.includes('cookie') && (await othersOf(ctx, detect, languages)) !== named) cookies?.set(COOKIE, named, { httpOnly: false, maxAge: LIFE })

    // Each page has one address in each language.
    if (page && isRead && !isOwn && (named === first || page === 'content')) return goTo(first)

    return show(named)
  }

  const isPage = page !== undefined && isRead

  if (isUrl && page === 'content') return show(first)

  const language = (isUrl && !isPage ? languageOfPage(ctx, languages) : undefined) ?? (await othersOf(ctx, detect, languages)) ?? first

  if (isUrl && isPage && language !== first) return goTo(language)

  const response = await show(language)

  if (!isPage || !cookies) return response

  const result = new Response(response.body, response)

  result.headers.append('vary', VARY)

  return result

  async function show(language: string) {
    const now = { language }

    const response = await withLanguage(now, () =>
      next({
        lang: () => now.language,
        head: ({ isPublic }) => tagsOf(now.language, isUrl && isPublic && page === 'view' && !isOwn ? alternatesOf(ctx, languages, path) : []),
      }),
    )

    return isUrl && now.language !== first ? keepLanguage(ctx, response, now.language) : response
  }
}

/** The cookie, the session and the browser, in the order of the config. A static site has none of them. */
async function othersOf({ request, cookies, session }: LayerContext, detect: Source[], languages: string[]): Promise<string | undefined> {
  if (!cookies) return undefined

  for (const source of detect) {
    const found =
      source === 'cookie' ? closestLanguage(languages, cookies.get(COOKIE))
      : source === 'session' ? closestLanguage(languages, (await session!()).get('language'))
      : source === 'browser' ? languageOfBrowser(languages, request.headers.get('accept-language'))
      : undefined

    if (found) return found
  }
}

/** A form or a script sends its request to /orders, and the person is on /pt/cart. */
function languageOfPage({ request, find }: LayerContext, languages: string[]): string | undefined {
  const from = pageOf(request)

  if (!from) return undefined

  const { prefix, page } = find(from.split('?')[0]!)

  if (prefix) return prefix.slice(1)

  return page ? languages[0] : undefined
}

/** A redirect to /cart goes at once to /pt/cart. */
function keepLanguage({ url, request, find }: LayerContext, response: Response, language: string): Response {
  const to = response.headers.get('location')

  if (!to || response.status < 300 || response.status > 399 || !URL.canParse(to, url)) return response

  // An action can use the address of the request, which can be another one behind a proxy.
  const target = new URL(to, url)

  if (target.origin !== url && target.origin !== new URL(request.url).origin) return response

  const { prefix, path, page }: LayerPlace = find(target.pathname)

  if (prefix || page !== 'view') return response

  const headers = new Headers(response.headers)

  headers.set('location', (to.startsWith('/') ? '' : target.origin) + prefixed(language, path) + target.search + target.hash)

  return new Response(null, { status: response.status, headers })
}

/** Turbo changes only a part of the page, so another language needs a normal load. */
const tagsOf = (language: string, alternates: string[]) => `<meta name="language" content="${language}" data-turbo-track="reload"/>${alternates.join('')}`

/** The same page in the other languages, for search engines. */
function alternatesOf({ url }: LayerContext, languages: string[], path: string): string[] {
  const link = (name: string, address: string) => `<link rel="alternate" hreflang="${name}" href="${Bun.escapeHTML(url + address)}"/>`

  return [...languages.map((name, i) => link(name, i ? prefixed(name, path) : path)), link('x-default', path)]
}

const prefixed = (language: string, path: string) => `/${language}${path === '/' ? '' : path}`

/** Turbo and the browser can ask for a page before the person clicks on its link. */
const isPrefetch = ({ headers }: Request) => ['sec-purpose', 'x-sec-purpose', 'purpose', 'x-tsugo-visit'].some(name => headers.get(name)?.startsWith('prefetch'))
