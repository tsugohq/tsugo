import type { Session } from '@tsugo/core/runtime/session'
import { visitOf } from '@tsugo/core/runtime/visit'

const NAMES = ['notice', 'warning', 'error'] as const

type Name = (typeof NAMES)[number]

/** What a page reads. */
export type Messages = Partial<Record<Name, string>>

/** What an action and a hook write, for the next page. */
export type Flash = Record<Name, (text: string) => void>

/** The Go program sends its messages here. The browser never receives this header. */
export const FLASH_HEADER = 'x-tsugo-flash'

export function flashOf(session: Session): Flash {
  const write = (name: Name) => (text: string) => session.keepMessage(name, text)

  return { notice: write('notice'), warning: write('warning'), error: write('error') }
}

/** Writes the messages of a Go action. */
export function flashFrom(headers: Headers, flash: Flash): void {
  const text = headers.get(FLASH_HEADER)

  if (!text) return

  const messages = JSON.parse(decodeURIComponent(text)) as Messages

  for (const name of NAMES) {
    if (messages[name]) flash[name](messages[name])
  }
}

/** Only a person who opens a page sees a message. A lost image also gets the 404 page, and must not use it. */
export function isOpened(request: Request): boolean {
  const visit = visitOf(request)

  if (visit) return visit === 'page'

  const kind = request.headers.get('sec-fetch-dest')

  return !kind || kind === 'document'
}

/** The context for `load`, where "flash" has the texts. "onRead" tells that a function asked for them. */
export function withMessages<T extends object>(ctx: T, messages: Messages, onRead: () => void): T & { flash: Messages } {
  const flash = {
    enumerable: true,

    get() {
      onRead()

      return messages
    },
  }

  return Object.defineProperties({}, { ...Object.getOwnPropertyDescriptors(ctx), flash }) as T & { flash: Messages }
}
