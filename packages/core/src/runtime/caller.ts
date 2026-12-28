import { isIP } from 'node:net'

/** Who made a request, and the name of the request in the log. */
export type Caller = {
  /** The address of the person, without the proxies. It is empty when a static site is built. */
  ip: string
  id: string
}

export type PersonRequest = Request & { readonly ip: string }

export const ID_HEADER = 'x-request-id'

/** Without spaces and new lines, so that a browser cannot write its own line in the log. */
const ID = /^[\w.@:+/=-]{1,128}$/

/** Networks that have no person of the internet, so an address of them is a proxy: localhost, Docker, a private network. */
const PRIVATE = [/^127\./, /^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^169\.254\./, /^::1$/, /^f[cd]/i, /^fe[89ab]/i]

const callers = new WeakMap<Request, Caller>()

/** Finds the caller of a request that arrived now. "peer" is the other end of the connection, and "header" is the one of the config. */
export function readCaller({ headers }: Request, peer = '', header?: string): Caller {
  const id = headers.get(ID_HEADER) ?? ''

  return { ip: addressOf(headers, plain(peer), header), id: ID.test(id) ? id : crypto.randomUUID() }
}

/** A Request has no address, so it gets the property "ip". The functions of the app receive this same object. */
export function setCaller(request: Request, caller: Caller): PersonRequest {
  callers.set(request, caller)

  return Object.defineProperty(request, 'ip', { value: caller.ip, enumerable: true, configurable: true }) as PersonRequest
}

export const callerOf = (request: Request): Caller => callers.get(request) ?? { ip: '', id: '' }

/** A copy of a request, or a request that the app makes for the same person. */
export const asSame = (next: Request, first: Request): PersonRequest => setCaller(next, callerOf(first))

/**
 * Anybody can write a header, so it counts only if a proxy sent the request. Each proxy adds the address that it sees
 * at the end, so the first one from the right that is not a proxy is the person. What is more to the left can be false.
 */
function addressOf(headers: Headers, peer: string, header?: string): string {
  const own = header && headers.get(header)

  if (own) return lastPerson(own) ?? peer

  const passed = isPrivate(peer) ? headers.get('x-forwarded-for') : null

  return (passed && lastPerson(passed)) || peer
}

function lastPerson(list: string): string | undefined {
  let last: string | undefined

  for (const text of list.split(',').toReversed()) {
    const address = plain(text.trim())

    // Only the proxy knows what this is, so what comes before it is not safe.
    if (!isIP(address)) return last

    last = address

    if (!isPrivate(address)) return address
  }

  return last
}

const isPrivate = (address: string) => PRIVATE.some(network => network.test(address))

/** Without a port, and without the IPv6 form of an IPv4 address: ::ffff:10.0.0.1 is 10.0.0.1. */
function plain(address: string): string {
  const [, inside] = /^\[([^\]]+)\](?::\d+)?$/.exec(address) ?? []
  const [, before] = /^([\d.]+):\d+$/.exec(address) ?? []

  return (inside ?? before ?? address).replace(/^::ffff:(?=\d+\.)/i, '')
}
