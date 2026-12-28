import { type CookieJar, createCookies } from '@tsugo/core/runtime/cookies'
import type { Messages } from '@tsugo/core/runtime/flash'
import type { Errors } from '@tsugo/core/runtime/input'
import { createSealer, type Sealer, type Secrets } from '@tsugo/core/runtime/seal'

const DAY = 24 * 60 * 60 * 1000
const LIFE = 14 * DAY
const MAX_COOKIE = 4096

type Values = Partial<Tsugo.Session> & Record<string, unknown>

type Stored = { values: Values; errors?: Errors; flash?: Messages; time: number }

/** Small values for one browser, such as the ID of the user. The app declares them in Tsugo.Session. */
export class Session {
  private changed = false

  private nextErrors?: Errors

  private nextMessages: Messages = {}

  constructor(
    private values: Values = {},
    private errors: Errors | undefined = undefined,
    private time = Date.now(),
    private exists = false,
    private oldMessages: Messages = {},
  ) {}

  get<K extends keyof Tsugo.Session>(key: K): Tsugo.Session[K] | undefined {
    return this.values[key] as Tsugo.Session[K] | undefined
  }

  set<K extends keyof Tsugo.Session>(key: K, value: Tsugo.Session[K]): void {
    this.values = { ...this.values, [key]: value }
    this.changed = true
  }

  delete(key: keyof Tsugo.Session): void {
    this.values = Object.fromEntries(Object.entries(this.values).filter(([name]) => name !== key)) as Values
    this.changed = true
  }

  /** Forgets everything, for example when the user signs out. */
  clear(): void {
    this.values = {}
    this.changed = true
  }

  /** The errors of the last form. A second call gives nothing. */
  takeErrors(): Errors {
    const errors = this.errors

    if (errors) this.changed = true

    this.errors = undefined

    return errors ?? {}
  }

  keepErrors(errors: Errors): void {
    this.nextErrors = errors
    this.changed = true
  }

  /** The messages of an earlier request. They stay until dropMessages(). */
  messages(): Messages {
    return { ...this.oldMessages }
  }

  /** A page showed them. The messages of this request stay for the next page. */
  dropMessages(): void {
    if (Object.keys(this.oldMessages).length) this.changed = true

    this.oldMessages = {}
  }

  keepMessage(name: keyof Messages, text: string): void {
    this.nextMessages[name] = text
    this.changed = true
  }

  /** The value for the cookie: null removes it, undefined leaves it as it is. */
  toStore(): Stored | null | undefined {
    const isOld = this.exists && Date.now() - this.time > DAY

    if (!this.changed && !isOld) return undefined

    const errors = this.nextErrors ?? this.errors

    const messages = { ...this.oldMessages, ...this.nextMessages }
    const flash = Object.keys(messages).length ? messages : undefined

    if (!Object.keys(this.values).length && !errors && !flash) return this.exists ? null : undefined

    return { values: this.values, errors, flash, time: Date.now() }
  }
}

export type Sessions = {
  open: (request: Request) => Promise<Session>
  save: (session: Session, response: Response) => Promise<Response>

  /** The other cookies of the browser. */
  cookies: (request: Request) => CookieJar

  /** Another key from the same secret. */
  sealer: (purpose: string) => Promise<Sealer>
}

export async function createSessions(secrets: Secrets, secure: boolean, host?: string): Promise<Sessions> {
  const { seal, open } = await createSealer(secrets, 'tsugo session 1')

  // A browser accepts the __Host- prefix only from this host, over HTTPS.
  const name = secure ? '__Host-session' : 'session'
  const flags = `Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`

  return {
    cookies: createCookies(secrets, { secure, host }),
    sealer: purpose => createSealer(secrets, purpose),

    async open(request) {
      const text = cookieOf(request, name)

      if (!text) return new Session()

      const stored = (await open(text)) as Stored | null

      if (!stored || Date.now() - stored.time > LIFE) return new Session({}, undefined, 0, true)

      return new Session(stored.values, stored.errors, stored.time, true, stored.flash)
    },

    async save(session, response) {
      const stored = session.toStore()

      if (stored === undefined) return response

      const cookie = stored ? `${name}=${await seal(stored)}; Max-Age=${LIFE / 1000}; ${flags}` : `${name}=; Max-Age=0; ${flags}`

      if (cookie.length > MAX_COOKIE) throw new Error('The session is too large for a cookie. Keep only an ID, and the rest in the database.')

      const result = new Response(response.body, response)

      result.headers.append('set-cookie', cookie)

      return result
    },
  }
}

function cookieOf(request: Request, name: string): string | undefined {
  for (const part of request.headers.get('cookie')?.split(';') ?? []) {
    const at = part.indexOf('=')

    if (part.slice(0, at).trim() === name) return part.slice(at + 1).trim()
  }
}
