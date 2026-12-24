/** Where a browser receives its messages. It is JSON, so save it anywhere, with any other data. */
export type Device = {
  endpoint: string
  keys: { p256dh: string; auth: string }
}

export type Message = {
  title: string
  body?: string

  /** The page that a touch opens: /orders/7. */
  url?: string

  /** The number on the icon of the app. 0 removes it. */
  badge?: number

  /** A new message replaces the one with the same tag. */
  tag?: string

  /** Seconds. A device that is off for more time does not get the message. The default is one day. */
  ttl?: number

  /** "high" arrives at once. The others can wait, to save the battery. The default is "high". */
  urgency?: 'very-low' | 'low' | 'normal' | 'high'
}

export type Result<D extends Device> = {
  sent: D[]

  /** These devices removed the app or turned the messages off. Delete them. */
  gone: D[]

  /** These can work later, for example after an error in the network. */
  failed: Array<{ device: D; error: Error }>
}
