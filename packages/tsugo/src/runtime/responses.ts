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
