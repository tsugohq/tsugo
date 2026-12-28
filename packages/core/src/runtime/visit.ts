import { drop } from '@tsugo/core/runtime/drop'

/** A script that gets a page with "fetch" sends it. Without it, the request is a normal one. */
export const VISIT = 'x-tsugo-visit'

/** "page": the person will see it. "frame": only a part of it. "prefetch": perhaps the person never sees it. */
export type Visit = 'page' | 'frame' | 'prefetch'

/** The address for a normal load. "fetch" cannot follow a redirect to another site. */
export const GO = 'x-tsugo-go'

/** A script sends the address of the page or of the frame that has the form. Without a script, the browser sends "referer". */
export const FROM = 'x-tsugo-from'

/** The page shows the errors of a form, so the person must not lose the text. */
export const ERRORS = 'x-tsugo-errors'

export const visitOf = (request: Request) => request.headers.get(VISIT) as Visit | null

/** A redirect to another site becomes an address that the script opens, so the action runs only one time. */
export function forVisit(request: Request, response: Response, origin: string): Response {
  const visit = visitOf(request)
  const to = response.headers.get('location')

  if (!visit || !to || response.status < 300 || response.status > 399 || !URL.canParse(to, request.url)) return response

  // An action knows the address in the browser, also behind a proxy.
  const sent = request.headers.get('origin')
  const here = sent && URL.canParse(sent) ? sent : origin
  const target = new URL(to, here)

  // A browser does not run the code of such a redirect, and the script must not do it either.
  if (target.origin === here || isCode(target)) return response

  const headers = new Headers(response.headers)

  headers.delete('location')
  headers.set(GO, target.href)
  headers.set(VISIT, visit)

  drop(response)

  return new Response(null, { status: 204, headers })
}

/** location.assign() runs this address in the page. */
export const isCode = ({ protocol }: URL) => protocol === 'javascript:'

/** The path and the query of the page that sent the request, if it is of this site. */
export function pageOf({ headers }: Request): string | null {
  const page = headers.get(FROM) ?? headers.get('referer')

  if (!page || !URL.canParse(page) || new URL(page).host !== headers.get('host')) return null

  const { pathname, search } = new URL(page)

  // Two slashes at the start would be the address of another site.
  return pathname.replace(/^\/+/, '/') + search
}
