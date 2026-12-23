/** A page has one address: "/docs/" is "/docs". Cloudflare does the same with the files of a static site. */
export function withoutSlash(address: string): string | null {
  const { pathname, search } = new URL(address)

  // With two slashes at the start, the browser would go to another site.
  return /^\/[^/]+.*\/$/.test(pathname) ? pathname.slice(0, -1) + search : null
}

/** Stops `load` and shows the 404 page. */
export function notFound(): Response {
  return new Response(null, { status: 404 })
}

/** Stops `load` and sends the browser to another address. */
export function redirect(to: string, status: 301 | 302 | 303 | 307 | 308 = 302): Response {
  return new Response(null, { status, headers: { location: encodeUnsafe(to) } })
}

/** Encodes spaces and letters that are not ASCII, and keeps the parts that are already encoded. */
function encodeUnsafe(address: string): string {
  return address.replace(/[^\x21-\x7e]+/g, encodeURIComponent)
}
