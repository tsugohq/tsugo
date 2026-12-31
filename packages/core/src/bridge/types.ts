import type { Cookies } from '@tsugo/core/runtime/cookies'

/** The description that the Go program writes about its own types. */
export type GoShape = {
  /** "request" is only for an input: the function reads the bytes itself. */
  kind: 'string' | 'number' | 'boolean' | 'unknown' | 'never' | 'array' | 'record' | 'object' | 'file' | 'request'
  nullable?: boolean

  /** The only values that a string or a number can have. */
  values?: Array<string | number>
  items?: GoShape
  fields?: GoField[]
}

export type GoField = { name: string; optional?: boolean; type: GoShape }

export type GoRoute = {
  /** Method and path, for example "POST /account/report". */
  name: string
  context: GoShape
  input: GoShape
  output: GoShape
}

/** Brings a request of the Go function to an action of the app, as the same user. */
export type ToApp = (path: string, init: RequestInit) => Promise<Response>

/** "isSocket" says that the browser asks for a WebSocket. */
export type GoPerson = { toApp?: ToApp; cookies?: Cookies; isSocket?: boolean }

/** JSON as text, or a form that also has files. */
export type GoBody = string | { type: string; bytes: Uint8Array }

/** Sends a request to the Go program. */
export type GoSend = (name: string, body: GoBody, signal: AbortSignal, person?: GoPerson) => Promise<Response>

/** The TypeScript type, as text. */
export function typeText({ kind, nullable, values, items, fields = [] }: GoShape): string {
  const text = values ? `(${values.map(value => JSON.stringify(value)).join(' | ')})` : textOf(kind, items, fields)

  return nullable ? `(${text} | null)` : text
}

/** tsugo.None has no fields. */
export const isNone = ({ kind, fields = [] }: GoShape) => kind === 'object' && !fields.length

function textOf(kind: GoShape['kind'], items: GoShape | undefined, fields: GoField[]): string {
  switch (kind) {
    case 'array':
      return `Array<${typeText(items!)}>`

    case 'record':
      return `Record<string, ${typeText(items!)}>`

    case 'object':
      return `{ ${fields.map(({ name, optional, type }) => `${JSON.stringify(name)}${optional ? '?' : ''}: ${typeText(type)}`).join('; ')} }`

    case 'file':
      return 'File'

    // Only the function knows what it reads.
    case 'request':
      return 'unknown'

    default:
      return kind
  }
}
