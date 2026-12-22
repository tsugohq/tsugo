import { TsugoError } from '@tsugo/core/errors'

const encoder = new TextEncoder()

export type Sealer = {
  seal: (value: unknown) => Promise<string>

  /** Gives null if another key made the text, or if somebody changed it. */
  open: (text: string) => Promise<unknown>
}

/** Encrypts values with AES-256-GCM, so that a browser can keep them but cannot read or change them. */
export async function createSealer(secret: string, purpose: string): Promise<Sealer> {
  if (secret.length < 32) throw new TsugoError('SESSION_SECRET must have 32 characters or more. Make one with: openssl rand -hex 32')

  const source = await crypto.subtle.importKey('raw', encoder.encode(secret), 'HKDF', false, ['deriveKey'])

  const key = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: encoder.encode(purpose) },
    source,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )

  return {
    async seal(value) {
      const iv = crypto.getRandomValues(new Uint8Array(12))
      const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(JSON.stringify(value)))
      const all = new Uint8Array(iv.length + data.byteLength)

      all.set(iv)
      all.set(new Uint8Array(data), iv.length)

      return all.toBase64({ alphabet: 'base64url', omitPadding: true })
    },

    async open(text) {
      try {
        const all = Uint8Array.fromBase64(text, { alphabet: 'base64url' })
        const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12) }, key, all.slice(12))

        return JSON.parse(new TextDecoder().decode(data))
      } catch {
        return null
      }
    },
  }
}
